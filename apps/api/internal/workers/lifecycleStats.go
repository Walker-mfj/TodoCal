package workers

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"focuscalendar/internal/config"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
)

func completedRun(job, mode string, r repository.LifecycleRun) {
	diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_run", Job: job, Mode: mode, Outcome: "completed", Metrics: map[string]float64{
		"scanned": float64(r.Scanned), "eligible": float64(r.Eligible), "deleted": float64(r.Deleted), "blocked": float64(r.Blocked), "batch_count": float64(r.Batches), "duration_ms": float64(r.Duration), "failures": 0,
	}})
}

func (s *LifecycleRunner) failedRun(job, mode string, failures int) {
	now := s.Now()
	if raw, ok := s.lastFailure.Load(job); ok && now.Sub(raw.(time.Time)) < time.Minute {
		return
	}
	s.lastFailure.Store(job, now)
	diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_run", Job: job, Mode: mode, Outcome: "failed", Reason: "batch_error", Metrics: map[string]float64{"failures": float64(failures)}})
}

// RunLifecycleStats shares the scheduler's leadership context, but never
// waits on the completion of a worker lane.
func (s *LifecycleRunner) RunLifecycleStats(ctx context.Context, budget int64) {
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

func (s *LifecycleRunner) reportLifecycle(parent context.Context, hourly bool, budget int64) {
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
		changed = true
		if err := s.measureLifecycle(parent, now, j); err != nil {
			slog.Warn("lifecycle measurement unavailable", "job", j.Job)
		}
	}
	if changed {
		jobs = read()
	}
	for _, j := range jobs {
		m := lifecycleHealthMetrics(j, now)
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

func lifecycleHealthMetrics(j repository.LifecycleHealth, now time.Time) map[string]float64 {
	m := map[string]float64{"consecutive_failures": float64(j.Failures), "deleted_today": float64(j.Today)}
	m["paused"] = 0
	if j.Paused {
		m["paused"] = 1
	}
	m["budget_exhausted"] = 0
	if j.BudgetExhausted {
		m["budget_exhausted"] = 1
	}
	m["measurement_failures"] = float64(j.MeasurementFailures)
	m["measurement_in_progress"] = 0
	if j.MeasurementStarted != nil {
		m["measurement_in_progress"] = 1
	}
	m["measurement_stale"] = 0
	last := j.Measured
	if last == nil {
		last = j.Enabled
	}
	stale := last != nil && now.Sub(*last) >= 26*time.Hour
	if stale {
		m["measurement_stale"] = 1
	}
	base := j.Enabled
	if j.Success != nil {
		m["last_success_unix"] = float64(j.Success.Unix())
		base = j.Success
	}
	if base != nil && !j.Paused && !j.BudgetExhausted {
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
		if j.Growth != nil && !stale {
			m["growth_days"] = float64(*j.Growth)
		}
	}
	return m
}

// Each read-only page has a separate snapshot. Keep the cutoff and logical
// clock fixed across ticks. The result is a rolling estimate under writes.
func (s *LifecycleRunner) measureLifecycle(parent context.Context, now time.Time, j repository.LifecycleHealth) error {
	policy := s.Retention.Jobs[j.Job]
	handler := s.Handlers[j.Job]
	if j.Job == "outbox" {
		handler = repository.MeasureOutboxPage
		policy = config.RetentionPolicy{BatchSize: 500, TTL: 30 * 24 * time.Hour}
	}
	if handler == nil || policy.BatchSize <= 0 {
		return errors.New("invalid measurement policy")
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	m, err := repository.BeginMeasurement(ctx, s.Pool, j, now, policy.TTL)
	if err != nil {
		return err
	}
	p := BatchPolicy{Mode: "dry_run", BatchSize: policy.BatchSize, TTL: policy.TTL, TaskScope: j.TaskScope, Cutoff: m.Cutoff}
	opts := pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}
	for pages := 0; pages < 128; pages++ {
		var page BatchResult
		err = pgx.BeginTxFunc(ctx, s.Pool, opts, func(tx pgx.Tx) error {
			var e error
			page, e = handler(ctx, tx, m.Started.UTC(), p, m.Cursor)
			return e
		})
		if err == nil && (page.CanaryCost() != 0 || page.Scanned > int64(p.BatchSize) || page.Blocked < 0 || page.Eligible < 0 || page.Blocked+page.Eligible > page.Scanned ||
			(page.More && (page.NextCursor == "" || page.NextCursor == m.Cursor))) {
			err = errors.New("invalid measurement page")
		}
		if err == nil {
			err = m.Advance(ctx, s.Pool, j, page)
		}
		if err != nil {
			if parent.Err() == nil {
				record, stop := context.WithTimeout(parent, time.Second)
				defer stop()
				err = errors.Join(err, repository.FailMeasurement(record, s.Pool, j.Job, m.Version))
			}
			return err
		}
		if !page.More {
			return nil
		}
		if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) < time.Second {
			break
		}
	}
	return nil
}
