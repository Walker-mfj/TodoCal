package services

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

func checkRetention(t *testing.T, tx pgx.Tx, user, id string, now time.Time, reason string) {
	t.Helper()
	d, err := AssessTask(context.Background(), tx, user, id, now)
	if err != nil || d.Reason != reason || d.Eligible != (reason == "") {
		t.Fatalf("want %q got %+v %v", reason, d, err)
	}
}

func TestTaskRetention(t *testing.T) {
	ctx := context.Background()
	tx, user, at := rangeFixture(t, 0)
	now := at.AddDate(0, 0, 90)
	for _, tc := range []struct{ date, reason string }{{"", ""}, {"2030-03-20", "comparison"}, {"2030-03-30", ""}, {"2030-07-30", "future"}} {
		in := TaskInput{Title: "retention", Priority: "medium"}
		if tc.date != "" {
			in.ScheduledDate = &tc.date
		}
		task, err := CreateTask(ctx, tx, user, "UTC", at, in)
		if err != nil {
			t.Fatal(err)
		}
		checkRetention(t, tx, user, task.ID, now, "live")
		if err = DeleteTask(ctx, tx, user, "UTC", at.Add(time.Hour), task); err != nil {
			t.Fatal(err)
		}
		checkRetention(t, tx, user, task.ID, at.Add(720*time.Hour), "restore")
		if tc.date == "2030-03-30" {
			checkRetention(t, tx, user, task.ID, now, "unsettled")
			if _, err = Settle(ctx, tx, user, "UTC", now); err != nil {
				t.Fatal(err)
			}
		}
		checkRetention(t, tx, user, task.ID, now, tc.reason)
	}
}

func TestTaskRetentionSeries(t *testing.T) {
	ctx := context.Background()
	tx, user, at := rangeFixture(t, 0)
	now := at.AddDate(0, 0, 90)
	date := "2030-03-30"
	sr, err := CreateSeries(ctx, tx, user, "UTC", at, SeriesInput{Task: TaskInput{Title: "retention", Priority: "medium", ScheduledDate: &date}, Cadence: "daily"})
	if err != nil {
		t.Fatal(err)
	}
	if err = Materialize(ctx, tx, user, "UTC", date, "2030-03-31", at); err != nil {
		t.Fatal(err)
	}
	tasks, err := tailTasks(ctx, tx, user, sr.ID, date)
	if err != nil || len(tasks) != 1 {
		t.Fatalf("occurrences %d %v", len(tasks), err)
	}
	task := tasks[0]
	if _, err = Stop(ctx, tx, user, "UTC", sr.ID, at.Add(time.Hour), 1); err != nil {
		t.Fatal(err)
	}
	checkRetention(t, tx, user, task.ID, now, "stop_undo")
	if _, err = Settle(ctx, tx, user, "UTC", now); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(ctx, "UPDATE recurrence_series SET stop_undo_expires_at=$2 WHERE user_id=$1", user, now); err != nil {
		t.Fatal(err)
	}
	checkRetention(t, tx, user, task.ID, now, "")
	for _, tc := range []struct{ sql, reason string }{
		{`UPDATE recurrence_series SET stop_undo='{"kind":"following","tasks":[]}' WHERE user_id=$1`, "invalid_stop_undo"},
		{`UPDATE recurrence_series SET stop_undo=jsonb_build_object('kind','following','tasks',stop_undo,'previousCutoff',NULL),stop_undo_expires_at=stop_undo_expires_at+interval '1 second' WHERE user_id=$1`, "stop_undo"},
		{`DELETE FROM recurrence_exceptions WHERE user_id=$1`, "occurrence"},
		{`UPDATE recurrence_exceptions SET reason='moved' WHERE user_id=$1`, "occurrence"},
		{`UPDATE recurrence_exceptions SET reason='invalid_local_time' WHERE user_id=$1`, "occurrence"},
		{`UPDATE recurrence_exceptions SET reason='rule_excluded' WHERE user_id=$1`, "occurrence"},
		{`UPDATE task_events SET after_state=after_state-'scheduledDate'-'scheduledStartAt' WHERE user_id=$1`, "invalid_event"},
		{`UPDATE task_events SET after_state='{}' WHERE user_id=$1`, "invalid_event"},
		{`INSERT INTO focus_sessions(user_id,id,task_id,kind,status,target_seconds,started_at) SELECT user_id,gen_random_uuid(),id,'focus','paused',60,created_at FROM tasks WHERE user_id=$1`, "focus"},
		{`INSERT INTO schedule_undos(user_id,id,task_id,resulting_revision,created_at,expires_at) SELECT user_id,gen_random_uuid(),id,revision,created_at,created_at+interval '10 seconds' FROM tasks WHERE user_id=$1`, "schedule_undo"},
		{`INSERT INTO daily_plan_entries(user_id,date,task_id,task_state) SELECT user_id,scheduled_date,id,'{}' FROM tasks WHERE user_id=$1`, "plan"},
	} {
		sub, e := tx.Begin(ctx)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = sub.Exec(ctx, tc.sql, user); e != nil {
			t.Fatal(e)
		}
		checkRetention(t, sub, user, task.ID, now, tc.reason)
		if e = sub.Rollback(ctx); e != nil {
			t.Fatal(e)
		}
	}
	// Compare isolated branches of exactly the same account, including IDs.
	observe := func(purge bool) []any {
		sub, e := tx.Begin(ctx)
		if e != nil {
			t.Fatal(e)
		}
		defer func() { _ = sub.Rollback(ctx) }()
		if purge {
			for _, sql := range []string{
				"UPDATE recurrence_exceptions SET task_id=NULL WHERE user_id=$1 AND task_id=$2",
				"DELETE FROM task_events WHERE user_id=$1 AND task_id=$2",
				"DELETE FROM tasks WHERE user_id=$1 AND id=$2",
			} {
				if _, e = sub.Exec(ctx, sql, user, task.ID); e != nil {
					t.Fatal(e)
				}
			}
		}
		if _, e = sub.Exec(ctx, "UPDATE recurrence_series SET stopped_after=NULL,stop_undo=NULL,stop_undo_expires_at=NULL WHERE user_id=$1", user); e != nil {
			t.Fatal(e)
		}
		if e = Materialize(ctx, sub, user, "UTC", date, "2030-03-31", now); e != nil {
			t.Fatal(e)
		}
		if _, e = Settle(ctx, sub, user, "UTC", now); e != nil {
			t.Fatal(e)
		}
		var live int
		if e = sub.QueryRow(ctx, "SELECT count(*) FROM tasks WHERE user_id=$1 AND deleted_at IS NULL AND original_occurrence_date=$2", user, date).Scan(&live); e != nil || live != 0 {
			t.Fatalf("regenerated %d %v", live, e)
		}
		plan, e := LoadDayReports(ctx, sub, user, "UTC", []string{date}, now)
		if e != nil {
			t.Fatal(e)
		}
		comparison, e := DayAt(ctx, sub, user, "UTC", date, at.AddDate(0, 0, 10))
		if e != nil {
			t.Fatal(e)
		}
		return []any{plan, comparison}
	}
	if !reflect.DeepEqual(observe(false), observe(true)) {
		t.Fatal("history changed after purge")
	}
}

func TestTaskRetentionProjectedDates(t *testing.T) {
	ctx := context.Background()
	tx, user, at := rangeFixture(t, 0)
	at = at.AddDate(0, -1, 0)
	now := at.AddDate(0, 0, 90)
	const zone = "America/New_York"
	date, endDate, start, end := "2030-03-09", "2030-03-10", "23:30", "03:30"
	in := TaskInput{Title: "DST", Priority: "medium", ScheduledDate: &date, ScheduledEndDate: &endDate, StartTime: &start, EndTime: &end}
	task, err := CreateTask(ctx, tx, user, zone, at, in)
	if err != nil {
		t.Fatal(err)
	}
	other := "2030-03-01"
	task, err = UpdateTask(ctx, tx, user, zone, at.Add(time.Hour), task, TaskInput{Title: "moved", Priority: "medium", ScheduledDate: &other})
	if err != nil {
		t.Fatal(err)
	}
	if err = DeleteTask(ctx, tx, user, zone, at.Add(2*time.Hour), task); err != nil {
		t.Fatal(err)
	}
	task, err = RestoreTask(ctx, tx, user, zone, task.ID, at.Add(3*time.Hour), task.Revision+1)
	if err != nil {
		t.Fatal(err)
	}
	if err = DeleteTask(ctx, tx, user, zone, at.Add(4*time.Hour), task); err != nil {
		t.Fatal(err)
	}
	checkRetention(t, tx, user, task.ID, at.Add(723*time.Hour), "restore")
	if _, err = tx.Exec(ctx, `UPDATE settings SET timezone='Asia/Tokyo' WHERE user_id=$1`, user); err != nil {
		t.Fatal(err)
	}
	if _, err = Settle(ctx, tx, user, "Asia/Tokyo", time.Date(2030, 3, 10, 1, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	checkRetention(t, tx, user, task.ID, now, "unsettled")
	if _, err = Settle(ctx, tx, user, "Asia/Tokyo", now); err != nil {
		t.Fatal(err)
	}
	checkRetention(t, tx, user, task.ID, now, "")
}

func TestTaskRetentionHistoricalDeletion(t *testing.T) {
	ctx := context.Background()
	tx, user, at := rangeFixture(t, 0)
	date := at.Format(time.DateOnly)
	task, err := CreateTask(ctx, tx, user, "UTC", at, TaskInput{Title: "history", Priority: "medium", ScheduledDate: &date})
	if err != nil {
		t.Fatal(err)
	}
	next := at.AddDate(0, 0, 1)
	if _, err = Settle(ctx, tx, user, "UTC", next); err != nil {
		t.Fatal(err)
	}
	if err = DeleteTask(ctx, tx, user, "UTC", next, task); err != nil {
		t.Fatal(err)
	}
	checkRetention(t, tx, user, task.ID, next.Add(720*time.Hour), "")
	plan, err := DayAt(ctx, tx, user, "UTC", date, at)
	if err != nil || plan.Planned != 0 {
		t.Fatalf("historical deletion still visible %d %v", plan.Planned, err)
	}
}
