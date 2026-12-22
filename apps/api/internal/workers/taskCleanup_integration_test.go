package workers

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"focuscalendar/internal/config"
	"focuscalendar/internal/database"
	"focuscalendar/internal/services"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func TestLifecycleTaskPurge(t *testing.T) {
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	now := time.Date(2030, 6, 1, 0, 0, 0, 0, time.UTC)
	old := now.Add(-720 * time.Hour)
	id := uuid.NewString()
	exec("TRUNCATE restore_policy")
	defer exec("TRUNCATE restore_policy")
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at,deleted_at) VALUES ($1,$2,'keep', $3,$3,$3)`, user, id, old)
	exec(`INSERT INTO focus_sessions(user_id,id,task_id,task_title,kind,status,target_seconds,accumulated_us,started_at,ended_at,pomodoros)
 VALUES ($1,$2,$2,'keep','focus','completed',60,60000000,$3::timestamptz-interval '1 minute',$3,1)`, user, id, old)
	exec(`INSERT INTO focus_intervals SELECT user_id,id,1,started_at,ended_at FROM focus_sessions`)
	other := uuid.NewString()
	exec("INSERT INTO users(id,email,password_hash) VALUES($1,'second@scheduler.test','test')", other)
	exec("INSERT INTO settings(user_id) VALUES($1)", other)
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at) VALUES ($1,$2,'other',$3,$3)`, other, id, old)
	handler := LifecycleHandlers()["tasks"]
	if handler == nil {
		t.Fatal("task handler missing")
	}
	p := BatchPolicy{Mode: "apply", TTL: 720 * time.Hour, Cutoff: old, BatchSize: 25, TaskScope: "unscheduled"}
	run := func() (r BatchResult, err error) {
		opts := pgx.TxOptions{}
		if p.Mode == "dry_run" {
			opts.AccessMode = pgx.ReadOnly
		}
		err = pgx.BeginTxFunc(ctx, pool, opts, func(tx pgx.Tx) error {
			r, err = handler(ctx, tx, now, p, "")
			return err
		})
		return
	}
	if r, e := run(); e == nil || r.Deleted != 0 {
		t.Fatalf("unpublished %+v %v", r, e)
	}
	exec("INSERT INTO restore_policy(started_at) VALUES($1)", old)
	p.Mode = "dry_run"
	if r, e := run(); e != nil || r.Eligible != 1 || r.Deleted != 0 {
		t.Fatalf("dry %+v %v", r, e)
	}
	p.Mode = "apply"
	// A resumed scan must also respect an increased configured retention.
	p.TTL = 800 * time.Hour
	if r, e := run(); e != nil || r.Scanned != 0 {
		t.Fatalf("lengthened TTL %+v %v", r, e)
	}
	p.TTL = 720 * time.Hour
	exec(`INSERT INTO task_events(user_id,id,task_id,kind,occurred_at,local_date,timezone) SELECT $1,gen_random_uuid(),$2,'created',$3::timestamptz,$3::timestamptz::date,'UTC' FROM generate_series(1,501)`, user, id, old)
	if r, e := run(); e != nil || r.Reasons["oversized"] != 1 || r.Deleted != 0 {
		t.Fatalf("oversized %+v %v", r, e)
	}
	exec("DELETE FROM task_events")
	exec(`INSERT INTO task_events(user_id,id,task_id,kind,occurred_at,local_date,timezone,after_state)
 SELECT user_id,gen_random_uuid(),id,'deleted',deleted_at,deleted_at::date,'UTC',jsonb_build_object('id',id,'revision',revision,'scheduledDate',null,'deletedAt',deleted_at) FROM tasks WHERE deleted_at IS NOT NULL`)
	for _, step := range []string{"UPDATE ON focus_sessions", "DELETE ON task_events", "DELETE ON tasks"} {
		err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
			if _, e := tx.Exec(ctx, `CREATE FUNCTION pg_temp.fail_purge() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'injected'; END$$; CREATE TRIGGER fail AFTER `+step+` FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_purge()`); e != nil {
				t.Fatal(e)
			}
			_, e := handler(ctx, tx, now, p, "")
			return e
		})
		if err == nil || !strings.Contains(err.Error(), "injected") {
			t.Fatal("expected rollback", step, err)
		}
	}
	observe := func() []any {
		tx, e := pool.Begin(ctx)
		if e != nil {
			t.Fatal(e)
		}
		defer func() { _ = tx.Rollback(ctx) }()
		var results []any
		for _, zone := range []string{"UTC", "Asia/Tokyo"} {
			date := "2030-05-01"
			day, e := services.AnalyticsDayReport(ctx, tx, user, zone, date, now)
			if e != nil {
				t.Fatal(e)
			}
			results = append(results, day)
			for _, period := range []string{"week", "month"} {
				report, e := services.Period(ctx, tx, user, zone, period, date, now)
				if e != nil {
					t.Fatal(e)
				}
				results = append(results, report)
			}
		}
		return results
	}
	before := observe()
	if r, e := run(); e != nil || r.Deleted != 1 || r.ByTable["focus_sessions"] != 1 || r.ByTable["task_events"] != 1 {
		t.Fatalf("apply %+v %v", r, e)
	}
	if r, e := run(); e != nil || r.Scanned != 0 {
		t.Fatalf("replay %+v %v", r, e)
	}
	if !reflect.DeepEqual(before, observe()) {
		t.Fatal("analytics changed")
	}
	var ok bool
	if e := pool.QueryRow(ctx, `SELECT task_id IS NULL AND task_title='keep' AND accumulated_us=60000000 AND pomodoros=1 AND (SELECT count(*) FROM focus_intervals)=1 AND (SELECT user_id FROM tasks)=$1 FROM focus_sessions`, other).Scan(&ok); e != nil || !ok {
		t.Fatal(ok, e)
	}
}

func TestLifecycleTaskStopAndSettlement(t *testing.T) {
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	now := time.Date(2030, 6, 1, 0, 0, 0, 0, time.UTC)
	at := now.Add(-90 * 24 * time.Hour)
	exec("TRUNCATE restore_policy")
	defer exec("TRUNCATE restore_policy")
	exec("INSERT INTO restore_policy(started_at) VALUES($1)", at)
	exec(progressSeriesSQL, user, uuid.NewString(), now)
	exec(`UPDATE recurrence_series SET stop_undo='{}',stop_undo_expires_at=$1,stopped_after=$1::timestamptz::date`, now)
	h := LifecycleHandlers()["tasks"]
	if h == nil {
		t.Fatal("missing handler")
	}
	p := BatchPolicy{Mode: "apply", TTL: 720 * time.Hour, Cutoff: now.Add(-720 * time.Hour), BatchSize: 25, TaskScope: "recurring"}
	var series string
	err := database.WithTx(ctx, pool, user, func(tx pgx.Tx, _ string) error {
		date := "2030-03-15"
		end := "2030-03-16"
		sr, e := services.CreateSeries(ctx, tx, user, "UTC", at, services.SeriesInput{Task: services.TaskInput{Title: "before", Priority: "medium", ScheduledDate: &date}, Cadence: "daily", EndDate: &end})
		if e != nil {
			return e
		}
		if e = services.Materialize(ctx, tx, user, "UTC", date, "2030-03-17", at); e != nil {
			return e
		}
		var id string
		if e = tx.QueryRow(ctx, "SELECT id FROM tasks WHERE series_id=$1 AND original_occurrence_date=$2", sr.ID, date).Scan(&id); e != nil {
			return e
		}
		task, e := services.GetTask(ctx, tx, user, id)
		if e != nil {
			return e
		}
		in := task.TaskInput
		in.Title = "split"
		split, e := services.UpdateFollowing(ctx, tx, user, "UTC", at, task, in, sr.Revision, map[string]json.RawMessage{"title": nil})
		if e != nil {
			return e
		}
		series = *split.SeriesID
		if series == sr.ID {
			t.Fatal("expected split")
		}
		_, e = services.Stop(ctx, tx, user, "UTC", series, at.Add(time.Hour), 1)
		return e
	})
	if err != nil {
		t.Fatal(err)
	}
	// Never count series metadata as task roots or retire it during grace.
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, e := tx.Exec(ctx, "UPDATE restore_policy SET started_at=$1", now); e != nil {
			return e
		}
		page, e := h(ctx, tx, now, p, "")
		if e != nil || page.Scanned != 0 || page.ByTable["recurrence_series"] != 0 {
			t.Fatalf("grace %+v %v", page, e)
		}
		_, e = tx.Exec(ctx, "UPDATE restore_policy SET started_at=$1", at)
		return e
	})
	if err != nil {
		t.Fatal(err)
	}
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, e := tx.Exec(ctx, `UPDATE recurrence_series SET stop_undo='{"bad":1}' WHERE id=$1`, series); e != nil {
			return e
		}
		dry := p
		dry.Mode = "dry_run"
		page, e := h(ctx, tx, now, dry, "")
		if e != nil || page.Scanned != 2 || page.Reasons["invalid_stop_undo"] != 2 || page.Deleted != 0 {
			t.Fatalf("malformed dry %+v %v", page, e)
		}
		return pgx.ErrNoRows
	})
	if !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal(err)
	}
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		narrowed := p
		narrowed.BatchSize = 1
		first, e := h(ctx, tx, now, narrowed, "")
		if e != nil || !first.More || first.ByTable["recurrence_series"] != 1 {
			t.Fatal(first, e)
		}
		narrowed.TaskScope = "settled"
		next, e := h(ctx, tx, now, narrowed, first.NextCursor)
		if e != nil || next.More || next.Scanned != 0 || next.ByTable["recurrence_series"] != 0 {
			t.Fatal(next, e)
		}
		return pgx.ErrNoRows
	})
	if !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal(err)
	}
	var retired, blocked, deleted int64
	for iteration := range 2 {
		if iteration == 1 {
			err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
				if _, e := tx.Exec(ctx, `CREATE FUNCTION pg_temp.fail_exception() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'injected'; END$$; CREATE TRIGGER fail AFTER UPDATE ON recurrence_exceptions FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_exception()`); e != nil {
					return e
				}
				first, e := h(ctx, tx, now, p, "")
				if e != nil {
					return e
				}
				_, e = h(ctx, tx, now, p, first.NextCursor)
				return e
			})
			if err == nil || !strings.Contains(err.Error(), "injected") {
				t.Fatal("expected exception rollback", err)
			}
		}
		cursor := ""
		for {
			var r BatchResult
			if e := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
				var err error
				r, err = h(ctx, tx, now, p, cursor)
				return err
			}); e != nil {
				t.Fatal(e)
			}
			retired += r.ByTable["recurrence_series"]
			blocked += r.Reasons["unsettled"]
			deleted += r.Deleted
			if !r.More {
				break
			}
			if cursor == r.NextCursor {
				t.Fatal("stuck")
			}
			cursor = r.NextCursor
		}
	}
	if retired != 2 || blocked != 1 || deleted != 2 {
		t.Fatal(retired, blocked, deleted)
	}
	err = database.WithTx(ctx, pool, user, func(tx pgx.Tx, zone string) error {
		if _, e := services.RestoreStop(ctx, tx, user, zone, series, now, 2); e == nil {
			t.Fatal("restored purged group")
		}
		if e := services.Materialize(ctx, tx, user, zone, "2030-03-15", "2030-03-17", now); e != nil {
			return e
		}
		var ok bool
		if e := tx.QueryRow(ctx, `SELECT count(*)=2 AND bool_and(task_id IS NULL AND reason='deleted') AND NOT EXISTS(SELECT 1 FROM tasks WHERE user_id=$1 AND series_id=$2) FROM recurrence_exceptions WHERE user_id=$1 AND series_id=$2`, user, series).Scan(&ok); e != nil || !ok {
			t.Fatal("lost occurrence exceptions", e)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

}

func TestLifecycleTaskBoundaries(t *testing.T) {
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	now := time.Date(2030, 6, 1, 0, 0, 0, 0, time.UTC)
	old := now.Add(-720 * time.Hour)
	exec("TRUNCATE restore_policy")
	defer exec("TRUNCATE restore_policy")
	exec("INSERT INTO restore_policy(started_at) VALUES($1)", old)
	id := uuid.NewString()
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at,deleted_at) VALUES ($1,$2,'restore',$3,$3,$3)`, user, id, old)
	p := BatchPolicy{Mode: "apply", TTL: 720 * time.Hour, Cutoff: old, BatchSize: 500, TaskScope: "unscheduled"}
	run := func(cursor string) (r BatchResult) {
		t.Helper()
		if e := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
			var err error
			r, err = services.PurgeTaskPage(ctx, tx, now, p, cursor)
			return err
		}); e != nil {
			t.Fatal(e)
		}
		return
	}
	err := database.WithTx(ctx, pool, user, func(tx pgx.Tx, zone string) error {
		if _, e := services.RestoreTask(ctx, tx, user, zone, id, now.Add(-time.Second), 1); e != nil {
			return e
		}
		if r := run(""); r.Reasons["busy"] != 1 || r.Deleted != 0 {
			t.Fatal(r)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if r := run(""); r.Scanned != 0 {
		t.Fatal(r)
	}
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at,deleted_at)
 SELECT $1,gen_random_uuid(),'old',$2,$2,$2 FROM generate_series(1,27)`, user, old)
	exec(`INSERT INTO focus_sessions(user_id,id,task_id,kind,status,target_seconds,started_at,ended_at)
 SELECT user_id,gen_random_uuid(),id,'focus','ended',60,created_at,created_at FROM
 (SELECT * FROM tasks WHERE deleted_at IS NOT NULL ORDER BY id LIMIT 2) t CROSS JOIN generate_series(1,251)`)
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		r, e := services.PurgeTaskPage(ctx, tx, now, p, "")
		if e != nil {
			return e
		}
		if r.Scanned != 1 || r.Deleted != 1 || r.ByTable["focus_sessions"] != 251 || !r.More {
			t.Fatal(r)
		}
		if other := run(""); other.Deleted != 0 || other.Blocked != 25 {
			t.Fatal(other)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	r := run("")
	if r.Deleted != 25 || !r.More || r.ByTable["focus_sessions"] != 251 {
		t.Fatal(r)
	}
	if r = run(r.NextCursor); r.Deleted != 1 || r.More {
		t.Fatal(r)
	}
}

func TestLifecycleTaskStopCanary(t *testing.T) {
	pool, exec, user := progressDB(t)
	now := time.Now().UTC().Truncate(time.Second).Add(time.Hour)
	old := now.Add(-720 * time.Hour)
	exec("TRUNCATE restore_policy")
	defer exec("TRUNCATE restore_policy")
	exec("INSERT INTO restore_policy(started_at) VALUES($1)", old)
	for range 5 {
		exec(progressSeriesSQL, user, uuid.NewString(), old)
	}
	exec("UPDATE recurrence_series SET stop_undo='{}',stop_undo_expires_at=$1", now)
	exec("INSERT INTO tasks(user_id,id,title,created_at,updated_at,deleted_at) VALUES($1,gen_random_uuid(),'old',$2,$2,$2)", user, old)
	exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=3,task_scope='recurring' WHERE job='tasks'")
	defer exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=0,task_scope='unscheduled' WHERE job='tasks'")
	check := func(used, groups, deleted int) {
		t.Helper()
		s := LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Retention: config.RetentionConfig{ApplyEnabled: true, RestoreEnabled: true, Jobs: map[string]config.RetentionPolicy{"tasks": {Mode: "apply", TTL: 720 * time.Hour, BatchSize: 2}}}, Handlers: LifecycleHandlers()}
		if err := s.RunLifecycle(t.Context()); err != nil {
			t.Fatal(err)
		}
		var ok bool
		if err := pool.QueryRow(t.Context(), `SELECT canary_used=$1 AND (SELECT count(*) FROM recurrence_series WHERE stop_undo IS NOT NULL)=$2
 AND scanned=$3 AND deleted=$3 AND (SELECT count(*) FROM tasks)=1-$3::bigint AND consecutive_failures=0
 FROM lifecycle_jobs WHERE job='tasks'`, used, groups, deleted).Scan(&ok); err != nil || !ok {
			t.Fatalf("want used=%d groups=%d deleted=%d: %v", used, groups, deleted, err)
		}
		now = now.Add(time.Second)
	}
	// Keep the first group locked across every page, including the task page.
	ctx := t.Context()
	lock, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = lock.Rollback(ctx) }()
	if _, err := lock.Exec(ctx, "SELECT id FROM recurrence_series ORDER BY id LIMIT 1 FOR UPDATE"); err != nil {
		t.Fatal(err)
	}
	check(1, 4, 0)
	check(3, 2, 0)
	now = now.Add(48 * time.Hour)
	check(3, 2, 0)
	exec("UPDATE lifecycle_jobs SET canary_limit=5 WHERE job='tasks'")
	check(4, 1, 0)
	check(5, 1, 1)
}

// A handler can fail after a successful DELETE. The next runner must retry
// the same task with its original allowance and checkpoint.
func TestLifecycleTaskPurgeRollbackAndRetry(t *testing.T) {
	pool, exec, user := progressDB(t)
	ctx := t.Context()
	now := time.Now().UTC().Truncate(time.Second).Add(time.Hour)
	old := now.Add(-721 * time.Hour)
	exec("TRUNCATE restore_policy")
	defer exec("TRUNCATE restore_policy")
	exec("INSERT INTO restore_policy(started_at) VALUES($1)", old)
	exec("INSERT INTO tasks(user_id,id,title,created_at,updated_at,deleted_at) VALUES($1,gen_random_uuid(),'old',$2,$2,$2)", user, old)
	exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=1,task_scope='unscheduled' WHERE job='tasks'")
	defer exec("UPDATE lifecycle_jobs SET mode='off',canary_used=0,canary_limit=0 WHERE job='tasks'")
	newRunner := func() *LifecycleRunner {
		return &LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Handlers: LifecycleHandlers(),
			Retention: config.RetentionConfig{ApplyEnabled: true, RestoreEnabled: true, Jobs: map[string]config.RetentionPolicy{
				"tasks": {Mode: "apply", TTL: 720 * time.Hour, BatchSize: 1},
			}}}
	}
	runner := newRunner()
	purge := runner.Handlers["tasks"]
	runner.Handlers["tasks"] = func(ctx context.Context, tx pgx.Tx, at time.Time, p BatchPolicy, cursor string) (BatchResult, error) {
		result, err := purge(ctx, tx, at, p, cursor)
		if err != nil || result.Deleted != 1 || result.NextCursor == "" {
			t.Fatalf("purge page %+v, %v", result, err)
		}
		return result, errors.New("failure before saving checkpoint")
	}
	if err := runner.RunLifecycle(ctx); err != nil {
		t.Fatal(err)
	}
	var rolledBack bool
	if err := pool.QueryRow(ctx, `SELECT consecutive_failures=1 AND canary_used=0 AND cursor='' AND deleted=0
 AND (SELECT count(*) FROM tasks WHERE user_id=$1)=1 FROM lifecycle_jobs WHERE job='tasks'`, user).Scan(&rolledBack); err != nil || !rolledBack {
		t.Fatal("purge did not roll back", err)
	}
	now = now.Add(time.Minute)
	if err := newRunner().RunLifecycle(ctx); err != nil {
		t.Fatal(err)
	}
	var resumed bool
	if err := pool.QueryRow(ctx, `SELECT canary_used=1 AND cursor<>'' AND deleted=1
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE user_id=$1) FROM lifecycle_jobs WHERE job='tasks'`, user).Scan(&resumed); err != nil || !resumed {
		t.Fatal("purge did not resume", err)
	}
}
