package diagnostics

import (
	"bytes"
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"go.opentelemetry.io/otel/codes"
	sdk "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHandledConstraintIsNotRequestFailure(t *testing.T) {
	rec := tracetest.NewSpanRecorder()
	provider := sdk.NewTracerProvider(sdk.WithSampler(sdk.AlwaysSample()), sdk.WithSpanProcessor(rec))
	old := tracer
	tracer = provider.Tracer("test")
	tracingEnabled.Store(true)
	defer func() { tracer = old; tracingEnabled.Store(false); _ = provider.Shutdown(context.Background()) }()
	for _, unhandled := range []bool{false, true} {
		var logs bytes.Buffer
		h := HTTP(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			SetRoute(r.Context(), "POST /api/v1/auth/register")
			err := &pgconn.PgError{Code: "23505", Message: "private email"}
			pg := PGTracer{}
			q := pg.TraceQueryStart(r.Context(), nil, pgx.TraceQueryStartData{})
			pg.TraceQueryEnd(q, nil, pgx.TraceQueryEndData{Err: err})
			if unhandled {
				RecordError(r.Context(), err)
				w.WriteHeader(500)
			} else {
				w.WriteHeader(409)
			}
		}), slog.New(slog.NewJSONHandler(&logs, nil)))
		h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequestWithContext(t.Context(), "POST", "/api/v1/auth/register", nil))
		var got map[string]any
		if err := json.Unmarshal(logs.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		root := rec.Ended()[len(rec.Ended())-1]
		if unhandled {
			if got["outcome"] != "failed" || root.Status().Code != codes.Error {
				t.Fatal(got)
			}
		} else {
			if got["outcome"] != "completed" || got["level"] != "INFO" || root.Status().Code == codes.Error {
				t.Fatalf("handled constraint marked failed: %v, span=%v", got, root.Status())
			}
		}
	}
}

func TestHandledConstraintUsesRoutineLogBudget(t *testing.T) {
	sender := &logSender{queue: make(chan []byte, 1), budget: dailyBudget{limit: 10000}, routineBudget: dailyBudget{limit: 1000}}
	for range 100 {
		_, _ = sender.Write([]byte(`{"event":"http_request_completed","outcome":"completed","status_code":409,"error_category":"database_constraint","response_complete":true}`))
		select {
		case <-sender.queue:
		default:
		}
	}
	if sender.budget.used != 1 || sender.routineBudget.used != 1 {
		t.Fatalf("handled faults bypass sampling: total=%d routine=%d", sender.budget.used, sender.routineBudget.used)
	}
}
