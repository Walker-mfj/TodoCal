package controllers

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/repository"
	"focuscalendar/internal/services"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestStatementAndLockTimeout(t *testing.T) {
	s, p := testServer(t)
	cookie, _ := register(t, s, "budget@example.com")
	ctx := t.Context()
	blocker, err := p.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Rollback(ctx, blocker)
	var id string
	if err = blocker.QueryRow(ctx, "SELECT user_id FROM settings FOR UPDATE").Scan(&id); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	w := req(s, "GET", "/api/v1/groups", nil, cookie, "")
	if w.Code != 503 || w.Header().Get("Retry-After") != "1" || time.Since(start) > 4*time.Second {
		t.Fatalf("lock timeout %d %s", w.Code, w.Body)
	}
	database.Rollback(ctx, blocker)
	timed, stop := context.WithTimeout(ctx, 500*time.Millisecond)
	defer stop()
	err = database.WithTx(timed, p, id, func(tx pgx.Tx, _ string) error {
		_, e := tx.Exec(timed, "SELECT pg_sleep(3)")
		return e
	})
	var pg *pgconn.PgError
	if !errors.As(err, &pg) || pg.Code != "57014" {
		t.Fatalf("statement timeout %v", err)
	}
	if p.Stat().AcquiredConns() != 0 {
		t.Fatal("pool leak")
	}
	if w = req(s, "GET", "/api/v1/groups", nil, cookie, ""); w.Code != 200 {
		t.Fatal(w.Code)
	}
}

func TestExpirySkipsRefreshingAndLiveBuckets(t *testing.T) {
	_, p := testServer(t)
	now := time.Now().UTC()
	ctx := t.Context()
	if _, err := p.Exec(ctx, "INSERT INTO auth_attempts SELECT i::text,9,$1 FROM generate_series(1,503)i", now.Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}
	tx, err := p.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Rollback(ctx, tx)
	var count int
	if err = repository.IncrementAuthAttempts(ctx, tx, "1", now, &count); err != nil {
		t.Fatal(err)
	}
	for _, want := range []int64{500, 2, 0} {
		if n, err := repository.ExpireAttempts(ctx, p, now); err != nil || n != want {
			t.Fatalf("deleted %d %v", n, err)
		}
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if n, err := repository.ExpireAttempts(ctx, p, now.Add(15*time.Minute)); err != nil || n != 0 {
		t.Fatal(n, err)
	}
	if err = repository.IncrementAuthAttempts(ctx, p, "1", now.Add(15*time.Minute), &count); err != nil || count != 2 {
		t.Fatal(count, err)
	}
}

func TestCommitDeadlineAndExactRetry(t *testing.T) {
	s, p := testServer(t)
	cookie, csrf := register(t, s, "commit-timeout@example.org")
	ctx := t.Context()
	_, err := p.Exec(ctx, `CREATE OR REPLACE FUNCTION test_hold_commit() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN PERFORM pg_sleep(4); RETURN NEW; END $$;
 CREATE CONSTRAINT TRIGGER test_hold_commit AFTER INSERT ON mutation_receipts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION test_hold_commit()`)
	if err != nil {
		t.Fatal(err)
	}
	cleanup := func() {
		if _, e := p.Exec(ctx, "DROP FUNCTION IF EXISTS test_hold_commit() CASCADE"); e != nil {
			t.Error(e)
		}
	}
	defer cleanup()
	body := map[string]string{"title": "Deadline"}
	key := "commit-timeout-test-0001"
	limited, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	r := httptest.NewRequestWithContext(limited, "POST", "/api/v1/tasks", strings.NewReader(`{"title":"Deadline"}`))
	r.Header.Set("Origin", "http://localhost:3000")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-CSRF-Token", csrf)
	r.Header.Set("Idempotency-Key", key)
	r.AddCookie(cookie)
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, r)
	if w.Code != 503 {
		t.Fatal(w.Code, w.Body)
	}
	cleanup()
	check := func(want int) {
		t.Helper()
		var tasks, receipts int
		if e := p.QueryRow(ctx, "SELECT (SELECT count(*) FROM tasks),(SELECT count(*) FROM mutation_receipts)").Scan(&tasks, &receipts); e != nil || tasks != want || receipts != want {
			t.Fatal(tasks, receipts, e)
		}
	}
	check(0)
	create := func() string {
		result := command(s, "POST", "/api/v1/tasks", body, cookie, csrf, key)
		if result.Code != 201 {
			t.Fatal(result.Code, result.Body)
		}
		return result.Body.String()
	}
	original := create()
	if replay := create(); replay != original {
		t.Fatal("lost response retry changed the result")
	}
	check(1)
}

func TestCatchupRetainsCheckpointOnCancellation(t *testing.T) {
	s, p := testServer(t)
	now := time.Date(2030, 12, 1, 12, 0, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	c, csrf := register(t, s, "checkpoint@example.org")
	object(t, command(s, "POST", "/api/v1/series", map[string]any{"task": map[string]any{"title": "Daily", "scheduledDate": "2030-12-02"}, "cadence": "daily"}, c, csrf, "catchup-command-0001"), 201)
	var id string
	if err := p.QueryRow(t.Context(), "SELECT user_id FROM settings").Scan(&id); err != nil {
		t.Fatal(err)
	}
	now = now.AddDate(0, 0, 75)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	batches := 0
	clock := func() time.Time {
		batches++
		if batches == 2 {
			cancel()
		}
		return now
	}
	called := false
	commandFn := func(pgx.Tx, string, time.Time) error { called = true; return nil }
	if err := services.WithTx(ctx, p, id, clock, commandFn); !errors.Is(err, context.Canceled) || called {
		t.Fatal(err, called)
	}
	var checkpoint string
	if err := p.QueryRow(t.Context(), "SELECT caught_up_through::text FROM planning_state WHERE user_id=$1", id).Scan(&checkpoint); err != nil || checkpoint != "2031-01-01" {
		t.Fatal(checkpoint, err)
	}
	if err := services.WithTx(t.Context(), p, id, s.now, commandFn); err != nil || !called {
		t.Fatal(err, called)
	}
}
