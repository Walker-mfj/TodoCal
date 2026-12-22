package diagnostics

import (
	"log/slog"
	"slices"
	"time"
)

// Metrics are sparse. Missing observations are deliberately omitted.
type LifecycleSummary struct {
	Event, Job, Mode, Outcome, TableName, Reason string
	Metrics                                      map[string]float64
}

var lifecycleMetrics = map[string][]string{
	"auth_expiry":        {"deleted", "failures", "oldest_age_seconds"},
	"scheduler_health":   {"last_success_unix", "due_unix", "lag_seconds", "start_lag_seconds", "failures", "completed", "retry", "sent", "expired", "failed", "canceled", "quiet_hours", "stalled", "reconciliation_stale"},
	"lifecycle_daily":    {"day_start_unix", "deleted_today"},
	"lifecycle_run":      {"scanned", "eligible", "deleted", "blocked", "duration_ms", "batch_count", "failures"},
	"lifecycle_health":   {"budget_exhausted", "measurement_failures", "measurement_stale", "measurement_in_progress", "paused", "last_success_unix", "success_age_seconds", "deleted_today", "consecutive_failures", "backlog", "blocked", "eligible", "growth_days", "measurement_age_seconds", "response_bytes", "oldest_age_seconds"},
	"lifecycle_postgres": {"database_bytes", "database_budget_ratio", "table_bytes", "dead_tuples", "live_tuples", "last_autovacuum_unix", "autovacuum_count"},
}

var lifecycleLabels = map[string][]string{
	"job":         {"focus", "dispatch", "horizon", "undo", "sessions", "receipts", "tasks", "outbox"},
	"mode":        {"off", "dry_run", "apply"},
	"outcome":     {"completed", "failed", "idle", "future", "running", "retry", "stalled", "unknown", "due"},
	"reason":      {"batch_error"},
	"table_name":  {"auth_attempts", "push_subscriptions", "tasks", "task_events", "schedule_undos", "mutation_receipts", "auth_sessions", "auth_refresh_tokens", "notification_outbox", "focus_sessions", "daily_snapshots", "daily_plan_entries", "recurrence_exceptions"},
	"environment": {"production", "staging", "development"},
}

// Revalidate at both boundaries. Arbitrary slog callers cannot add payloads,
// identifiers, release metadata or trace context to these events.
func safeLifecycle(event string, in map[string]any) map[string]any {
	out := map[string]any{"service": "api", "event": event}
	for key, allowed := range lifecycleLabels {
		if label, ok := in[key].(string); ok && slices.Contains(allowed, label) {
			out[key] = label
		}
	}
	for _, key := range lifecycleMetrics[event] {
		if value, ok := in[key].(float64); ok && value >= 0 {
			out[key] = value
		}
	}
	if raw, ok := in["time"].(string); ok {
		if t, err := time.Parse(time.RFC3339Nano, raw); err == nil {
			out["dt"] = t.UTC().Format(time.RFC3339Nano)
		}
	}
	return out
}

func RecordLifecycle(s LifecycleSummary) {
	if lifecycleMetrics[s.Event] == nil {
		return
	}
	in := map[string]any{"job": s.Job, "mode": s.Mode, "outcome": s.Outcome, "table_name": s.TableName, "reason": s.Reason}
	for k, n := range s.Metrics {
		in[k] = n
	}
	var attrs []any
	for k, v := range safeLifecycle(s.Event, in) {
		if k != "service" {
			attrs = append(attrs, k, v)
		}
	}
	slog.Info("lifecycle", attrs...)
}
