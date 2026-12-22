package workers

import (
	"sync/atomic"
	"time"

	"focuscalendar/internal/diagnostics"
)

type laneHealth struct {
	lastSuccess, due, unchangedSince time.Time
	startLag                         time.Duration
	completed, failed                int
}

// Only the coordinator updates lane state. A successful database check with
// nothing due is a successful reconciliation even on a completely idle site.
func (h *laneHealth) reconcile(now, due time.Time) {
	if !h.due.Equal(due) {
		h.unchangedSince = now
	}
	h.due = due
	if due.IsZero() || due.After(now) {
		h.lastSuccess = now
	}
}

func (h *laneHealth) summary(job Job, now, lastQuery, retryAt time.Time, busy bool) diagnostics.LifecycleSummary {
	m := map[string]float64{"completed": float64(h.completed), "failures": float64(h.failed), "reconciliation_stale": 0, "stalled": 0}
	if !h.lastSuccess.IsZero() {
		m["last_success_unix"] = float64(h.lastSuccess.Unix())
	}
	if !h.due.IsZero() {
		m["due_unix"] = float64(h.due.Unix())
	}
	if h.completed+h.failed > 0 || busy {
		m["start_lag_seconds"] = h.startLag.Seconds()
	}
	state := "idle"
	switch {
	case lastQuery.IsZero() || now.Sub(lastQuery) > 17*time.Minute:
		m["reconciliation_stale"] = 1
		state = "unknown"
	case h.due.IsZero():
	case h.due.After(now):
		state = "future"
	default:
		m["lag_seconds"] = now.Sub(h.due).Seconds()
		state = "due"
		switch {
		case now.Sub(h.due) >= 2*time.Minute && now.Sub(h.unchangedSince) >= 2*time.Minute:
			state = "stalled"
			m["stalled"] = 1
		case retryAt.After(now):
			state = "retry"
		case busy:
			state = "running"
		}
	}
	return diagnostics.LifecycleSummary{Event: "scheduler_health", Job: [...]string{"focus", "dispatch", "horizon"}[job], Outcome: state, Metrics: m}
}

var dispatchOutcomes = [...]string{"sent", "expired", "failed", "canceled", "quiet_hours", "retry"}

type dispatchCounts [len(dispatchOutcomes)]atomic.Uint64

func (c *dispatchCounts) record(outcome string) {
	for i, name := range dispatchOutcomes {
		if outcome == name {
			c[i].Add(1)
			return
		}
	}
}
func (c *dispatchCounts) drain(m map[string]float64) {
	for i, name := range dispatchOutcomes {
		m[name] = float64(c[i].Swap(0))
	}
}
