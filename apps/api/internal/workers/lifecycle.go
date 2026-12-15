package workers

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"time"

	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
)

type BatchResult = repository.BatchResult
type BatchPolicy = repository.BatchPolicy

// Use p.Cutoff for the entire scan and p.BatchSize as the hard page limit.
// Advance by the last scanned (timestamp, primary key), even if blocked.
// Dry runs must only SELECT business rows. Never commit the supplied transaction.
type LifecycleHandler func(ctx context.Context, tx pgx.Tx, now time.Time, p BatchPolicy, cursor string) (BatchResult, error)

func LifecycleHandlers() map[string]LifecycleHandler {
	return map[string]LifecycleHandler{
		"undo":     repository.CleanupUndos,
		"receipts": repository.MeasureReceipts,
		"sessions": repository.CleanupSessions,
		"tasks":    cleanupTasks,
	}
}

func (s *NotificationSchedule) lifecycleModes() map[string]string {
	modes := make(map[string]string)
	for job, p := range s.Retention.Jobs {
		if s.Handlers[job] != nil {
			modes[job] = p.Mode
		}
	}
	return modes
}

func (s *NotificationSchedule) nextLifecycle(parent context.Context) time.Time {
	if retry := s.lifecycleRetryAt.Load(); retry != nil && s.Now().Before(*retry) {
		return *retry
	}
	modes := s.lifecycleModes()
	if len(modes) == 0 {
		return time.Time{}
	}
	ctx, cancel := context.WithTimeout(parent, 250*time.Millisecond)
	defer cancel()
	at, err := repository.NextLifecycle(ctx, s.Pool, modes, s.Retention.Automatic, s.Now().UTC())
	if err != nil {
		// Keep business deadlines available even when this schema is unavailable.
		slog.Warn("lifecycle deadline unavailable")
		return s.Now().Add(time.Second)
	}
	return at
}

func lifecycleRetry(failures int) time.Duration {
	base := min(time.Second<<min(failures, 10), 12*time.Minute)
	return base + time.Duration(rand.Int64N(int64(base/4)))
}

func (s *NotificationSchedule) RunLifecycle(parent context.Context) error {
	modes := s.lifecycleModes()
	if len(modes) == 0 {
		return nil
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	now := s.Now().UTC()
	start := time.Now()
	if err := repository.SyncLifecycleModes(ctx, s.Pool, modes, s.Retention.Automatic, now); err != nil {
		return err
	}
	var job repository.LifecycleJob
	var totals repository.LifecycleRun
	var complete bool
	err := pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SET LOCAL lock_timeout='250ms'"); err != nil {
			return err
		}
		var err error
		job, err = repository.ClaimLifecycle(ctx, tx, modes, now)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		policy := s.Retention.Jobs[job.Job]
		p := BatchPolicy{Mode: policy.Mode, TTL: policy.TTL, BatchSize: policy.Limit(job.CanaryLimit, job.CanaryUsed), TaskScope: job.TaskScope, Cutoff: now.Add(-policy.TTL)}
		// Never expand a resumed scan or ignore a newly increased TTL.
		if job.Cutoff != nil && job.Cutoff.Before(p.Cutoff) {
			p.Cutoff = job.Cutoff.UTC()
		}
		result, err := s.Handlers[job.Job](ctx, tx, now, p, job.Cursor)
		if err != nil {
			return err
		}
		if result.Scanned > int64(p.BatchSize) || result.Deleted > result.Eligible || result.Eligible+result.Blocked > result.Scanned ||
			result.Deleted < 0 || result.Blocked < 0 || result.Eligible < 0 ||
			result.CanaryCost() < result.Deleted || result.CanaryCost() > int64(p.BatchSize) ||
			(p.Mode != "apply" && result.CanaryCost() != 0) ||
			(result.More && (result.NextCursor == "" || result.NextCursor == job.Cursor)) {
			return errors.New("invalid lifecycle batch result")
		}
		complete = !result.More
		totals, err = repository.SaveLifecycle(ctx, tx, job.Job, p.Mode, now, s.Now().UTC(), p.Cutoff, result, time.Since(start))
		return err
	})
	if err == nil && complete {
		completedRun(job.Job, modes[job.Job], totals)
	}
	// A locked row remains visible to the deadline query. Suppress probes
	// across concurrent scheduler wakes until the next bounded retry.
	if err == nil && job.Job == "" {
		// Reconciliation alone can finish all work (off, or a new
		// allowance for a future deadline). Only retry a still-due row.
		s.lifecycleRetryAt.Store(nil)
		if at := s.nextLifecycle(parent); !at.IsZero() && !at.After(s.Now()) {
			retry := s.Now().Add(time.Second)
			s.lifecycleRetryAt.Store(&retry)
		}
	}
	if err == nil || parent.Err() != nil || job.Version == "" {
		return err
	}
	// The batch context may have expired. Retry only this job after rollback.
	record, stop := context.WithTimeout(parent, 250*time.Millisecond)
	defer stop()
	retry := s.Now().UTC().Add(lifecycleRetry(job.Failures))
	if saved, e := repository.FailLifecycle(record, s.Pool, job, now, retry); e != nil {
		return e
	} else if saved {
		s.failedRun(job.Job, modes[job.Job], job.Failures+1)
	}
	return nil
}
