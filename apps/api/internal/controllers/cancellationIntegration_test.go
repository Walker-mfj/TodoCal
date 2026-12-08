package controllers

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/diagnostics"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestCanceledAccountLockWaitReleasesConnection(t *testing.T) {
	s, p := testServer(t)
	register(t, s, "lock-cancel@example.com")
	ctx, stop := context.WithTimeout(context.Background(), 10*time.Second)
	defer stop()
	var user string
	if err := p.QueryRow(ctx, `SELECT id::text FROM users WHERE email='lock-cancel@example.com'`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	cfg := p.Config()
	cfg.ConnConfig.Tracer = diagnostics.PGTracer{}
	cfg.ConnConfig.RuntimeParams["application_name"] = "pr63-cancellation-test"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	blocker, err := p.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Rollback(ctx, blocker)
	if _, err = blocker.Exec(ctx, `SELECT timezone FROM settings WHERE user_id=$1 FOR UPDATE`, user); err != nil {
		t.Fatal(err)
	}
	requestCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	var logs bytes.Buffer
	handler := diagnostics.HTTP(s.observe(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		err := database.WithTx(r.Context(), pool, user, func(pgx.Tx, string) error { return nil })
		if err != nil {
			internal(w, err)
		}
	})), slog.New(slog.NewJSONHandler(&logs, nil)))
	done := make(chan any, 1)
	go func() {
		defer func() { done <- recover() }()
		handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequestWithContext(requestCtx, "GET", "/", nil))
	}()
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		var waiting bool
		if err := p.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='pr63-cancellation-test' AND wait_event_type='Lock')`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		select {
		case <-ticker.C:
		case <-ctx.Done():
			t.Fatal("request never reached lock wait")
		}
	}
	cancel()
	select {
	case aborted := <-done:
		if aborted != http.ErrAbortHandler {
			t.Fatalf("expected aborted cancellation, got %v", aborted)
		}
	case <-ctx.Done():
		t.Fatal("canceled request did not finish")
	}
	var got map[string]any
	if err = json.Unmarshal(logs.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got["outcome"] != "canceled" || got["error_category"] != "request_cancelled" || got["status_code"] != nil {
		t.Fatalf("cleanup masked cancellation: %v", got)
	}
	database.Rollback(ctx, blocker)
	if err = database.WithTx(ctx, pool, user, func(pgx.Tx, string) error { return nil }); err != nil {
		t.Fatalf("pool/lock not reusable: %v", err)
	}
}

func TestDuplicateRegistrationIsCompletedDomainResponse(t *testing.T) {
	s, p := testServer(t)
	cfg := p.Config()
	cfg.ConnConfig.Tracer = diagnostics.PGTracer{}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	s.pool = pool
	register(t, s, "existing@example.com")
	var logs bytes.Buffer
	handler := diagnostics.HTTP(s.Handler(), slog.New(slog.NewJSONHandler(&logs, nil)))
	r := httptest.NewRequestWithContext(t.Context(), "POST", "/api/v1/auth/register", bytes.NewBufferString(`{"email":"existing@example.com","password":"correct horse battery","timezone":"UTC"}`))
	r.Header.Set("Origin", "http://localhost:3000")
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	var got map[string]any
	if err = json.Unmarshal(logs.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if w.Code != 409 || got["outcome"] != "completed" || got["level"] != "INFO" || got["error_category"] != "database_constraint" {
		t.Fatalf("domain fault became server failure: %d %s %v", w.Code, w.Body.String(), got)
	}
}

func TestDuplicateRegistrationCanceledResponse(t *testing.T) {
	s, p := testServer(t)
	cfg := p.Config()
	cfg.ConnConfig.Tracer = diagnostics.PGTracer{}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	s.pool = pool
	register(t, s, "canceled-duplicate@example.com")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var logs bytes.Buffer
	handler := diagnostics.HTTP(s.Handler(), slog.New(slog.NewJSONHandler(&logs, nil)))
	r := httptest.NewRequestWithContext(ctx, "POST", "/api/v1/auth/register", bytes.NewBufferString(`{"email":"canceled-duplicate@example.com","password":"correct horse battery","timezone":"UTC"}`))
	r.Header.Set("Origin", "http://localhost:3000")
	r.Header.Set("Content-Type", "application/json")
	handler.ServeHTTP(canceledPipeWriter{httptest.NewRecorder(), cancel}, r)
	var got map[string]any
	if err = json.Unmarshal(logs.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got["outcome"] != "canceled" || got["level"] != "INFO" || got["error_category"] != "request_cancelled" || got["response_complete"] != false {
		t.Fatalf("handled registration fault blocked cancellation: %v", got)
	}
}
