package diagnostics

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"sync"
	"sync/atomic"
	"time"
)

func validEndpoint(v string) bool {
	u, e := url.Parse(v)
	return e == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && u.RawQuery == "" && u.Fragment == ""
}

type dailyBudget struct {
	mu          sync.Mutex
	day         string
	used, limit int
}

func (b *dailyBudget) allow() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	day := time.Now().UTC().Format("2006-01-02")
	if day > b.day {
		b.day = day
		b.used = 0
	}
	if b.used >= b.limit {
		return false
	}
	b.used++
	return true
}

// logSender accepts only structured diagnostics, never arbitrary application
// log messages. Limits are per process; provider quotas must cap the account.
type logSender struct {
	queue                                                                   chan []byte
	cancel                                                                  context.CancelFunc
	done                                                                    chan struct{}
	budget                                                                  dailyBudget
	routineBudget                                                           dailyBudget
	dropped, lifecycleDropped                                               atomic.Uint64
	sample                                                                  atomic.Uint64
	seen, sampledOut, budgetDropped, queueDropped, exported, exportFailures atomic.Uint64
	release, environment                                                    string
}

func newLogSender(endpoint, token string, metadata ...string) *logSender {
	s := &logSender{queue: make(chan []byte, 64), done: make(chan struct{}), budget: dailyBudget{limit: 10000}, routineBudget: dailyBudget{limit: 1000}}
	if len(metadata) == 2 {
		s.release, s.environment = metadata[0], metadata[1]
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel
	client := &http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	go func() {
		defer close(s.done)
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				final, finish := context.WithTimeout(context.Background(), 2*time.Second)
				s.sendSummary(final, client, endpoint, token)
				finish()
				return
			case <-ticker.C:
				s.sendSummary(ctx, client, endpoint, token)
			case b := <-s.queue:
				if s.send(ctx, client, endpoint, token, b) {
					s.exported.Add(1)
				} else {
					s.drop(b)
				}
			}
		}
	}()
	return s
}

func (s *logSender) send(ctx context.Context, client *http.Client, endpoint, token string, body []byte) bool {
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewReader(body))
	if err != nil {
		s.exportFailures.Add(1)
		return false
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		s.exportFailures.Add(1)
		return false
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	_ = resp.Body.Close()
	if resp.StatusCode >= 300 {
		s.exportFailures.Add(1)
		return false
	}
	return true
}
func (s *logSender) Write(p []byte) (int, error) {
	// Export is best effort. Filtering or dropping a record consumes the write.
	s.enqueue(p)
	return len(p), nil
}

func (s *logSender) enqueue(p []byte) {
	var fields map[string]any
	if json.Unmarshal(p, &fields) != nil {
		return
	}
	fields = safeLog(fields)
	if len(fields) == 0 {
		return
	}
	s.seen.Add(1)
	// Routine traffic may use at most 10% of the total daily budget.
	// Sampling alone cannot protect the error budget against sustained traffic.
	event, _ := fields["event"].(string)
	critical := lifecycleMetrics[event] != nil || fields["event"] == "scheduled_operation_failed" || fields["error_category"] != nil
	if fields["event"] == "http_request_completed" {
		n, _ := fields["status_code"].(float64)
		switch fields["outcome"] {
		case "completed":
			critical = n >= 500 || fields["response_complete"] == false
		case "canceled":
			critical = n >= 500
		case "failed":
			critical = true
		default:
			critical = critical || n >= 500 || fields["response_complete"] == false
		}
		if !critical && s.sample.Add(1)%100 != 0 {
			s.sampledOut.Add(1)
			return
		}
	}
	if !critical && !s.routineBudget.allow() {
		s.budgetDropped.Add(1)
		s.drop(p)
		return
	}
	fields["telemetry_dropped_total"] = s.dropped.Load()
	b, e := json.Marshal(fields)
	if e != nil || len(b) > 8192 || !s.budget.allow() {
		s.budgetDropped.Add(1)
		s.drop(p)
		return
	}
	select {
	case s.queue <- b:
	default:
		s.queueDropped.Add(1)
		s.drop(p)
	}
}
func (s *logSender) drop(raw []byte) {
	s.dropped.Add(1)
	var record struct{ Event string }
	if json.Unmarshal(raw, &record) == nil && lifecycleMetrics[record.Event] != nil {
		s.lifecycleDropped.Add(1)
	}
}
func (s *logSender) Close() { s.cancel(); <-s.done }
func safeLog(in map[string]any) map[string]any {
	event, _ := in["event"].(string)
	if lifecycleMetrics[event] != nil {
		return safeLifecycle(event, in)
	}
	if event != "http_request_completed" && event != "db_pool_summary" && event != "scheduled_operation_failed" {
		return nil
	}
	out := map[string]any{"event": event}
	stringsIn := map[string]string{}
	for k, v := range in {
		if s, ok := v.(string); ok {
			stringsIn[k] = s
		}
	}
	for k, v := range FilterContext(stringsIn) {
		out[k] = v
	}
	if out["trace_id"] != nil && out["span_id"] != nil {
		out["span"] = map[string]any{"trace_id": out["trace_id"], "span_id": out["span_id"]}
	}
	if input, ok := in["operations"].(map[string]any); ok {
		operations := map[string]any{}
		for name, raw := range input {
			if !stages[Stage(name)] {
				continue
			}
			fields, ok := raw.(map[string]any)
			if !ok {
				continue
			}
			metrics := map[string]any{}
			for _, key := range []string{"calls", "queries", "acquires", "duration_ms", "query_ms", "acquire_ms"} {
				if n, ok := fields[key].(float64); ok && n >= 0 {
					metrics[key] = n
				}
			}
			operations[name] = metrics
		}
		out["operations"] = operations
	}
	for _, k := range []string{"status_code", "duration_ms", "db_acquire_ms", "db_query_ms", "db_acquire_count", "db_query_count", "interval_ms", "acquired_conns", "idle_conns", "total_conns", "max_conns", "empty_acquire_delta", "canceled_acquire_delta", "acquire_duration_delta_ms"} {
		if n, ok := in[k].(float64); ok {
			out[k] = n
		}
	}
	for _, k := range []string{"response_complete", "db_context_already_done", "write_failed"} {
		if b, ok := in[k].(bool); ok {
			out[k] = b
		}
	}
	switch stringsIn["outcome"] {
	case "completed", "canceled", "failed":
		out["outcome"] = stringsIn["outcome"]
	}
	if revisionPattern.MatchString(stringsIn["release"]) {
		out["release"] = stringsIn["release"]
	}
	switch stringsIn["environment"] {
	case "production", "staging", "development":
		out["environment"] = stringsIn["environment"]
	}
	out["service"] = "api"
	if t, e := time.Parse(time.RFC3339Nano, stringsIn["time"]); e == nil {
		out["dt"] = t.UTC().Format(time.RFC3339Nano)
	}
	return out
}
