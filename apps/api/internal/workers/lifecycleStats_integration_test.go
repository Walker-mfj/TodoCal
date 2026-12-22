package workers

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"testing"
	"time"

	"focuscalendar/internal/config"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/repository"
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
	s := &LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Retention: config.RetentionConfig{Jobs: map[string]config.RetentionPolicy{"undo": {Mode: "dry_run", BatchSize: 5}}}, Handlers: map[string]LifecycleHandler{"undo": func(_ context.Context, _ pgx.Tx, _ time.Time, _ BatchPolicy, cursor string) (BatchResult, error) {
		return BatchResult{Scanned: 2, Eligible: 1, Blocked: 1, More: cursor == "", NextCursor: "private"}, nil
	}}}
	exec("UPDATE lifecycle_jobs SET mode='dry_run' WHERE job='undo'")
	exec("UPDATE lifecycle_jobs SET enabled_at=$1 WHERE job='undo'", now.Add(-96*time.Hour))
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
	if err := pool.QueryRow(ctx, `SELECT batch_count=2 AND scanned=4 AND blocked=2 AND NOT complete AND backlog IS NULL FROM lifecycle_daily WHERE day=$1 AND job='undo'`, now).Scan(&ok); err != nil || !ok {
		t.Fatal(err, ok)
	}
	exec("UPDATE notification_maintenance SET next_run_at=$1", now)
	schedule := &NotificationSchedule{Pool: pool, Now: s.Now, Lifecycle: s}
	if err := schedule.Run(ctx, Cleanup); err != nil {
		t.Fatal(err)
	}
	exec("UPDATE lifecycle_jobs SET mode='apply',canary_limit=0,canary_used=0 WHERE job='tasks'")
	restarted := &LifecycleRunner{Pool: pool, Now: s.Now, Retention: s.Retention, Handlers: s.Handlers}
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
	// Reactivation puts the oldest sample outside the current run.
	exec("UPDATE lifecycle_jobs SET mode='off' WHERE job='undo'")
	exec("UPDATE lifecycle_jobs SET mode='dry_run' WHERE job='undo'")
	rows, err := repository.LifecycleHealthRows(ctx, pool, now)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		if row.Job == "undo" {
			if row.Backlog == nil || *row.Backlog != 4 || row.Growth != nil {
				t.Fatal("expected current backlog without growth across activations", row)
			}
			return
		}
	}
	t.Fatal("missing undo health")
}

func TestLifecyclePausedMeasurementAndRollover(t *testing.T) {
	pool, exec, _ := progressDB(t)
	exec("TRUNCATE lifecycle_daily; UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=1")
	defer exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=0; TRUNCATE lifecycle_daily")
	var buf bytes.Buffer
	old := slog.Default()
	slog.SetDefault(diagnostics.Logger(&buf, "", "staging"))
	defer slog.SetDefault(old)
	ctx := t.Context()
	midnight := time.Now().UTC().Truncate(24 * time.Hour).Add(48 * time.Hour)
	now := midnight.Add(-time.Second)
	exec("UPDATE lifecycle_jobs SET mode='apply' WHERE job='undo'")
	exec("UPDATE lifecycle_jobs SET consecutive_failures=3 WHERE job='undo'")
	pages := 0
	s := &LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Retention: config.RetentionConfig{Jobs: map[string]config.RetentionPolicy{"undo": {Mode: "apply", TTL: 24 * time.Hour, BatchSize: 3}}}, Handlers: map[string]LifecycleHandler{"undo": func(ctx context.Context, tx pgx.Tx, at time.Time, p BatchPolicy, cursor string) (BatchResult, error) {
		if p.Mode == "apply" {
			return BatchResult{Scanned: 1, Eligible: 1, Deleted: 1, More: cursor == "", NextCursor: "cleanup"}, nil
		}
		pages++
		var ro bool
		if err := tx.QueryRow(ctx, "SELECT current_setting('transaction_read_only')='on'").Scan(&ro); err != nil || !ro || cursor == "cleanup" || !p.Cutoff.Equal(now.Add(-24*time.Hour)) {
			t.Fatal(err, ro, p, cursor)
		}
		if cursor == "" {
			return BatchResult{Scanned: 3, Blocked: 3, NextCursor: "measurement", More: true}, nil
		}
		return BatchResult{Scanned: 1, Eligible: 1}, nil
	}}}
	if err := s.RunLifecycle(ctx); err != nil {
		t.Fatal(err)
	}
	now = midnight.Add(time.Minute)
	s.reportLifecycle(ctx, false, 0)
	s.reportLifecycle(ctx, false, 0)
	var ok bool
	if err := pool.QueryRow(ctx, `SELECT j.consecutive_failures=3 AND j.cursor='cleanup' AND j.canary_used=1 AND d.complete AND d.backlog=4 AND d.measured_blocked=3 AND d.deleted=0
 FROM lifecycle_jobs j JOIN lifecycle_daily d USING(job,mode) WHERE j.job='undo' AND d.day=$1`, now).Scan(&ok); err != nil || !ok || pages != 2 {
		t.Fatal(err, ok, pages, buf.String())
	}
	found := false
	dec := json.NewDecoder(&buf)
	for dec.More() {
		var v map[string]any
		if err := dec.Decode(&v); err != nil {
			t.Fatal(err)
		}
		if v["event"] == "lifecycle_daily" && v["job"] == "undo" && v["mode"] == "apply" && v["day_start_unix"] == float64(midnight.Add(-24*time.Hour).Unix()) && v["deleted_today"] == 1.0 {
			found = true
		}
	}
	if !found {
		t.Fatal("missing finalized day")
	}
	exec("UPDATE lifecycle_jobs SET canary_limit=2 WHERE job='undo'")
	if err := s.RunLifecycle(ctx); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT consecutive_failures=0 AND last_success_at IS NOT NULL FROM lifecycle_jobs WHERE job='undo'").Scan(&ok); err != nil || !ok {
		t.Fatal(err, ok)
	}
}

func TestLifecycleAudit(t *testing.T) {
	pool, exec, _ := progressDB(t)
	exec("TRUNCATE lifecycle_daily; UPDATE lifecycle_jobs SET mode='off', canary_limit=10, canary_used=0")
	defer exec("TRUNCATE lifecycle_daily; UPDATE lifecycle_jobs SET mode='off', canary_limit=0, canary_used=0")
	now := time.Now().UTC().Truncate(24 * time.Hour).Add(36 * time.Hour)
	cutoff := now.Add(-720 * time.Hour)
	ctx := t.Context()
	s := &LifecycleRunner{Pool: pool, Now: func() time.Time { return now },
		Retention: config.RetentionConfig{ApplyEnabled: true, RestoreEnabled: true, Jobs: map[string]config.RetentionPolicy{"tasks": {Mode: "apply", BatchSize: 5, TTL: 720 * time.Hour}}},
		Handlers: map[string]LifecycleHandler{"tasks": func(_ context.Context, _ pgx.Tx, _ time.Time, _ BatchPolicy, cursor string) (BatchResult, error) {
			return BatchResult{Scanned: 2, Eligible: 1, Deleted: 1, Blocked: 1, More: cursor == "", NextCursor: "private",
				ByTable: map[string]int64{"task_events": 3}, Reasons: map[string]int64{"focus": 1}}, nil
		}},
	}
	for range 2 {
		if err := s.RunLifecycle(ctx); err != nil {
			t.Fatal(err)
		}
		now = now.Add(time.Second)
	}
	check := func() {
		t.Helper()
		var ok bool
		if err := pool.QueryRow(ctx, `SELECT deleted=2 AND blocked=2 AND last_cutoff=$1
 AND blocked_reasons='{"focus":2}' AND side_counts='{"task_events":6}' FROM lifecycle_daily WHERE job='tasks'`, cutoff).Scan(&ok); err != nil || !ok {
			t.Fatal(err, ok)
		}
	}
	check()
	now = now.Add(25 * time.Hour)
	s.Handlers["tasks"] = func(context.Context, pgx.Tx, time.Time, BatchPolicy, string) (BatchResult, error) {
		return BatchResult{Scanned: 1, Blocked: 1, Reasons: map[string]int64{"private": 1}}, nil
	}
	if err := s.RunLifecycle(ctx); err != nil {
		t.Fatal(err)
	}
	check()
	var ok bool
	if err := pool.QueryRow(ctx, `SELECT consecutive_failures=1 AND canary_used=2 AND (SELECT count(*) FROM lifecycle_daily)=1 FROM lifecycle_jobs WHERE job='tasks'`).Scan(&ok); err != nil || !ok {
		t.Fatal(err, ok)
	}
}
