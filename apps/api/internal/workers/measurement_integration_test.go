package workers

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"focuscalendar/internal/config"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestLifecycleResumeMeasurement(t *testing.T) {
	pool, exec, _ := progressDB(t)
	ctx := t.Context()
	exec("TRUNCATE lifecycle_daily; UPDATE lifecycle_jobs SET mode='off'")
	defer exec("TRUNCATE lifecycle_daily; UPDATE lifecycle_jobs SET mode='off',automatic_day=NULL,canary_used=0,canary_limit=0")
	start := time.Now().UTC().Truncate(24 * time.Hour).Add(48*time.Hour - time.Minute)
	exec("UPDATE lifecycle_jobs SET mode='apply',automatic_day=current_date,canary_used=5,canary_limit=5 WHERE job='tasks'")
	exec("UPDATE lifecycle_jobs SET enabled_at=$1, cursor='deletion',consecutive_failures=2 WHERE job='tasks'", start.Add(-96*time.Hour))
	exec(`INSERT INTO lifecycle_daily(day,job,mode,backlog,measured_at,complete)
 SELECT ($1::timestamptz AT TIME ZONE 'UTC')::date-i,'tasks','apply',4-i,$1::timestamptz-i*interval '24 hours',true FROM generate_series(1,3)i`, start)
	health := func() repository.LifecycleHealth {
		rows, err := repository.LifecycleHealthRows(ctx, pool, start)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rows {
			if r.Job == "tasks" {
				return r
			}
		}
		t.Fatal("missing tasks")
		return repository.LifecycleHealth{}
	}
	calls := 0
	handler := func(_ context.Context, _ pgx.Tx, at time.Time, p BatchPolicy, cursor string) (BatchResult, error) {
		calls++
		if p.Mode != "dry_run" || !at.Equal(start) || !p.Cutoff.Equal(start.Add(-720*time.Hour)) {
			t.Fatal(at, p)
		}
		if calls == 1 {
			return BatchResult{Scanned: 2, Blocked: 1, Eligible: 1, NextCursor: "resume", More: true}, nil
		}
		if cursor != "resume" {
			t.Fatalf("lost cursor %q", cursor)
		}
		if calls == 2 {
			return BatchResult{}, context.DeadlineExceeded
		}
		return BatchResult{Scanned: 2, Eligible: 2}, nil
	}
	worker := func() *LifecycleRunner {
		return &LifecycleRunner{Pool: pool, Retention: config.RetentionConfig{Jobs: map[string]config.RetentionPolicy{"tasks": {Mode: "apply", TTL: 720 * time.Hour, BatchSize: 2}}}, Handlers: map[string]LifecycleHandler{"tasks": handler}}
	}
	if err := worker().measureLifecycle(ctx, start, health()); err == nil {
		t.Fatal("expected timeout")
	}
	j := health()
	if j.Paused || !j.BudgetExhausted || j.MeasurementFailures != 1 || j.MeasurementStarted == nil || j.Backlog == nil || *j.Backlog != 3 || j.Failures != 2 {
		t.Fatal("wrong pause, partial publication or cleanup failure", j)
	}
	failed := lifecycleHealthMetrics(j, start)
	if failed["measurement_in_progress"] != 1 || failed["measurement_failures"] != 1 || failed["measurement_stale"] != 0 {
		t.Fatal(failed)
	}
	if err := worker().measureLifecycle(ctx, start.Add(15*time.Minute), j); err != nil {
		t.Fatal(err)
	}
	j = health()
	if j.MeasurementFailures != 0 || j.MeasurementStarted != nil || j.Measured == nil || j.Backlog == nil || j.Blocked == nil || !j.Measured.Equal(start) || *j.Backlog != 4 || *j.Blocked != 1 || j.Growth == nil || *j.Growth != 3 || calls != 3 {
		t.Fatal(j, calls)
	}
	spent := lifecycleHealthMetrics(j, start.Add(15*time.Minute))
	if spent["growth_days"] != 3 || spent["budget_exhausted"] != 1 || spent["paused"] != 0 {
		t.Fatal(spent)
	}
	if _, present := spent["success_age_seconds"]; present {
		t.Fatal("reported late while waiting for budget")
	}
	stale := lifecycleHealthMetrics(j, start.Add(26*time.Hour))
	if _, present := stale["growth_days"]; present || stale["measurement_stale"] != 1 {
		t.Fatal(stale)
	}
	j.Measured = nil
	if lifecycleHealthMetrics(j, start)["measurement_stale"] != 1 {
		t.Fatal("missing first measurement not detected")
	}
	var ok bool
	if err := pool.QueryRow(ctx, "SELECT cursor='deletion' AND canary_used=5 AND consecutive_failures=2 FROM lifecycle_jobs WHERE job='tasks'").Scan(&ok); err != nil || !ok {
		t.Fatal(ok, err)
	}
}

// This exercises the real assessment queries and a fresh scheduler per tick.
func TestLifecycleLargeMeasurement(t *testing.T) {
	if os.Getenv("LIFECYCLE_PROFILE") != "1" {
		t.Skip("opt-in 10k measurement")
	}
	pool, exec, user := progressDB(t)
	exec("TRUNCATE lifecycle_daily,lifecycle_measurements,restore_policy; UPDATE lifecycle_jobs SET mode='off'")
	defer exec("TRUNCATE lifecycle_daily,lifecycle_measurements; UPDATE lifecycle_jobs SET mode='off',automatic_day=NULL,canary_used=0,canary_limit=0")
	exec("UPDATE lifecycle_jobs SET mode='apply',automatic_day=current_date,canary_used=5,canary_limit=5 WHERE job='tasks'")
	start := time.Now().UTC().Truncate(time.Second).Add(time.Minute)
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at,deleted_at)
 SELECT $1,md5(i::text)::uuid,'fixture',now()-interval '90 days',now()-interval '60 days',now()-interval '60 days' FROM generate_series(1,10000) i`, user)
	for tick := 0; tick < 30; tick++ {
		now := start.Add(time.Duration(tick) * 15 * time.Minute)
		s := LifecycleRunner{Pool: pool, Now: func() time.Time { return now }, Handlers: LifecycleHandlers(), Retention: config.RetentionConfig{Jobs: map[string]config.RetentionPolicy{"tasks": {Mode: "apply", TTL: 720 * time.Hour, BatchSize: 25}}}}
		before := time.Now()
		s.reportLifecycle(t.Context(), false, 0)
		var done, partial, failures, remaining int
		err := pool.QueryRow(t.Context(), `SELECT coalesce((SELECT backlog FROM lifecycle_daily WHERE job='tasks' AND complete),0),
   coalesce((SELECT eligible FROM lifecycle_measurements WHERE job='tasks'),0),
   coalesce((SELECT failures FROM lifecycle_measurements WHERE job='tasks'),0),(SELECT count(*) FROM tasks)`).Scan(&done, &partial, &failures, &remaining)
		if err != nil || remaining != 10000 || failures != 0 {
			t.Fatal(err, remaining, failures)
		}
		t.Logf("tick=%d elapsed=%s checkpoint=%d published=%d", tick+1, time.Since(before), partial, done)
		if done == 10000 && partial == 0 && tick > 0 {
			return
		}
		if done != 0 || partial == 0 {
			t.Fatal("invalid partial measurement")
		}
	}
	t.Fatal("scan did not complete")
}

func TestLifecycleMeasurementFencing(t *testing.T) {
	pool, exec, _ := progressDB(t)
	ctx := t.Context()
	exec("TRUNCATE lifecycle_measurements,lifecycle_daily; UPDATE lifecycle_jobs SET mode='dry_run' WHERE job='tasks'")
	defer exec("TRUNCATE lifecycle_measurements,lifecycle_daily; UPDATE lifecycle_jobs SET mode='off' WHERE job='tasks'")
	rows, err := repository.LifecycleHealthRows(ctx, pool, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	var j repository.LifecycleHealth
	for _, r := range rows {
		if r.Job == "tasks" {
			j = r
		}
	}
	now := time.Now().UTC().Truncate(time.Microsecond)
	begin := func(ttl time.Duration) repository.Measurement {
		t.Helper()
		m, err := repository.BeginMeasurement(ctx, pool, j, now, ttl)
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	first := begin(720 * time.Hour)
	oldLeader := first
	if err := first.Advance(ctx, pool, j, BatchResult{Eligible: 5, NextCursor: "partial", More: true}); err != nil {
		t.Fatal(err)
	}
	if err := oldLeader.Advance(ctx, pool, j, BatchResult{Eligible: 99}); err == nil {
		t.Fatal("stale page published")
	}
	// A negative backlog fails the daily row's CHECK after checkpoint removal.
	// A new runner must still see the last committed page and its counters.
	failed := first
	err = failed.Advance(ctx, pool, j, BatchResult{Eligible: -6})
	var violation *pgconn.PgError
	if !errors.As(err, &violation) || violation.Code != "23514" || violation.TableName != "lifecycle_daily" {
		t.Fatalf("expected a daily publication constraint failure, got %v", err)
	}
	if resumed := begin(720 * time.Hour); resumed.Cursor != "partial" || resumed.Eligible != 5 || resumed.Version != first.Version {
		t.Fatalf("failed publication lost the checkpoint: %+v", resumed)
	}
	now = now.Add(time.Hour)
	reset := begin(800 * time.Hour)
	if reset.Cursor != "" || reset.Eligible != 0 || !reset.Started.Equal(now) {
		t.Fatal(reset)
	}
	exec("UPDATE lifecycle_jobs SET mode='off' WHERE job='tasks'")
	if err := reset.Advance(ctx, pool, j, BatchResult{Eligible: 8}); err == nil {
		t.Fatal("disabled job published")
	}
	var n int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM lifecycle_daily").Scan(&n); err != nil || n != 0 {
		t.Fatal(err, n)
	}
}
