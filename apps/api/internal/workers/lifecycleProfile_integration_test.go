package workers

import (
	"os"
	"slices"
	"sync"
	"testing"
	"time"

	"focuscalendar/internal/services"
	"github.com/jackc/pgx/v5"
)

// Opt-in only. See deploy/lifecycle/performance.md for the two migration versions.
func TestLifecycleProfile(t *testing.T) {
	if os.Getenv("LIFECYCLE_PROFILE") != "1" {
		t.Skip("local profiling only")
	}
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	exec("TRUNCATE restore_policy")
	defer exec("TRUNCATE restore_policy")
	exec("INSERT INTO restore_policy(started_at) VALUES(now()-interval '90 days')")
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at,deleted_at)
 SELECT $1,md5(i::text)::uuid,'profile',now()-interval '60 days',now(),
 CASE WHEN i<=500 THEN now()-interval '50 days' END FROM generate_series(1,50000) i`, user)
	logQuery := func(sql string, args ...any) {
		t.Helper()
		rows, e := pool.Query(ctx, sql, args...)
		if e != nil {
			t.Fatal(e)
		}
		lines, e := pgx.CollectRows(rows, pgx.RowTo[string])
		if e != nil {
			t.Fatal(e)
		}
		for _, line := range lines {
			t.Log(line)
		}
	}
	plan := func() {
		exec("ANALYZE tasks")
		logQuery(`EXPLAIN (ANALYZE,BUFFERS) SELECT deleted_at,user_id,id,revision FROM tasks
 WHERE deleted_at<=now()-interval '30 days' AND (deleted_at,user_id,id)>('0001-01-01',$1,$1)
 AND series_id IS NULL AND scheduled_date IS NULL AND scheduled_start_at IS NULL
 ORDER BY deleted_at,user_id,id LIMIT 25`, user)
	}
	logQuery("SHOW server_version")
	logQuery("SHOW autovacuum")
	plan()
	exec("UPDATE tasks SET deleted_at=now()-interval '45 days' WHERE deleted_at IS NULL AND id IN (SELECT md5(i::text)::uuid FROM generate_series(501,20000)i)")
	plan()
	exec(`INSERT INTO task_events(user_id,id,task_id,kind,occurred_at,local_date,timezone,after_state)
 SELECT user_id,gen_random_uuid(),id,'deleted',deleted_at,deleted_at::date,'UTC',jsonb_build_object('id',id,'revision',revision,'scheduledDate',null,'deletedAt',deleted_at) FROM tasks WHERE deleted_at IS NOT NULL`)
	exec(`INSERT INTO focus_sessions(user_id,id,task_id,task_title,kind,status,target_seconds,accumulated_us,started_at,ended_at,pomodoros)
 SELECT user_id,id,id,title,'focus','completed',60,60000000,now()-interval '1 minute',now(),1 FROM tasks WHERE deleted_at IS NULL`)
	exec(`INSERT INTO recurrence_series(user_id,id,template,start_date,cadence,interval_days,created_at)
 VALUES($1,$1,'{}',current_date,'daily',1,now())`, user)
	exec(`INSERT INTO recurrence_exceptions SELECT user_id,user_id,current_date+(row_number() over ())::int,id,'deleted',now() FROM tasks WHERE deleted_at IS NULL`)
	exec(`INSERT INTO daily_snapshots(user_id,date,timezone,planned,completed,finalized_at) SELECT $1,current_date-i,'UTC',30,0,now() FROM generate_series(1,1000)i`, user)
	exec(`INSERT INTO daily_plan_entries SELECT user_id,current_date-1-(row_number() over ()%1000)::int,id,'{}' FROM tasks WHERE deleted_at IS NULL`)
	exec(`INSERT INTO schedule_undos(user_id,id,task_id,resulting_revision,created_at,expires_at) SELECT user_id,id,id,1,now(),now()+interval '1 hour' FROM tasks WHERE deleted_at IS NULL`)
	exec(`INSERT INTO mutation_receipts SELECT user_id,id::text,'hash',201,repeat('a',256)::bytea,created_at FROM tasks`)
	exec("ANALYZE tasks, task_events, focus_sessions, recurrence_exceptions, daily_plan_entries, schedule_undos, mutation_receipts")
	for _, table := range []string{"focus_sessions", "daily_plan_entries", "schedule_undos", "recurrence_exceptions", "task_events"} {
		logQuery("EXPLAIN (ANALYZE,BUFFERS) SELECT 1 FROM "+table+" WHERE user_id=$1 AND task_id=md5('1')::uuid", user)
	}
	logQuery(`EXPLAIN (ANALYZE,BUFFERS) SELECT created_at,user_id::text,sha256(convert_to(idempotency_key,'UTF8')) AS digest,octet_length(response_body) FROM mutation_receipts WHERE created_at<=now()-interval '7 days' ORDER BY created_at,user_id,digest LIMIT 101`)
	stats := func() {
		logQuery(`SELECT concat_ws(' ',s.relname,n_live_tup,n_dead_tup,autovacuum_count,vacuum_count,pg_relation_size(relid),coalesce(reloptions::text,'default')) FROM pg_stat_user_tables s JOIN pg_class c ON c.oid=s.relid WHERE s.relname IN ('tasks','task_events')`)
	}
	stats()
	const viewer = "00000000-0000-0000-0000-000000000002"
	exec("INSERT INTO users(id,email,password_hash) VALUES($1,'viewer@test.local','test')", viewer)
	exec("INSERT INTO settings(user_id) VALUES($1)", viewer)
	s := NotificationSchedule{Pool: pool, Now: time.Now, Notifications: services.NotificationWorker{Pool: pool, Now: time.Now}}
	lsn := func() string {
		var v string
		if err := pool.QueryRow(ctx, "SELECT pg_current_wal_insert_lsn()::text").Scan(&v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	var pages sync.WaitGroup
	defer pages.Wait()
	for _, apply := range []bool{false, true} {
		startLSN := lsn()
		done := make(chan error, 1)
		pages.Add(1)
		go func() {
			defer pages.Done()
			if apply {
				for range 6 {
					now := time.Now()
					err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
						r, e := services.PurgeTaskPage(ctx, tx, now, BatchPolicy{Mode: "apply", TTL: 720 * time.Hour, Cutoff: now.Add(-720 * time.Hour), BatchSize: 25, TaskScope: "unscheduled"}, "")
						if e == nil && r.Deleted != 25 {
							t.Errorf("page %+v", r)
						}
						return e
					})
					if err != nil {
						done <- err
						return
					}
					t.Log("page", time.Since(now))
				}
			}
			done <- nil
		}()
		var api, next []time.Duration
		for range 100 {
			start := time.Now()
			_, err := services.View(ctx, pool, time.Now, services.Principal{User: services.User{ID: viewer}}, services.Parameters{}, services.FocusStateCommand)
			if err != nil {
				t.Fatal(err)
			}
			api = append(api, time.Since(start))
			start = time.Now()
			if _, err = s.Next(ctx); err != nil {
				t.Fatal(err)
			}
			next = append(next, time.Since(start))
		}
		if err := <-done; err != nil {
			t.Fatal(err)
		}
		slices.Sort(api)
		slices.Sort(next)
		t.Log("apply", apply, "p95 focus", api[94], "next", next[94])
		logQuery("SELECT pg_wal_lsn_diff(pg_current_wal_insert_lsn(),$1)::text", startLSN)
		time.Sleep(time.Second)
		exec("SELECT pg_stat_force_next_flush()")
		stats()
	}
	exec("VACUUM (ANALYZE) tasks")
	exec("VACUUM (ANALYZE) task_events")
	stats()
}
