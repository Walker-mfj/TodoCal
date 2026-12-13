package controllers

import (
	"focuscalendar/internal/workers"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"testing"
	"time"
)

func TestLifecycleLateReceiptRetry(t *testing.T) {
	s, pool := testServer(t)
	ctx := t.Context()
	c, csrf := register(t, s, "retry@example.com")
	key := uuid.NewString()
	create := func(title string) (int, string) {
		w := command(s, "POST", "/api/v1/tasks", map[string]string{"title": title}, c, csrf, key)
		return w.Code, w.Body.String()
	}
	status, body := create("Original")
	if status != 201 {
		t.Fatal(status)
	}
	handler := workers.LifecycleHandlers()["receipts"]
	if handler == nil {
		t.Fatal("missing receipt handler")
	}
	// Simulate losing the response after commit and retrying eight days later.
	now := s.now()
	if _, err := pool.Exec(ctx, "UPDATE mutation_receipts SET created_at=$1 WHERE idempotency_key=$2", now.Add(-192*time.Hour), key); err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	result, err := handler(ctx, tx, now, workers.BatchPolicy{Mode: "dry_run", BatchSize: 10, Cutoff: now.Add(-168 * time.Hour)}, "")
	if err != nil || result.Blocked != 1 || result.Deleted != 0 {
		t.Fatal(result, err)
	}
	if code, replay := create("Original"); code != 201 || replay != body {
		t.Fatal("lost original response", code)
	}
	if code, _ := create("Different"); code != 409 {
		t.Fatal(code)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = pool.QueryRow(ctx, "SELECT count(*) FROM tasks").Scan(&n); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		_, err := handler(ctx, tx, now, workers.BatchPolicy{Mode: "apply", BatchSize: 10, Cutoff: now.Add(-168 * time.Hour)}, "")
		return err
	}); err == nil {
		t.Fatal("accepted receipt deletion")
	}
}
