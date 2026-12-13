package workers

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"testing"
	"time"

	"focuscalendar/internal/diagnostics"
	"github.com/jackc/pgx/v5"
)

func TestLifecycleTelemetry(t *testing.T) {
	pool, exec, _ := progressDB(t)
	exec("TRUNCATE lifecycle_daily; UPDATE lifecycle_jobs SET mode='off'")
	defer exec("UPDATE lifecycle_jobs SET mode='off'; TRUNCATE lifecycle_daily")
	var buf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(diagnostics.Logger(&buf, "", "staging"))
	defer slog.SetDefault(old)
	now := time.Now().UTC().Truncate(24 * time.Hour).Add(48 * time.Hour)
	ctx := t.Context()
	s := &NotificationSchedule{Pool: pool, Now: func() time.Time { return now }, Retention: RetentionConfig{Jobs: map[string]RetentionPolicy{"undo": {Mode: "dry_run", BatchSize: 5}}}, Handlers: map[string]LifecycleHandler{"undo": func(_ context.Context, _ pgx.Tx, _ time.Time, _ BatchPolicy, cursor string) (BatchResult, error) {
		return BatchResult{Scanned: 2, Eligible: 1, Blocked: 1, More: cursor == "", NextCursor: "private"}, nil
	}}}
	exec(`INSERT INTO lifecycle_daily(day,job,mode,backlog,measured_at,complete)
 SELECT ($1::date-i),'undo','dry_run',4-i,$1::date-i,true FROM generate_series(1,3)i`, now)
	if err := s.RunLifecycle(ctx); err != nil || buf.Len() != 0 {
		t.Fatal(err, buf.String())
	}
	now = now.Add(time.Second)
	if err := s.RunLifecycle(ctx); err != nil {
		t.Fatal(err)
	}
	var ok bool
	if err := pool.QueryRow(ctx, `SELECT batch_count=2 AND scanned=4 AND blocked=2 AND complete AND backlog=4 FROM lifecycle_daily WHERE day=$1 AND job='undo'`, now).Scan(&ok); err != nil || !ok {
		t.Fatal(err, ok)
	}
	exec("UPDATE notification_maintenance SET next_run_at=$1", now)
	if err := s.cleanup(ctx); err != nil {
		t.Fatal(err)
	}
	exec("UPDATE lifecycle_jobs SET mode='apply',canary_limit=0,canary_used=0 WHERE job='tasks'")
	restarted := &NotificationSchedule{Pool: pool, Now: s.Now}
	restarted.reportLifecycle(ctx, true, 1<<30)
	if bytes.Contains(buf.Bytes(), []byte("private")) {
		t.Fatal("cursor leaked")
	}
	t.Log(buf.String())
	found := map[string]bool{}
	dec := json.NewDecoder(&buf)
	for dec.More() {
		var m map[string]any
		if err := dec.Decode(&m); err != nil {
			t.Fatal(err)
		}
		switch m["event"] {
		case "lifecycle_run":
			if m["job"] == "undo" && m["batch_count"] == 2.0 && m["scanned"] == 4.0 {
				found["run"] = true
			}
		case "lifecycle_health":
			if m["job"] == "undo" && m["growth_days"] == 3.0 && m["blocked"] == 2.0 && m["eligible"] == 2.0 && m["deleted_today"] == 0.0 {
				found["health"] = true
			}
			if m["job"] == "outbox" && m["last_success_unix"] == float64(now.Unix()) {
				found["outbox"] = true
			}
			if m["job"] == "tasks" && m["paused"] == 1.0 && m["success_age_seconds"] == nil {
				found["paused"] = true
			}
			if m["job"] == "receipts" && m["mode"] == "off" && m["backlog"] == nil && m["last_success_unix"] == nil {
				found["off"] = true
			}
		case "lifecycle_postgres":
			if m["table_name"] == "tasks" && m["table_bytes"] != nil && m["database_bytes"] == nil {
				found["table"] = true
			}
			if m["database_bytes"] != nil && m["database_budget_ratio"].(float64)*(1<<30) == m["database_bytes"] && m["table_name"] == nil {
				found["db"] = true
			}
		}
	}
	if len(found) != 7 {
		t.Fatal(found)
	}

	// Deferred constraint violation forces rollback after both SQL writes.

	exec("DROP TABLE IF EXISTS commit_fixture; CREATE TABLE commit_fixture(id int UNIQUE DEFERRABLE INITIALLY DEFERRED)")
	defer exec("DROP TABLE commit_fixture")
	now = now.Add(24 * time.Hour)
	s.Handlers["undo"] = func(ctx context.Context, tx pgx.Tx, _ time.Time, _ BatchPolicy, _ string) (BatchResult, error) {
		_, err := tx.Exec(ctx, "INSERT INTO commit_fixture VALUES(1),(1)")
		return BatchResult{Scanned: 1, Eligible: 1}, err
	}
	buf.Reset()
	if err := s.RunLifecycle(ctx); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT NOT EXISTS (SELECT FROM lifecycle_daily WHERE day=$1 AND job='undo')", now).Scan(&ok); err != nil || !ok {
		t.Fatal(err, ok)
	}
	if bytes.Contains(buf.Bytes(), []byte("completed")) || !bytes.Contains(buf.Bytes(), []byte("failed")) {
		t.Fatal(buf.String())
	}
}
