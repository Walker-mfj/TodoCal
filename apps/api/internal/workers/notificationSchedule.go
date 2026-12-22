package workers

import (
	"context"
	"errors"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/repository"
	"focuscalendar/internal/services"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// NotificationSchedule implements bounded DB operations for the coordinator.
// Each account lane owns its cursor and must run at most once concurrently,
// as guaranteed by Scheduler. Different lanes and Next can run independently.
type NotificationSchedule struct {
	Pool          *pgxpool.Pool
	Now           func() time.Time
	Notifications services.NotificationWorker
	Lifecycle     *LifecycleRunner
	focusTurn     accountTurn
	horizonTurn   accountTurn
	dispatch      dispatchCounts
}

func (s *NotificationSchedule) Next(ctx context.Context) (Deadlines, error) {
	var out Deadlines
	due, err := repository.ScheduleDeadlines(ctx, s.Pool)
	if err != nil {
		return out, err
	}
	for j, at := range map[Job]*time.Time{Focus: due.Focus, Horizon: due.Horizon, Cleanup: due.Cleanup} {
		if at != nil {
			out[j] = *at
		}
	}
	out[Dispatch], err = s.Notifications.NextDue(ctx)
	if err == nil && s.Lifecycle != nil {
		out[Lifecycle] = s.Lifecycle.nextLifecycle(ctx)
	}
	return out, err
}

func (s *NotificationSchedule) Run(ctx context.Context, job Job) error {
	switch job {
	case Focus:
		return s.settleFocus(ctx)
	case Dispatch:
		worker := s.Notifications
		worker.OnOutcome = s.dispatch.record
		_, err := worker.Run(ctx, 3)
		return err
	case Horizon:
		return s.extendHorizon(ctx)
	case Lifecycle:
		if s.Lifecycle == nil {
			return nil
		}
		return s.Lifecycle.RunLifecycle(ctx)
	case Cleanup:
		return s.cleanup(ctx)
	default:
		return errors.New("unknown scheduler job")
	}
}

func (s *NotificationSchedule) settleFocus(ctx context.Context) error {
	return s.focusTurn.run(ctx, func(ctx context.Context, after string) (string, error) {
		return repository.NextFocusAccount(ctx, s.Pool, s.Now(), after)
	}, func(ctx context.Context, user string) error {
		// The account lock serializes with pause/resume/edit. Revalidate in SettleFocus.
		// Do not run historical planning/recurrence settlement on this urgent lane.
		return database.WithTx(ctx, s.Pool, user, func(tx pgx.Tx, _ string) error {
			return services.SettleFocus(ctx, tx, user, s.Now())
		})
	})
}

func (s *NotificationSchedule) extendHorizon(ctx context.Context) error {
	return s.horizonTurn.run(ctx, func(ctx context.Context, after string) (string, error) {
		return repository.NextHorizonAccount(ctx, s.Pool, s.Now(), after)
	}, func(ctx context.Context, user string) error {
		// Lock settings BEFORE the queue row: mutations take the same order and their
		// invalidation trigger cannot be overwritten by a concurrent materialization.
		return database.WithTx(ctx, s.Pool, user, func(tx pgx.Tx, zone string) error {
			return services.AdvanceReminderHorizon(ctx, tx, user, zone, s.Now)
		})
	})
}

func (s *NotificationSchedule) cleanup(ctx context.Context) (runErr error) {
	start := time.Now()
	var version string
	defer func() {
		if runErr == nil || version == "" || ctx.Err() == context.Canceled {
			return
		}
		record, cancel := context.WithTimeout(context.WithoutCancel(ctx), 250*time.Millisecond)
		defer cancel()
		if failures, err := repository.RecordOutboxFailure(record, s.Pool, version); err == nil && s.Lifecycle != nil {
			s.Lifecycle.failedRun("outbox", "apply", failures)
		}
	}()
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()
	due, version, err := repository.LockOutboxCleanup(ctx, tx)
	if err != nil {
		return err
	}
	now := s.Now()
	if due.After(now) {
		return nil
	}
	const batchSize = 500
	deleted, err := repository.DeleteExpiredNotifications(ctx, tx, now, batchSize)
	if err != nil {
		return err
	}
	next := now.Add(24 * time.Hour)
	if deleted == batchSize {
		next = now.Add(time.Second)
	}
	totals, err := repository.SaveOutbox(ctx, tx, s.Now().UTC(), next, deleted, time.Since(start))
	if err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	if deleted < batchSize {
		completedRun("outbox", "apply", totals)
	}
	return nil
}
