package services

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"slices"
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
		id := rangeTaskID(i)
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
			entry := Entry{Task: task}
			if groupID != nil {
				name, color := "shared", "#112233"
				entry.GroupName, entry.GroupColor = &name, &color
			}
			entry.Task.Title = "accepted " + task.Title
			entry.Timezone = "Asia/Tokyo"
			saved[date] = append(saved[date], entry)
		}
	}
	for date, entries := range saved {
		completed := 0
		rows := make([]repository.DatedSnapshotEntry, 0, len(entries))
		for _, entry := range entries {
			if entry.Task.Status == "complete" {
				completed++
			}
			raw, err := json.Marshal(entry)
			if err != nil {
				t.Fatal(err)
			}
			rows = append(rows, repository.DatedSnapshotEntry{Date: date, TaskID: entry.Task.ID, State: string(raw)})
		}
		if err := repository.InsertSettlementHeaders(ctx, tx, user, "Asia/Tokyo", now, []string{date}, []int{len(entries)}, []int{completed}, false); err != nil {
			t.Fatal(err)
		}
		if _, err := repository.InsertDatedSnapshotEntries(ctx, tx, user, rows, false); err != nil {
			t.Fatal(err)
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

func rangeTaskID(i int) string {
	return uuid.NewSHA1(uuid.NameSpaceOID, []byte(fmt.Sprintf("range-task-%d", i))).String()
}

func TestRangeReportsReturnSavedAndLiveDaysWithinBudget(t *testing.T) {
	tx, user, now := rangeFixture(t, 150)
	for zone, liveStart := range map[string]string{"UTC": "10:00", "Asia/Tokyo": "19:00", "America/Los_Angeles": "03:00"} {
		if _, err := tx.Exec(t.Context(), `UPDATE settings SET timezone=$2 WHERE user_id=$1`, user, zone); err != nil {
			t.Fatal(err)
		}
		for _, size := range []int{1, 7, 42, 93} {
			t.Run(fmt.Sprintf("%s/%d", zone, size), func(t *testing.T) {
				ctx := diagnostics.WithRequest(t.Context(), "")
				dates := reportDates(size)
				days, err := LoadDayReports(ctx, tx, user, zone, dates, now)
				if err != nil {
					t.Fatal(err)
				}
				if q := diagnostics.StageSummary(ctx)[string(diagnostics.CalendarLoadDays)].Queries; q > 12 {
					t.Fatalf("read budget <=12, got %d", q)
				}
				if len(days) != size {
					t.Fatalf("got %d days, want %d", len(days), size)
				}
				for _, date := range dates {
					if day := days[date]; day.Date != date || day.Entries == nil {
						t.Fatalf("missing day or entries for %s", date)
					}
				}
				// All dates below have the same 10:00 UTC schedule. The saved
				// presentation remains frozen while live dates follow settings.
				for _, tc := range []struct {
					date     string
					tasks    []int
					saved    bool
					complete int
				}{
					{"2030-03-01", []int{0, 42, 84, 126}, true, 2},
					{"2030-03-20", []int{19, 61, 103, 145}, false, 0},
					{"2030-03-21", []int{20, 62, 104, 146}, true, 2},
					{"2030-04-11", []int{41, 83, 125}, false, 0},
					{"2030-04-12", nil, false, 0},
				} {
					if tc.date > dates[len(dates)-1] {
						continue
					}
					day := days[tc.date]
					wantZone, clock := zone, liveStart
					if tc.saved {
						wantZone, clock = "Asia/Tokyo", "10:00"
					}
					if day.Finalized != tc.saved || day.Timezone != wantZone || day.Planned != len(tc.tasks) || day.Completed != tc.complete || len(day.Entries) != len(tc.tasks) {
						t.Fatalf("unexpected summary on %s: %+v", tc.date, day)
					}
					switch {
					case tc.saved:
						if day.Percentage == nil || *day.Percentage != 50 {
							t.Fatalf("expected 50%% of the saved plan on %s", tc.date)
						}
					case tc.date == "2030-03-20":
						if day.Percentage == nil || *day.Percentage != 0 {
							t.Fatal("expected 0% completed on the current day")
						}
					case day.Percentage != nil:
						t.Fatalf("unexpected percentage for future day %s", tc.date)
					}
					slices.SortFunc(tc.tasks, func(a, b int) int { return strings.Compare(rangeTaskID(a), rangeTaskID(b)) })
					for j, entry := range day.Entries {
						task := entry.Task
						i := tc.tasks[j]
						title := fmt.Sprintf("task %d", i)
						if tc.saved {
							title = "accepted " + title
						}
						wantRevision := int64(2)
						if i%4 == 0 {
							wantRevision++
						}
						focus := int64(30)
						if i == 0 {
							wantRevision, focus = 2, 0
						} // Deleted after the snapshot.
						if task.ID != rangeTaskID(i) || task.Title != title || task.ActualFocusSeconds != focus || task.Revision != wantRevision || task.StartTime == nil || *task.StartTime != clock {
							t.Fatalf("unexpected entry %d on %s: %+v", j, tc.date, entry)
						}
						if i%2 == 0 && (entry.GroupName == nil || *entry.GroupName != "shared" || entry.GroupColor == nil || *entry.GroupColor != "#112233") {
							t.Fatalf("wrong group for task %d: %+v", i, entry)
						}
						if i%2 != 0 && (entry.GroupName != nil || entry.GroupColor != nil) {
							t.Fatalf("unexpected group for task %d", i)
						}
					}
				}
			})
		}
	}
}

func TestRangeReportsPreserveStoredSnapshotIDs(t *testing.T) {
	tx, user, now := rangeFixture(t, 150)
	ctx := t.Context()
	if _, err := tx.Exec(ctx, `UPDATE daily_plan_entries SET task_state=jsonb_set(task_state,'{task,id}',to_jsonb(upper(task_state->'task'->>'id'))) WHERE user_id=$1`, user); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `UPDATE daily_plan_entries SET task_state=task_state #- '{task,id}' WHERE user_id=$1 AND task_id=$2`, user, rangeTaskID(2)); err != nil {
		t.Fatal(err)
	}
	days, err := LoadDayReports(ctx, tx, user, "UTC", []string{"2030-03-03", "2030-03-21"}, now)
	if err != nil {
		t.Fatal(err)
	}
	past := days["2030-03-03"]
	if len(past.Entries) != 4 {
		t.Fatalf("unexpected entry count: %d", len(past.Entries))
	}
	missing := 0
	for _, entry := range past.Entries {
		task := entry.Task
		if task.Title == "accepted task 2" {
			missing++
			if task.ID != "" || task.Revision != 1 || task.ActualFocusSeconds != 0 {
				t.Fatalf("missing ID should preserve saved task: %+v", task)
			}
		} else if task.ID == "" || task.ID != strings.ToUpper(task.ID) || task.ActualFocusSeconds != 30 {
			t.Fatalf("stored spelling or current focus missing: %+v", task)
		}
	}
	if missing != 1 {
		t.Fatalf("got %d saved entries for task 2", missing)
	}
	reopened := days["2030-03-21"]
	if reopened.Planned != 8 || reopened.Completed != 4 || len(reopened.Entries) != 8 {
		t.Fatalf("unexpected reopened plan: %+v", reopened)
	}
	for i := range 4 {
		saved, live := reopened.Entries[i], reopened.Entries[i+4]
		if !live.Live || saved.Live || saved.Task.ID != strings.ToUpper(live.Task.ID) || live.Timezone != "UTC" {
			t.Fatalf("expected saved and live identities, got %+v and %+v", saved, live)
		}
	}
}

func BenchmarkDayReportRange(b *testing.B) {
	for _, size := range []int{0, 150, 1000} {
		b.Run(fmt.Sprintf("tasks_%d", size), func(b *testing.B) {
			tx, user, now := rangeFixture(b, size)
			for _, days := range []int{1, 7, 42, 93} {
				b.Run(fmt.Sprintf("days_%d", days), func(b *testing.B) {
					dates := reportDates(days)
					b.ReportAllocs()
					b.ResetTimer()
					for b.Loop() {
						ctx := diagnostics.WithRequest(context.Background(), "")
						stage, end := diagnostics.StartStage(ctx, diagnostics.CalendarLoadDays)
						if _, err := LoadDayReports(stage, tx, user, "UTC", dates, now); err != nil {
							b.Fatal(err)
						}
						end()
						b.ReportMetric(float64(diagnostics.StageSummary(ctx)[string(diagnostics.CalendarLoadDays)].Queries), "queries/op")
					}
				})
			}
		})
	}
}
