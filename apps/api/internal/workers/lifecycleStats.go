package workers

import (
	"context"
	"errors"
	"github.com/jackc/pgx/v5"
	"log/slog"
	"time"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/repository"
)

func completedRun(job, mode string, r repository.LifecycleRun) {
	diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_run", Job: job, Mode: mode, Outcome: "completed", Metrics: map[string]float64{
		"scanned": float64(r.Scanned), "eligible": float64(r.Eligible), "deleted": float64(r.Deleted), "blocked": float64(r.Blocked), "batch_count": float64(r.Batches), "duration_ms": float64(r.Duration), "failures": 0,
	}})
}

func (s *NotificationSchedule) failedRun(job, mode string, failures int) {
	now := s.Now()
	if raw, ok := s.lastFailure.Load(job); ok && now.Sub(raw.(time.Time)) < time.Minute {
		return
	}
	s.lastFailure.Store(job, now)
	diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_run", Job: job, Mode: mode, Outcome: "failed", Reason: "batch_error", Metrics: map[string]float64{"failures": float64(failures)}})
}

// RunLifecycleStats shares the scheduler's leadership context, but never
// waits on the completion of a worker lane.
func (s *NotificationSchedule) RunLifecycleStats(ctx context.Context, budget int64) {
	ticker := time.NewTicker(15 * time.Minute)
	defer ticker.Stop()
	for i := 0; ctx.Err() == nil; i++ {
		s.reportLifecycle(ctx, i%4 == 0, budget)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *NotificationSchedule) reportLifecycle(parent context.Context, hourly bool, budget int64) {
	now := s.Now().UTC()
	if hourly || (now.Hour() == 0 && now.Minute() < 15) {
		day := now.Truncate(24 * time.Hour).Add(-24 * time.Hour)
		ctx, cancel := context.WithTimeout(parent, 2*time.Second)
		totals, err := repository.FinalizedTotals(ctx, s.Pool, day)
		cancel()
		if err != nil {
			slog.Warn("lifecycle daily totals unavailable")
		}
		for _, total := range totals {
			diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_daily", Job: total.Job, Mode: total.Mode, Metrics: map[string]float64{"day_start_unix": float64(day.Unix()), "deleted_today": float64(total.Deleted)}})
		}
	}
	read := func() []repository.LifecycleHealth {
		ctx, cancel := context.WithTimeout(parent, 2*time.Second)
		defer cancel()
		jobs, err := repository.LifecycleHealthRows(ctx, s.Pool, now)
		if err != nil {
			slog.Warn("lifecycle health unavailable")
		}
		return jobs
	}
	jobs := read()
	changed := false
	for _, j := range jobs {
		if j.Mode == "off" || (j.Measured != nil && !j.Measured.Before(now.Truncate(24*time.Hour))) {
			continue
		}
		if j.Job != "outbox" && (s.Handlers[j.Job] == nil || s.Retention.Jobs[j.Job].Mode != j.Mode) {
			continue
		}
		if err := s.measureLifecycle(parent, now, j); err != nil {
			slog.Warn("lifecycle measurement unavailable")
			continue
		}
		changed = true
	}
	if changed {
		jobs = read()
	}
	for _, j := range jobs {
		m := map[string]float64{"consecutive_failures": float64(j.Failures), "deleted_today": float64(j.Today)}
		m["paused"] = 0
		if j.Paused {
			m["paused"] = 1
		}
		base := j.Enabled
		if j.Success != nil {
			m["last_success_unix"] = float64(j.Success.Unix())
			base = j.Success
		}
		if base != nil && !j.Paused {
			m["success_age_seconds"] = max(0, now.Sub(*base).Seconds())
		}
		if j.Measured != nil {
			m["measurement_age_seconds"] = max(0, now.Sub(*j.Measured).Seconds())
			m["backlog"] = float64(*j.Backlog)
			if j.Blocked != nil {
				m["blocked"] = float64(*j.Blocked)
				m["eligible"] = float64(*j.Backlog - *j.Blocked)
			}
			if j.ResponseBytes != nil {
				m["response_bytes"] = float64(*j.ResponseBytes)
			}
			if j.OldestAgeSeconds != nil {
				m["oldest_age_seconds"] = float64(*j.OldestAgeSeconds)
			}
			if j.Growth != nil {
				m["growth_days"] = float64(*j.Growth)
			}
		}
		diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_health", Job: j.Job, Mode: j.Mode, Metrics: m})
	}
	if !hourly {
		return
	}
	ctx, cancel := context.WithTimeout(parent, 2*time.Second)
	tables, err := repository.PostgresTables(ctx, s.Pool)
	cancel()
	if err != nil {
		slog.Warn("lifecycle table statistics unavailable")
	}
	for _, t := range tables {
		m := map[string]float64{}
		for k, n := range map[string]*int64{"table_bytes": t.Bytes, "dead_tuples": t.Dead, "live_tuples": t.Live, "autovacuum_count": t.Count} {
			if n != nil {
				m[k] = float64(*n)
			}
		}
		if t.Vacuum != nil {
			m["last_autovacuum_unix"] = float64(t.Vacuum.Unix())
		}
		diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_postgres", TableName: t.Name, Metrics: m})
	}
	ctx, cancel = context.WithTimeout(parent, 2*time.Second)
	defer cancel()
	var size int64
	if err := s.Pool.QueryRow(ctx, "SELECT pg_database_size(current_database())").Scan(&size); err != nil {
		slog.Warn("database size unavailable")
		return
	}
	m := map[string]float64{"database_bytes": float64(size)}
	if budget > 0 {
		m["database_budget_ratio"] = float64(size) / float64(budget)
	}
	diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_postgres", Metrics: m})
}

// Read a single consistent snapshot, even for an exhausted apply canary.
// Never reuse the cleanup cursor, stale run cutoff or remaining delete limit.
// A timeout leaves the previous sample intact and retries on the next tick.
func (s *NotificationSchedule) measureLifecycle(parent context.Context, now time.Time, j repository.LifecycleHealth) error {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	var sample BatchResult
	opts := pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}
	err := pgx.BeginTxFunc(ctx, s.Pool, opts, func(tx pgx.Tx) error {
		if j.Job == "outbox" {
			var err error
			sample.Eligible, err = repository.MeasureOutbox(ctx, tx, now)
			return err
		}
		policy := s.Retention.Jobs[j.Job]
		p := BatchPolicy{Mode: "dry_run", BatchSize: policy.BatchSize, TTL: policy.TTL, TaskScope: j.TaskScope, Cutoff: now.Add(-policy.TTL)}
		cursor := ""
		for ctx.Err() == nil {
			page, err := s.Handlers[j.Job](ctx, tx, now, p, cursor)
			if err != nil {
				return err
			}
			if page.Deleted != 0 || page.Scanned > int64(p.BatchSize) || page.Blocked < 0 || page.Eligible < 0 || page.Blocked+page.Eligible > page.Scanned ||
				(page.More && (page.NextCursor == "" || page.NextCursor == cursor)) {
				return errors.New("invalid measurement page")
			}
			sample.Eligible += page.Eligible
			sample.Blocked += page.Blocked
			sample.ResponseBytes += page.ResponseBytes
			sample.OldestAgeSeconds = max(sample.OldestAgeSeconds, page.OldestAgeSeconds)
			if !page.More {
				return nil
			}
			cursor = page.NextCursor
		}
		return ctx.Err()
	})
	if err != nil {
		return err
	}
	return repository.SaveMeasurement(ctx, s.Pool, now, j, sample)
}
