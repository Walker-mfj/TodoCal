package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func publishRestore(t *testing.T, tx pgx.Tx) time.Time {
	t.Helper()
	var start time.Time
	if err := tx.QueryRow(context.Background(), "SELECT publish_restore_policy()").Scan(&start); err != nil {
		t.Fatal(err)
	}
	return start.UTC()
}

func checkExpiryFault(t *testing.T, err error, code string) {
	t.Helper()
	var fault *Fault
	if !errors.As(err, &fault) || fault.Code != code {
		t.Fatalf("want %s got %v", code, err)
	}
}

func TestRestoreExpiryTask(t *testing.T) {
	ctx := context.Background()
	tx, user, at := rangeFixture(t, 1)
	task, err := RestoreTask(ctx, tx, user, "UTC", rangeTaskID(0), at.Add(800*time.Hour), 3)
	if err != nil {
		t.Fatal(err)
	}
	start := publishRestore(t, tx)
	if !publishRestore(t, tx).Equal(start) {
		t.Fatal("publication changed")
	}
	for _, deleted := range []time.Time{start.Add(-900 * time.Hour), start.Add(900 * time.Hour)} {
		if err = DeleteTask(ctx, tx, user, "UTC", deleted, task); err != nil {
			t.Fatal(err)
		}
		deadline := start.Add(720 * time.Hour)
		if deleted.After(start) {
			deadline = deleted.Add(720 * time.Hour)
		}
		for _, delta := range []time.Duration{0, time.Microsecond} {
			_, err = RestoreTask(ctx, tx, user, "UTC", task.ID, deadline.Add(delta), task.Revision+1)
			checkExpiryFault(t, err, "not_found")
		}
		task, err = RestoreTask(ctx, tx, user, "UTC", task.ID, deadline.Add(-time.Microsecond), task.Revision+1)
		if err != nil {
			t.Fatal(err)
		}
	}
}

func TestRestoreExpiryStop(t *testing.T) {
	for _, kind := range []string{"empty", "stop", "following"} {
		t.Run(kind, func(t *testing.T) {
			ctx := context.Background()
			tx, user, at := rangeFixture(t, 0)
			if kind != "empty" {
				at = publishRestore(t, tx).Add(24 * time.Hour)
			}
			if kind == "empty" {
				at = at.AddDate(-10, 0, 0)
			}
			date := at.Add(24 * time.Hour).Format(time.DateOnly)
			var sr Series
			var err error
			if kind == "empty" {
				// A legacy series whose horizon has never been materialized.
				sr.ID = uuid.NewString()
				_, err = repository.InsertSeries(ctx, tx, user, sr.ID, []byte(`{"title":"test","priority":"medium"}`), nil, &date, "daily", 1, nil, nil, nil, at, "UTC")
				if err != nil {
					t.Fatal(err)
				}
			} else {
				sr, err = CreateSeries(ctx, tx, user, "UTC", at, SeriesInput{Task: TaskInput{Title: "test", Priority: "medium", ScheduledDate: &date}, Cadence: "daily"})
				if err != nil {
					t.Fatal(err)
				}
				if err = Materialize(ctx, tx, user, "UTC", date, at.Add(72*time.Hour).Format(time.DateOnly), at); err != nil {
					t.Fatal(err)
				}
			}
			if kind == "following" {
				tasks, e := repository.TailTasks(ctx, tx, user, sr.ID, date)
				if e != nil || len(tasks) != 2 {
					t.Fatalf("tail %d %v", len(tasks), e)
				}
				if _, err = tx.Exec(ctx, "UPDATE recurrence_series SET original_cutoff=$3 WHERE user_id=$1 AND id=$2", user, sr.ID, at.Add(90*24*time.Hour).Format(time.DateOnly)); err != nil {
					t.Fatal(err)
				}
				_, err = DeleteFollowing(ctx, tx, user, "UTC", at, tasks[0], 1, true)
			} else {
				_, err = Stop(ctx, tx, user, "UTC", sr.ID, at, 1)
			}
			if err != nil {
				t.Fatal(err)
			}
			if kind == "empty" {
				at = publishRestore(t, tx)
			}
			deadline := at.Add(720 * time.Hour)
			for _, delta := range []time.Duration{0, time.Microsecond} {
				_, err = RestoreStop(ctx, tx, user, "UTC", sr.ID, deadline.Add(delta), 2)
				checkExpiryFault(t, err, "revision_conflict")
			}
			before := deadline.Add(-time.Microsecond)
			checkUndoRetirement(t, tx, user, sr.ID, deadline, kind)
			if kind != "empty" {
				for _, change := range []string{"revision=revision+1", "deleted_at=deleted_at-interval '1 hour'"} {
					sub, e := tx.Begin(ctx)
					if e != nil {
						t.Fatal(e)
					}
					if _, e = sub.Exec(ctx, "UPDATE tasks SET "+change+" WHERE user_id=$1 AND series_id=$2 AND original_occurrence_date=$3", user, sr.ID, date); e != nil {
						t.Fatal(e)
					}
					_, e = RestoreStop(ctx, sub, user, "UTC", sr.ID, before, 2)
					checkExpiryFault(t, e, "revision_conflict")
					var n int
					if e = sub.QueryRow(ctx, "SELECT count(*) FROM tasks WHERE user_id=$1 AND series_id=$2 AND deleted_at IS NOT NULL", user, sr.ID).Scan(&n); e != nil || n != 2 {
						t.Fatalf("partial restore %d %v", n, e)
					}
					if e = sub.Rollback(ctx); e != nil {
						t.Fatal(e)
					}
				}
			}
			_, err = RestoreStop(ctx, tx, user, "UTC", sr.ID, before, 1)
			checkExpiryFault(t, err, "revision_conflict")
			if _, err = RestoreStop(ctx, tx, user, "UTC", sr.ID, before, 2); err != nil {
				t.Fatal(err)
			}
			var clear bool
			if err = tx.QueryRow(ctx, `SELECT stop_undo IS NULL AND stop_undo_expires_at IS NULL AND stopped_after IS NULL AND original_cutoff IS NOT DISTINCT FROM $3::date FROM recurrence_series WHERE user_id=$1 AND id=$2`, user, sr.ID, previousCutoff(kind, at)).Scan(&clear); err != nil || !clear {
				t.Fatalf("undo not cleared or wrong cutoff %v", err)
			}
		})
	}
}

func previousCutoff(kind string, at time.Time) any {
	if kind == "following" {
		return at.Add(90 * 24 * time.Hour).Format(time.DateOnly)
	}
	return nil
}

func checkUndoRetirement(t *testing.T, tx pgx.Tx, user, id string, deadline time.Time, kind string) {
	t.Helper()
	ctx := context.Background()
	sub, err := tx.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if ok, e := RetireStopUndo(ctx, sub, user, id, deadline.Add(-time.Microsecond)); ok || e != nil {
		t.Fatalf("early retirement %t %v", ok, e)
	}
	if ok, e := RetireStopUndo(ctx, sub, user, id, deadline); !ok || e != nil {
		t.Fatalf("retirement %t %v", ok, e)
	}
	var kept bool
	if err = sub.QueryRow(ctx, `SELECT stop_undo IS NULL AND stop_undo_expires_at IS NULL AND revision=2 AND
 CASE WHEN $3::bool THEN original_cutoff IS NOT NULL ELSE stopped_after IS NOT NULL END
 FROM recurrence_series WHERE user_id=$1 AND id=$2`, user, id, kind == "following").Scan(&kept); err != nil || !kept {
		t.Fatalf("changed stop state %v", err)
	}
	if err = sub.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestRestoreExpiryMalformed(t *testing.T) {
	for _, raw := range []string{"null", "[]", `{"bad":1}`, `{"kind":"following","tasks":null,"previousCutoff":null}`, `{"kind":"following","tasks":{},"previousCutoff":"invalid"}`} {
		if _, err := StopUndoTasks([]byte(raw)); err == nil {
			t.Fatalf("accepted %s", raw)
		}
	}
}
