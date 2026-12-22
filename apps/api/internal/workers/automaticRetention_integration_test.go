package workers

import (
	"testing"
	"time"

	"focuscalendar/internal/config"
)

func TestLifecycleProductionDefaults(t *testing.T) {
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	const reset = "TRUNCATE lifecycle_jobs,lifecycle_daily,restore_policy; INSERT INTO lifecycle_jobs(job) VALUES ('undo'),('sessions'),('receipts'),('tasks')"
	exec(reset)
	defer exec(reset)
	now := time.Now().UTC().Truncate(24 * time.Hour).Add(36 * time.Hour)
	env := map[string]string{"APP_ENV": "production", "SCHEDULER_LOCK_PATH": "/run/todocal-scheduler/leader.lock"}
	start := func() *LifecycleRunner {
		c, err := config.LoadRetention(func(k string) string { return env[k] })
		if err != nil {
			t.Fatal(err)
		}
		return &LifecycleRunner{Retention: c, Pool: pool, Handlers: LifecycleHandlers(), Now: func() time.Time { return now }}
	}
	run := func(s *LifecycleRunner) {
		t.Helper()
		for range 12 {
			at := s.nextLifecycle(ctx)
			if at.IsZero() || at.After(now.Add(time.Second)) {
				return
			}
			if at.After(now) {
				now = at.UTC()
			}
			if err := s.RunLifecycle(ctx); err != nil {
				t.Fatal(err)
			}
		}
		t.Fatal("scheduler did not yield")
	}
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at,deleted_at)
 SELECT $1,gen_random_uuid(),'fixture',now()-interval '100 days',now()-interval '90 days',now()-interval '90 days' FROM generate_series(1,6)`, user)
	exec(`INSERT INTO schedule_undos(user_id,id,task_id,resulting_revision,created_at,expires_at)
 SELECT $1,gen_random_uuid(),(SELECT id FROM tasks WHERE user_id=$1 LIMIT 1),1,now()-interval '4 days',now()-interval '3 days' FROM generate_series(1,52)`, user)
	check := func(wantUndo, wantTasks int) {
		t.Helper()
		var u, n int
		if err := pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM schedule_undos),(SELECT count(*) FROM tasks)").Scan(&u, &n); err != nil || u != wantUndo || n != wantTasks {
			t.Fatal(u, n, err)
		}
	}
	s := start()
	run(s)
	check(2, 6)
	var published time.Time
	var ok bool
	if err := pool.QueryRow(ctx, `SELECT started_at,(SELECT count(*)=3 FROM lifecycle_jobs WHERE mode='apply' AND canary_limit=CASE WHEN job='tasks' THEN 5 ELSE 50 END) FROM restore_policy`).Scan(&published, &ok); err != nil || !ok {
		t.Fatal(err, ok)
	}
	now = now.Add(time.Minute)
	run(start())
	check(2, 6)
	env["RETENTION_APPLY_ENABLED"] = "false"
	run(start())
	if err := pool.QueryRow(ctx, "SELECT bool_and(mode='off') FROM lifecycle_jobs").Scan(&ok); err != nil || !ok {
		t.Fatal(err, ok)
	}
	delete(env, "RETENTION_APPLY_ENABLED")
	run(start())
	check(2, 6)
	if at := start().nextLifecycle(ctx); !at.Equal(now.Truncate(24 * time.Hour).Add(24 * time.Hour)) {
		t.Fatal("expected midnight refill", at)
	}
	now = now.Add(24 * time.Hour)
	run(start())
	check(0, 6)
	now = now.Add(31 * 24 * time.Hour)
	run(start())
	check(0, 1)
	if err := pool.QueryRow(ctx, "SELECT started_at=$1 FROM restore_policy", published).Scan(&ok); err != nil || !ok {
		t.Fatal("publication moved", err)
	}
	now = now.Add(24 * time.Hour)
	run(start())
	check(0, 0)
}
