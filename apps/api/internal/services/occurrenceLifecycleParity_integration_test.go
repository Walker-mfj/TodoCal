package services

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"testing"
	"time"

	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Two occurrences were accepted into the same snapshot from different zones.
// The other two have no saved provenance, one past and one future at deletion.
func TestOccurrenceLifecycleMatchesScalarHistory(t *testing.T) {
	tx, user, _ := rangeFixture(t, 0)
	ctx := context.Background()
	const commandZone = "America/Los_Angeles"
	first, end, startTime, endTime := "2030-03-19", "2030-03-23", "20:00", "21:00"
	created := time.Date(2030, 3, 18, 12, 0, 0, 0, time.UTC)
	at := time.Date(2030, 3, 21, 23, 59, 59, 999999999, time.UTC)
	group := uuid.NewSHA1(uuid.NameSpaceOID, []byte("range-group")).String()
	_, err := CreateSeries(ctx, tx, user, "UTC", created, SeriesInput{
		Task:    models.TaskInput{Title: "lifecycle", GroupID: &group, Priority: "medium", ScheduledDate: &first, StartTime: &startTime, EndTime: &endTime},
		Cadence: "daily",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err = Materialize(ctx, tx, user, "UTC", first, end, created); err != nil {
		t.Fatal(err)
	}
	tasks, err := repository.ListCalendarTasks(ctx, tx, user, first, end, created, created.AddDate(0, 0, 5))
	if err != nil || len(tasks) != 4 {
		t.Fatalf("occurrences=%d err=%v", len(tasks), err)
	}
	tasks[1], err = repository.SaveTaskCompletion(ctx, tx, user, tasks[1].ID, "complete", &at, at)
	if err != nil {
		t.Fatal(err)
	}
	const acceptedDate = "2030-03-21"
	if _, err = repository.InsertSnapshot(ctx, tx, user, acceptedDate, "Europe/Paris", 2, 1, created); err != nil {
		t.Fatal(err)
	}
	for i, savedZone := range []string{"Asia/Tokyo", commandZone} {
		task := projectTask(tasks[i+1], savedZone)
		if *task.ScheduledDate != acceptedDate {
			t.Fatalf("fixture projected to %s", *task.ScheduledDate)
		}
		state, err := json.Marshal(task)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = repository.InsertHistoricalEntry(ctx, tx, user, acceptedDate, task.ID, state, task.GroupID, savedZone); err != nil {
			t.Fatal(err)
		}
	}
	state := func(tx pgx.Tx) string {
		t.Helper()
		var got string
		// Ignore generated journal IDs. Keep every other persisted field,
		// including timestamps, before/after state, exceptions and revisions.
		if err := tx.QueryRow(ctx, `SELECT jsonb_build_array(
			(SELECT jsonb_agg(to_jsonb(t) ORDER BY id) FROM tasks t WHERE user_id=$1),
			(SELECT jsonb_agg(to_jsonb(e)-'id' ORDER BY task_id,kind) FROM task_events e WHERE user_id=$1),
			(SELECT jsonb_agg(to_jsonb(x) ORDER BY original_occurrence_date) FROM recurrence_exceptions x WHERE user_id=$1),
			(SELECT jsonb_agg(to_jsonb(s) ORDER BY date) FROM daily_snapshots s WHERE user_id=$1),
			(SELECT jsonb_agg(to_jsonb(p) ORDER BY date,task_id) FROM daily_plan_entries p WHERE user_id=$1)
		)::text`, user).Scan(&got); err != nil {
			t.Fatal(err)
		}
		return got
	}

	scalar, err := tx.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	revisions := make(map[string]int64, len(tasks))
	for _, task := range tasks {
		if err := DeleteTask(ctx, scalar, user, commandZone, at, task); err != nil {
			t.Fatal(err)
		}
		revisions[task.ID] = task.Revision + 1
	}
	wantDeleted := state(scalar)
	for _, task := range tasks {
		if _, err := RestoreTask(ctx, scalar, user, "UTC", task.ID, at.Add(time.Hour), revisions[task.ID]); err != nil {
			t.Fatal(err)
		}
	}
	wantRestored := state(scalar)
	if err = scalar.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	if err = deleteOccurrences(ctx, tx, user, commandZone, "deleted", at, tasks); err != nil {
		t.Fatal(err)
	}
	if state(tx) != wantDeleted {
		t.Fatal("batched deletion differed from scalar task, event, exception or snapshot state")
	}
	stale := maps.Clone(revisions)
	stale[tasks[2].ID]--
	var fault *Fault
	if _, err := restoreOccurrences(ctx, tx, user, "UTC", at.Add(time.Hour), stale); !errors.As(err, &fault) || fault.Code != "revision_conflict" {
		t.Fatalf("stale revision returned %v", err)
	}
	if state(tx) != wantDeleted {
		t.Fatal("stale revision changed task, event, exception or snapshot state")
	}
	if _, err = restoreOccurrences(ctx, tx, user, "UTC", at.Add(time.Hour), revisions); err != nil {
		t.Fatal(err)
	}
	if state(tx) != wantRestored {
		t.Fatal("batched restoration differed from scalar task, event, exception or snapshot state")
	}
}
