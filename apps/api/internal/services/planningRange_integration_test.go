package services

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Uses the same isolated DB as the other services tests. Fixtures are contained
// in one rolled-back transaction; no application data or shared schemas reset.
func rangeFixture(t testing.TB, size int) (pgx.Tx, string, time.Time) {
	t.Helper()
	url := os.Getenv("NOTIFICATIONS_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("NOTIFICATIONS_TEST_DATABASE_URL required")
	}
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(cfg.ConnConfig.Database, "_test") {
		t.Fatal("dedicated _test database required")
	}
	cfg.ConnConfig.Tracer = diagnostics.PGTracer{}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("performance environment: family=DayReportRange fixture=frozen-63 pool_max_conns=%d", pool.Config().MaxConns)
	t.Cleanup(pool.Close)
	if err = database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback(context.Background()) })
	user := uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO users(id,email,password_hash) VALUES($1,$2,'test-only')`, user, user+"@range.test")
	exec(`INSERT INTO settings(user_id,timezone) VALUES($1,'UTC')`, user)
	group := uuid.NewSHA1(uuid.NameSpaceOID, []byte("range-group")).String()
	exec(`INSERT INTO groups(user_id,id,name,color) VALUES($1,$2,'shared','#112233')`, user, group)
	now := time.Date(2030, 3, 20, 12, 0, 0, 0, time.UTC)
	saved := map[string][]Entry{}
	for i := range size {
		date := localdate.Add("2030-03-01", i%42)
		start, end := "10:00", "11:00"
		id := uuid.NewSHA1(uuid.NameSpaceOID, []byte(fmt.Sprintf("range-task-%d", i))).String()
		var groupID *string
		if i%2 == 0 {
			groupID = &group
		}
		task, err := repository.InsertTask(ctx, tx, user, id, fmt.Sprintf("task %d", i), "", groupID, "medium", &date, &start, &end, nil, nil, now, nil, &date, nil, nil)
		if err != nil {
			t.Fatal(err)
		}
		if i%4 == 0 {
			task, err = repository.SaveTaskCompletion(ctx, tx, user, id, "complete", &now, now)
			if err != nil {
				t.Fatal(err)
			}
		}
		if date < "2030-03-20" || (date == "2030-03-21" && i%2 == 0) {
			entry, err := enrich(ctx, tx, user, task)
			if err != nil {
				t.Fatal(err)
			}
			entry.Task.Title = "accepted " + task.Title
			entry.Timezone = "Asia/Tokyo"
			saved[date] = append(saved[date], entry)
		}
	}
	for date, entries := range saved {
		completed := 0
		for _, entry := range entries {
			if entry.Task.Status == "complete" {
				completed++
			}
		}
		if _, err = repository.InsertSnapshot(ctx, tx, user, date, "Asia/Tokyo", len(entries), completed, now); err != nil {
			t.Fatal(err)
		}
		for _, entry := range entries {
			raw, err := json.Marshal(entry)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = repository.InsertSnapshotEntry(ctx, tx, user, date, entry.Task.ID, raw); err != nil {
				t.Fatal(err)
			}
		}
	}
	exec(`UPDATE tasks SET revision=revision+1,deleted_at=CASE WHEN title='task 0' THEN $2::timestamptz ELSE NULL END WHERE user_id=$1`, user, now)
	exec(`INSERT INTO focus_sessions(user_id,id,task_id,kind,status,target_seconds,accumulated_us,started_at,ended_at)
 SELECT user_id,id,id,'focus','ended',1500,30000000,$2::timestamptz-interval '1 minute',$2 FROM tasks WHERE user_id=$1`, user, now)
	// A second account owns the same IDs, with different presentations and state.
	other := uuid.NewString()
	exec(`INSERT INTO users(id,email,password_hash) VALUES($1,$2,'test-only')`, other, other+"@range.test")
	exec(`INSERT INTO settings(user_id) VALUES($1)`, other)
	exec(`INSERT INTO groups(user_id,id,name,color) VALUES($1,$2,'foreign','#ffffff')`, other, group)
	exec(`INSERT INTO tasks(user_id,id,title,created_at,updated_at) SELECT $2,id,'foreign',$3,$3 FROM tasks WHERE user_id=$1`, user, other, now)
	return tx, user, now
}

func reportDates(days int) []string {
	out := []string{}
	for date := "2030-03-01"; date < localdate.Add("2030-03-01", days); date = localdate.Add(date, 1) {
		out = append(out, date)
	}
	return out
}

func TestRangeReportsMatchLegacyAndBoundQueries(t *testing.T) {
	tx, user, now := rangeFixture(t, 150)
	for _, zone := range []string{"UTC", "Asia/Tokyo", "America/Los_Angeles"} {
		if _, err := tx.Exec(context.Background(), `UPDATE settings SET timezone=$2 WHERE user_id=$1`, user, zone); err != nil {
			t.Fatal(err)
		}
		for _, size := range []int{1, 7, 42, 93} {
			t.Run(fmt.Sprintf("%s/%d", zone, size), func(t *testing.T) {
				ctx := diagnostics.WithRequest(context.Background(), "")
				dates := reportDates(size)
				got, err := LoadDayReports(ctx, tx, user, zone, dates, now)
				if err != nil {
					t.Fatal(err)
				}
				metrics := diagnostics.StageSummary(ctx)[string(diagnostics.CalendarLoadDays)]
				if metrics.Queries > 12 {
					t.Fatalf("read budget exceeded: %+v", metrics)
				}
				baseline := diagnostics.WithRequest(context.Background(), "")
				baseline, end := diagnostics.StartStage(baseline, diagnostics.CalendarLoadDays)
				for _, date := range dates {
					want, err := legacyDayReport(baseline, tx, user, zone, date, now)
					if err != nil {
						t.Fatal(err)
					}
					if !reflect.DeepEqual(want, got[date]) {
						t.Fatalf("%s mismatch\nwant: %#v\ngot: %#v", date, want, got[date])
					}
				}
				end()
				before := diagnostics.StageSummary(baseline)[string(diagnostics.CalendarLoadDays)]
				if size >= 42 && metrics.Queries >= before.Queries {
					t.Fatalf("no query reduction: before=%d after=%d", before.Queries, metrics.Queries)
				}
				t.Logf("days=%d tasks=150 queries before=%d after=%d; elapsed_ms before=%.3f after=%.3f (single local sample, not a latency benchmark)", size, before.Queries, metrics.Queries, before.DurationMS, metrics.DurationMS)
			})
		}
	}
}

func TestRangeReportsPreserveLegacySnapshotIDs(t *testing.T) {
	tx, user, now := rangeFixture(t, 150)
	ctx := context.Background()
	if _, err := tx.Exec(ctx, `UPDATE daily_plan_entries SET task_state=jsonb_set(task_state,'{task,id}',to_jsonb(upper(task_state->'task'->>'id'))) WHERE user_id=$1`, user); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `UPDATE daily_plan_entries SET task_state=task_state #- '{task,id}' WHERE user_id=$1 AND task_id=(SELECT id FROM tasks WHERE user_id=$1 AND title='task 2')`, user); err != nil {
		t.Fatal(err)
	}
	dates := reportDates(42)
	got, err := LoadDayReports(ctx, tx, user, "UTC", dates, now)
	if err != nil {
		t.Fatal(err)
	}
	for _, date := range dates {
		want, err := legacyDayReport(ctx, tx, user, "UTC", date, now)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(want, got[date]) {
			t.Fatalf("legacy ID behavior changed on %s", date)
		}
	}
}

func BenchmarkDayReportRange(b *testing.B) {
	for _, size := range []int{0, 150, 1000} {
		b.Run(fmt.Sprintf("tasks_%d", size), func(b *testing.B) {
			tx, user, now := rangeFixture(b, size)
			for _, days := range []int{1, 7, 42, 93} {
				for _, legacy := range []bool{true, false} {
					b.Run(fmt.Sprintf("days_%d/legacy_%t", days, legacy), func(b *testing.B) {
						dates := reportDates(days)
						b.ReportAllocs()
						b.ResetTimer()
						for b.Loop() {
							ctx := diagnostics.WithRequest(context.Background(), "")
							stage, end := diagnostics.StartStage(ctx, diagnostics.CalendarLoadDays)
							if legacy {
								for _, date := range dates {
									if _, err := legacyDayReport(stage, tx, user, "UTC", date, now); err != nil {
										b.Fatal(err)
									}
								}
							} else if _, err := LoadDayReports(stage, tx, user, "UTC", dates, now); err != nil {
								b.Fatal(err)
							}
							end()
							b.ReportMetric(float64(diagnostics.StageSummary(ctx)[string(diagnostics.CalendarLoadDays)].Queries), "queries/op")
						}
					})
				}
			}
		})
	}
}
