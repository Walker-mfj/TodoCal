package diagnostics

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHTTPMetricsCountBeforeSamplingAndProbeSuppression(t *testing.T) {
	before := httpTotals.snapshot()
	for _, outcome := range []string{"completed", "canceled", "failed"} {
		for range 100 {
			ctx, cancel := context.WithCancel(context.Background())
			handler := HTTP(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				SetRoute(r.Context(), "GET /healthz")
				switch outcome {
				case "completed":
					w.WriteHeader(200)
				case "failed":
					w.WriteHeader(500)
				case "canceled":
					cancel()
					CancelRequest(r.Context(), context.Canceled)
					panic(http.ErrAbortHandler)
				}
			}), slog.New(slog.NewJSONHandler(io.Discard, nil)))
			func() {
				defer func() {
					if v := recover(); v != nil && v != http.ErrAbortHandler {
						panic(v)
					}
				}()
				handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/healthz", nil).WithContext(ctx))
			}()
			cancel()
		}
	}
	after := httpTotals.snapshot()
	for _, key := range []string{"requests_completed_total", "requests_canceled_total", "requests_failed_total"} {
		if after[key].(uint64)-before[key].(uint64) != 100 {
			t.Fatalf("lost %s: before=%v after=%v", key, before, after)
		}
	}
	if after["requests_total"].(uint64)-before["requests_total"].(uint64) != 300 {
		t.Fatal(after)
	}
}

func TestSummaryBypassesLogBudgetsAndRetainsCumulativeTotals(t *testing.T) {
	var bodies [][]byte
	client := &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		bodies = append(bodies, body)
		status := 200
		if len(bodies) == 1 {
			status = 503
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader("")), Header: make(http.Header)}, nil
	})}
	sender := &logSender{queue: make(chan []byte, 1), budget: dailyBudget{limit: 0}, routineBudget: dailyBudget{limit: 0}}
	for range 100 {
		_, _ = sender.Write([]byte(`{"event":"http_request_completed","outcome":"canceled","response_complete":false}`))
	}
	sender.sendSummary(context.Background(), client, "https://telemetry.example/", "token")
	sender.sendSummary(context.Background(), client, "https://telemetry.example/", "token")
	if len(bodies) != 2 {
		t.Fatal("summary depended on ordinary log budget")
	}
	var first, second map[string]any
	if err := json.Unmarshal(bodies[0], &first); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(bodies[1], &second); err != nil {
		t.Fatal(err)
	}
	if first["instance_id"] == nil || second["instance_id"] != first["instance_id"] || first["requests_total"] != second["requests_total"] {
		t.Fatalf("non-cumulative summary: %v %v", first, second)
	}
	if second["log_sampled_out_total"] != float64(99) || second["log_budget_dropped_total"] != float64(1) || second["telemetry_export_failures_total"] != float64(1) {
		t.Fatal(second)
	}
	if sender.budget.used != 0 || sender.routineBudget.used != 0 {
		t.Fatal("summary consumed request-log budget")
	}
}

func TestSummaryIdentityChangesAcrossProcessInstances(t *testing.T) {
	a, b := newHTTPMetrics(), newHTTPMetrics()
	if a.snapshot()["instance_id"] == b.snapshot()["instance_id"] {
		t.Fatal("restart would combine unrelated counters")
	}
	a.record("canceled", true, true)
	snapshot := a.snapshot()
	if snapshot["requests_total"] != uint64(1) || snapshot["traces_started_total"] != uint64(1) || snapshot["traces_sampled_total"] != uint64(1) {
		t.Fatal(snapshot)
	}
}

func TestExporterShutdownSendsSummaryWithValidatedRelease(t *testing.T) {
	old := http.DefaultTransport
	var got map[string]any
	http.DefaultTransport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Error(err)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("")), Header: make(http.Header)}, nil
	})
	defer func() { http.DefaultTransport = old }()
	release := strings.Repeat("a", 40)
	sender := newLogSender("https://telemetry.example/", "token", release, "staging")
	sender.Close()
	if got["event"] != "request_telemetry_summary" || got["release"] != release || got["environment"] != "staging" || got["requests_total"] == nil {
		t.Fatal(got)
	}
	if safeLog(map[string]any{"event": "request_telemetry_summary", "requests_total": float64(999)}) != nil {
		t.Fatal("summary can be injected through ordinary log input")
	}
}
