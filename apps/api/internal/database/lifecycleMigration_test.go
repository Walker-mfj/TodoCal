package database

import (
	"context"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestLifecycleMigration(t *testing.T) {
	url := os.Getenv("NOTIFICATIONS_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires integration database")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if !strings.HasSuffix(pool.Config().ConnConfig.Database, "_test") {
		t.Fatal("test database required")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	exec := func(sql string) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	check := func(sql string) {
		t.Helper()
		var ok bool
		if err := tx.QueryRow(ctx, sql).Scan(&ok); err != nil || !ok {
			t.Fatal(sql, err)
		}
	}
	migrate := func(name string) {
		t.Helper()
		raw, err := migrationFiles.ReadFile("migrations/" + name)
		if err != nil {
			t.Fatal(err)
		}
		exec(string(raw))
	}
	exec("CREATE SCHEMA lifecycle_test; SET LOCAL search_path TO lifecycle_test")
	files, err := migrationFiles.ReadDir("migrations")
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range files {
		if f.Name() < "000027" && strings.HasSuffix(f.Name(), ".up.sql") {
			migrate(f.Name())
		}
	}
	exec(`INSERT INTO users(id,email,password_hash) VALUES('00000000-0000-0000-0000-000000000001','old@example.com','unused');
 UPDATE notification_maintenance SET next_run_at='2026-01-01Z' WHERE name='cleanup'`)
	const up = "000027_data_lifecycle.up.sql"
	const unchanged = `SELECT EXISTS(SELECT FROM users WHERE email='old@example.com') AND EXISTS(SELECT FROM notification_maintenance WHERE name='cleanup' AND next_run_at='2026-01-01Z')`
	migrate(up)
	check(unchanged)
	check(`SELECT count(*)=4 AND bool_and(mode='off' AND canary_limit=0 AND canary_used=0) FROM lifecycle_jobs`)
	exec(`UPDATE lifecycle_jobs SET mode='apply',canary_limit=5,canary_used=4,scanned=3,cursor='partial' WHERE job='tasks';
 UPDATE lifecycle_jobs SET mode='dry_run' WHERE job='tasks'`)
	check(`SELECT canary_limit=5 AND canary_used=4 AND scanned=0 AND cursor='' FROM lifecycle_jobs WHERE job='tasks'`)
	exec(`INSERT INTO lifecycle_daily(day,job,mode) VALUES ('2026-01-01','tasks','apply'),('2026-01-02','tasks','apply'),('2026-02-05','tasks','apply'),('2026-02-05','tasks','dry_run')`)
	check(`SELECT count(*)=3 AND min(day)='2026-01-02' FROM lifecycle_daily`)
	migrate("000027_data_lifecycle.down.sql")
	check(unchanged)
	check(`SELECT to_regclass('lifecycle_daily') IS NULL AND to_regclass('lifecycle_jobs') IS NULL`)
	migrate(up)
	check(unchanged)
	check(`SELECT count(*)=4 FROM lifecycle_jobs`)
}
