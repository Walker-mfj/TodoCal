package workers

import (
	"context"
	"errors"
	"testing"
	"time"

	"focuscalendar/internal/config"
	"github.com/jackc/pgx/v5"
)

func TestLifecycleDurablePages(t *testing.T) {
	pool, exec, _ := progressDB(t)
	ctx := t.Context()
	exec("TRUNCATE lifecycle_jobs,lifecycle_daily; INSERT INTO lifecycle_jobs(job) VALUES ('undo'),('sessions'),('receipts'),('tasks')")
	exec("DROP TABLE IF EXISTS lifecycle_fixture; CREATE TABLE lifecycle_fixture(id integer PRIMARY KEY); INSERT INTO lifecycle_fixture SELECT generate_series(1,501)")
	defer exec("DROP TABLE lifecycle_fixture")
	defer exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=0")
	now := time.Now().UTC().Truncate(time.Second).Add(time.Hour)
	cutoff := now.Add(-24 * time.Hour)
	handler := func(ctx context.Context, tx pgx.Tx, at time.Time, p BatchPolicy, cursor string) (r BatchResult, err error) {
		if !p.Cutoff.Equal(cutoff) || at.Location() != time.UTC {
			t.Fatalf("wrong clock %v %v", p, at)
		}
		err = tx.QueryRow(ctx, `SELECT count(*),count(*) FILTER(WHERE id<=500), max(id)::text FROM
 (SELECT id FROM lifecycle_fixture WHERE id>coalesce(nullif($1,'')::int,0) ORDER BY id LIMIT $2) page`, cursor, p.BatchSize).Scan(&r.Scanned, &r.Blocked, &r.NextCursor)
		now = now.Add(2 * time.Second) // A page can take longer than the inter-page delay.
		r.More = r.Scanned == 500
		r.Eligible = r.Scanned - r.Blocked
		return
	}
	newRunner := func() *LifecycleRunner {
		return &LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Retention: config.RetentionConfig{Jobs: map[string]config.RetentionPolicy{"undo": {Mode: "dry_run", TTL: 24 * time.Hour, BatchSize: 500}}}, Handlers: map[string]LifecycleHandler{"undo": handler}}
	}
	run := func(s *LifecycleRunner) {
		t.Helper()
		schedule := &NotificationSchedule{Pool: pool, Now: s.Now, Lifecycle: s}
		if err := schedule.Run(ctx, Lifecycle); err != nil {
			t.Fatal(err)
		}
	}
	check := func(sql string) {
		t.Helper()
		var ok bool
		if err := pool.QueryRow(ctx, "SELECT "+sql+" FROM lifecycle_jobs WHERE job='undo'").Scan(&ok); err != nil || !ok {
			t.Fatal(sql, err)
		}
	}
	run(newRunner())
	check("cursor='500' AND blocked=500 AND last_success_at IS NULL")
	schedule := &NotificationSchedule{Pool: pool, Now: func() time.Time { return now }, Lifecycle: newRunner()}
	deadlines, err := schedule.Next(ctx)
	if err != nil || !deadlines[Lifecycle].Equal(now.Add(time.Second)) {
		t.Error("resume deadline", deadlines[Lifecycle], err)
	}
	now = now.Add(time.Second)
	run(newRunner())
	check("cursor='' AND scanned=501 AND eligible=1 AND blocked=500 AND last_success_at IS NOT NULL AND (SELECT count(*) FROM lifecycle_fixture)=501")
	if due := newRunner().nextLifecycle(ctx); !due.Equal(now.Add(24 * time.Hour)) {
		t.Error("completed deadline", due)
	}
	s := newRunner()
	s.Retention.ApplyEnabled = true
	s.Retention.UndoPublished = true
	s.Retention.Jobs["undo"] = config.RetentionPolicy{Mode: "apply", BatchSize: 500, TTL: 24 * time.Hour}
	exec("UPDATE lifecycle_jobs SET canary_limit=1 WHERE job='undo'")
	s.Handlers["undo"] = func(ctx context.Context, tx pgx.Tx, _ time.Time, p BatchPolicy, _ string) (BatchResult, error) {
		if p.BatchSize != 1 {
			t.Fatal(p)
		}
		standby := newRunner()
		standby.Retention = s.Retention
		standby.Handlers = map[string]LifecycleHandler{"undo": func(context.Context, pgx.Tx, time.Time, BatchPolicy, string) (BatchResult, error) {
			t.Fatal("claimed the active job twice")
			return BatchResult{}, nil
		}}
		run(standby)
		before := pool.Stat().AcquireCount()
		for range 20 {
			if due := standby.nextLifecycle(ctx); !due.Equal(now.Add(time.Second)) {
				t.Error("standby probed a locked job too soon", due)
				break
			}
		}
		if pool.Stat().AcquireCount() != before {
			t.Error("unexpected database probe during contention delay")
		}
		now = now.Add(time.Second)
		if due := standby.nextLifecycle(ctx); due.IsZero() || due.After(now) {
			t.Fatal("standby did not resume", due)
		}
		_, err := tx.Exec(ctx, "DELETE FROM lifecycle_fixture WHERE id=501")
		return BatchResult{Scanned: 1, Eligible: 1, Deleted: 1, More: true, NextCursor: "501"}, err
	}
	run(s)
	check("canary_used=1 AND deleted=1 AND last_success_at IS NULL AND (SELECT count(*) FROM lifecycle_fixture)=500")
	if due := s.nextLifecycle(ctx); !due.IsZero() {
		t.Fatal("canary exhausted", due)
	}
	now = now.Add(48 * time.Hour)
	run(s)
	check("canary_used=1 AND batch_count=1")
}

func TestLifecycleRollbackAndFairness(t *testing.T) {
	pool, exec, _ := progressDB(t)
	exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=1")
	defer exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=0")
	now := time.Now().UTC().Add(time.Hour)
	ctx := t.Context()
	cfg, err := config.LoadRetention(func(k string) string {
		return map[string]string{"RETENTION_UNDO_MODE": "apply", "RETENTION_UNDO_PUBLISHED": "true", "RETENTION_APPLY_ENABLED": "true", "RETENTION_SESSIONS_MODE": "dry_run"}[k]
	})
	if err != nil {
		t.Fatal(err)
	}
	cancelCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	failed := func(ctx context.Context, tx pgx.Tx, _ time.Time, _ BatchPolicy, _ string) (BatchResult, error) {
		if _, err := tx.Exec(ctx, "UPDATE lifecycle_jobs SET canary_used=1 WHERE job='undo'"); err != nil {
			t.Fatal(err)
		}
		cancel()
		return BatchResult{}, errors.New("injected")
	}
	s := &LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Retention: cfg, Handlers: map[string]LifecycleHandler{"undo": failed}}
	_ = s.RunLifecycle(cancelCtx)
	check := func(n int) {
		t.Helper()
		var count int
		var used int
		if err := pool.QueryRow(ctx, "SELECT consecutive_failures,canary_used FROM lifecycle_jobs WHERE job='undo'").Scan(&count, &used); err != nil || count != n || used != 0 {
			t.Fatal(count, used, err)
		}
	}
	check(0)
	for i := 1; i <= 3; i++ {
		now = now.Add(16 * time.Minute)
		_ = s.RunLifecycle(ctx)
		check(i)
		_ = s.RunLifecycle(ctx)
		check(i)
	}
	ran := false
	s.Handlers["sessions"] = func(context.Context, pgx.Tx, time.Time, BatchPolicy, string) (BatchResult, error) {
		ran = true
		return BatchResult{}, nil
	}
	if err := s.RunLifecycle(ctx); err != nil || !ran {
		t.Fatal(ran, err)
	}
}

func TestLifecycleResumeLongerTTL(t *testing.T) {
	for _, job := range []string{"sessions", "undo"} {
		t.Run(job, func(t *testing.T) {
			pool, exec, user := progressDB(t)
			now := time.Now().UTC().Truncate(time.Second).Add(time.Hour)
			ttl := 720 * time.Hour
			countSQL := "SELECT count(*) FROM auth_sessions"
			if job == "undo" {
				ttl = 24 * time.Hour
				countSQL = "SELECT count(*) FROM schedule_undos"
				exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at) VALUES($1,gen_random_uuid(),'old',$2,$2)`, user, now.Add(-72*time.Hour))
				exec(`INSERT INTO schedule_undos(user_id,id,task_id,resulting_revision,created_at,expires_at)
 SELECT user_id,gen_random_uuid(),id,1,created_at,$1::timestamptz-n*interval '1 hour' FROM tasks CROSS JOIN generate_series(1,2) n`, now.Add(-ttl))
			} else {
				exec(`INSERT INTO auth_sessions(id,user_id,token_hash,csrf_hash,expires_at)
 SELECT gen_random_uuid(),$1,gen_random_uuid()::text,'csrf',$2::timestamptz-n*interval '1 hour' FROM generate_series(1,2) n`, user, now.Add(-ttl))
			}
			exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=2 WHERE job=$1", job)
			defer exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=0 WHERE job=$1", job)
			for _, duration := range []time.Duration{ttl, ttl + 24*time.Hour} {
				s := LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Retention: config.RetentionConfig{ApplyEnabled: true, UndoPublished: true, Jobs: map[string]config.RetentionPolicy{job: {Mode: "apply", TTL: duration, BatchSize: 1}}}, Handlers: LifecycleHandlers()}
				if err := s.RunLifecycle(t.Context()); err != nil {
					t.Fatal(err)
				}
				var count int
				if err := pool.QueryRow(t.Context(), countSQL).Scan(&count); err != nil || count != 1 {
					t.Fatal(duration, count, err)
				}
				now = now.Add(time.Second)
			}
			var complete bool
			if err := pool.QueryRow(t.Context(), "SELECT canary_used=1 AND deleted=1 AND batch_count=2 AND last_success_at IS NOT NULL FROM lifecycle_jobs WHERE job=$1", job).Scan(&complete); err != nil || !complete {
				t.Fatal("resume did not complete", err)
			}
		})
	}
}
