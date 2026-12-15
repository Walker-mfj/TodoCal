package diagnostics

import (
	"context"
	"encoding/json"
	"github.com/google/uuid"
	"net/http"
	"sync"
	"time"
)

// Totals are recorded at HTTP completion, before log/trace sampling and quiet
// probe suppression. A locked snapshot keeps numerator and denominator coherent.
type httpMetrics struct {
	mu                                           sync.Mutex
	instance                                     string
	started                                      time.Time
	completed, canceled, failed, traces, sampled uint64
}

var httpTotals = newHTTPMetrics()

func newHTTPMetrics() *httpMetrics {
	return &httpMetrics{instance: uuid.NewString(), started: time.Now().UTC()}
}
func (m *httpMetrics) record(outcome string, traced, sampled bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	switch outcome {
	case "completed":
		m.completed++
	case "canceled":
		m.canceled++
	case "failed":
		m.failed++
	}
	if traced {
		m.traces++
		if sampled {
			m.sampled++
		}
	}
}
func (m *httpMetrics) snapshot() map[string]any {
	m.mu.Lock()
	defer m.mu.Unlock()
	return map[string]any{
		"event": "request_telemetry_summary", "service": "api", "instance_id": m.instance, "process_started_at": m.started.Format(time.RFC3339Nano), "dt": time.Now().UTC().Format(time.RFC3339Nano),
		"requests_total": m.completed + m.canceled + m.failed, "requests_completed_total": m.completed, "requests_canceled_total": m.canceled, "requests_failed_total": m.failed,
		"traces_started_total": m.traces, "traces_sampled_total": m.sampled,
	}
}

// Summary delivery has its own fixed cadence, bypassing the sampled-log queue
// and daily budgets. Failed sends are not retried: a later cumulative snapshot
// carries the totals forward. One final bounded snapshot follows clean shutdown.
func (s *logSender) sendSummary(ctx context.Context, client *http.Client, endpoint, token string) {
	fields := httpTotals.snapshot()
	fields["lifecycle_dropped_total"] = s.lifecycleDropped.Load()
	fields["log_records_seen_total"] = s.seen.Load()
	fields["log_sampled_out_total"] = s.sampledOut.Load()
	fields["log_budget_dropped_total"] = s.budgetDropped.Load()
	fields["log_queue_dropped_total"] = s.queueDropped.Load()
	fields["log_exported_total"] = s.exported.Load()
	fields["telemetry_export_failures_total"] = s.exportFailures.Load()
	fields["trace_export_errors_total"] = traceExportErrors.Load()
	if revisionPattern.MatchString(s.release) {
		fields["release"] = s.release
	}
	switch s.environment {
	case "production", "staging", "development":
		fields["environment"] = s.environment
	}
	payload, err := json.Marshal(fields)
	if err != nil {
		return
	}
	s.send(ctx, client, endpoint, token, payload)
}
