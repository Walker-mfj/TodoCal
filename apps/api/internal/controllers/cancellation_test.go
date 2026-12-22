package controllers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"focuscalendar/internal/services"
	"github.com/jackc/pgx/v5"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"syscall"
	"testing"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/monitoring"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestIncomingCancellationOutcome(t *testing.T) {
	for _, tc := range []struct {
		name            string
		cancel, started bool
		err, earlier    error
		want            string
	}{
		{name: "wrapped incoming", cancel: true, err: fmt.Errorf("query: %w", context.Canceled), want: "canceled"},
		{name: "partial incoming", cancel: true, started: true, err: context.Canceled, want: "canceled"},
		{name: "live request", err: context.Canceled, want: "failed"},
		{name: "deadline", cancel: true, err: context.DeadlineExceeded, want: "failed"},
		{name: "postgres timeout", cancel: true, err: &pgconn.PgError{Code: "57014"}, want: "failed"},
		{name: "earlier failure", cancel: true, err: context.Canceled, earlier: errors.New("independent"), want: "failed"},
		{name: "joined failure", cancel: true, err: errors.Join(context.Canceled, errors.New("independent")), want: "failed"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			var logs bytes.Buffer
			s := New(nil, "", false)
			var reservations atomic.Int32
			reporter, err := monitoring.New("https://public@s.test.betterstackdata.com/1", "test", func(context.Context) bool { reservations.Add(1); return false })
			if err != nil {
				t.Fatal(err)
			}
			s.monitor = reporter
			h := diagnostics.HTTP(s.observe(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.started {
					w.WriteHeader(202)
				}
				if tc.earlier != nil {
					diagnostics.RecordError(r.Context(), tc.earlier)
				}
				if tc.cancel {
					cancel()
				}
				internal(w, tc.err)
			})), slog.New(slog.NewJSONHandler(&logs, nil)))
			w := httptest.NewRecorder()
			var aborted any
			func() {
				defer func() { aborted = recover() }()
				h.ServeHTTP(w, httptest.NewRequestWithContext(ctx, "GET", "/", nil))
			}()
			reporter.Close()
			if (reservations.Load() == 0) != (tc.want == "canceled") {
				t.Fatalf("unexpected error-tracking reservations: %d", reservations.Load())
			}
			var got map[string]any
			if err := json.Unmarshal(logs.Bytes(), &got); err != nil {
				t.Fatal(err, logs.String())
			}
			if got["outcome"] != tc.want {
				t.Fatalf("outcome: %v", got)
			}
			expected := 500
			if tc.name == "deadline" || tc.name == "postgres timeout" {
				expected = 503
			}
			if tc.want == "canceled" {
				if got["level"] == "ERROR" || got["error_category"] != "request_cancelled" || w.Body.Len() != 0 {
					t.Fatalf("cancellation became error: %v %s", got, w.Body.String())
				}
				if !tc.started && (got["status_code"] != nil || aborted != http.ErrAbortHandler) {
					t.Fatalf("unwritten cancellation must abort without synthetic status: %v %v", got, aborted)
				}
				if tc.started && got["status_code"] != float64(202) {
					t.Fatal(got)
				}
			} else if w.Code != expected || got["level"] != "ERROR" {
				t.Fatalf("failure hidden: %v", got)
			}
		})
	}
}

// Simulate the transport disappearing exactly when the domain response is written.
type canceledPipeWriter struct {
	*httptest.ResponseRecorder
	cancel context.CancelFunc
}

func (w canceledPipeWriter) Write([]byte) (int, error) { w.cancel(); return 0, syscall.EPIPE }

func TestHandledConstraintWithCanceledResponseWrite(t *testing.T) {
	for _, scenario := range []string{"handled", "unhandled", "earlier database failure", "later database failure", "explicit server failure", "second constraint", "later constraint"} {
		t.Run(scenario, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			var logs bytes.Buffer
			var reservations atomic.Int32
			reporter, err := monitoring.New("https://public@s.test.betterstackdata.com/1", "test", func(context.Context) bool { reservations.Add(1); return false })
			if err != nil {
				t.Fatal(err)
			}
			defer reporter.Close()
			s := New(nil, "", false)
			s.monitor = reporter
			h := diagnostics.HTTP(s.observe(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				observeDB := func(code string) {
					pg := diagnostics.PGTracer{}
					q := pg.TraceQueryStart(r.Context(), nil, pgx.TraceQueryStartData{})
					pg.TraceQueryEnd(q, nil, pgx.TraceQueryEndData{Err: &pgconn.PgError{Code: code}})
				}
				if scenario == "earlier database failure" {
					observeDB("08006")
				}
				if scenario == "second constraint" {
					observeDB("23505")
				}
				observeDB("23505")
				if scenario != "unhandled" {
					diagnostics.RecordHandledConstraint(r.Context())
				}
				if scenario == "later constraint" {
					observeDB("23505")
				}
				if scenario == "later database failure" {
					observeDB("08006")
				}
				if scenario == "explicit server failure" {
					diagnostics.RecordError(r.Context(), errors.New("independent"))
				}
				domainError(w, &services.Fault{Code: "registration", Message: "Already registered"})
			})), slog.New(slog.NewJSONHandler(&logs, nil)))
			h.ServeHTTP(canceledPipeWriter{httptest.NewRecorder(), cancel}, httptest.NewRequestWithContext(ctx, "POST", "/", nil))
			reporter.Close()
			var got map[string]any
			if err := json.Unmarshal(logs.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			if scenario == "handled" {
				if got["outcome"] != "canceled" || got["level"] != "INFO" || got["error_category"] != "request_cancelled" || reservations.Load() != 0 {
					t.Fatalf("handled constraint blocked cancellation: %v exceptions=%d", got, reservations.Load())
				}
			} else if got["outcome"] != "failed" || reservations.Load() == 0 {
				t.Fatalf("independent failure hidden: %v exceptions=%d", got, reservations.Load())
			}
			if got["status_code"] != float64(409) || got["response_complete"] != false {
				t.Fatal(got)
			}
		})
	}
}
