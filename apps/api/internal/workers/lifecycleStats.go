package workers

import (
	"context"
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
	ctx, cancel := context.WithTimeout(parent, 2*time.Second)
	jobs, err := repository.LifecycleHealthRows(ctx, s.Pool, now)
	cancel()
	if err != nil {
		slog.Warn("lifecycle health unavailable")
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
			if j.Growth != nil {
				m["growth_days"] = float64(*j.Growth)
			}
		}
		diagnostics.RecordLifecycle(diagnostics.LifecycleSummary{Event: "lifecycle_health", Job: j.Job, Mode: j.Mode, Metrics: m})
		if j.Job == "outbox" && (j.Measured == nil || !j.Measured.UTC().Truncate(24*time.Hour).Equal(now.Truncate(24*time.Hour)) || (j.Success != nil && j.Success.After(*j.Measured))) {
			scan, stop := context.WithTimeout(parent, 2*time.Second)
			if repository.MeasureOutbox(scan, s.Pool, now) != nil {
				slog.Warn("outbox measurement unavailable")
			}
			stop()
		}
	}
	if !hourly {
		return
	}
	ctx, cancel = context.WithTimeout(parent, 2*time.Second)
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
