package services

import (
	"context"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"
	"testing"
	"time"
)

func TestRecurrenceBatchBoundsRepeatedMaterialization(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	from := "2030-05-01"
	to := localdate.Add(from, 93)
	sr, err := CreateSeries(ctx, tx, user, "UTC", now, models.SeriesInput{Task: models.TaskInput{Title: "batch", Priority: "medium", ScheduledDate: &from}, Cadence: "daily"})
	if err != nil {
		t.Fatal(err)
	}
	if err = Materialize(ctx, tx, user, "UTC", from, to, now); err != nil {
		t.Fatal(err)
	}
	measured := diagnostics.WithRequest(ctx, "")
	if err = Materialize(measured, tx, user, "UTC", from, to, now); err != nil {
		t.Fatal(err)
	}
	var tasks, events int
	if err = tx.QueryRow(ctx, `SELECT (SELECT count(*) FROM tasks WHERE user_id=$1 AND series_id=$2),(SELECT count(*) FROM task_events e JOIN tasks t ON t.user_id=e.user_id AND t.id=e.task_id WHERE t.user_id=$1 AND t.series_id=$2)`, user, sr.ID).Scan(&tasks, &events); err != nil {
		t.Fatal(err)
	}
	if tasks != 93 || events != 93 {
		t.Fatalf("tasks=%d events=%d", tasks, events)
	}
	if queries := diagnostics.StageSummary(measured)[string(diagnostics.PlanningMaterialize)].Queries; queries > 2 {
		t.Fatalf("repeated 93-day materialization needs <=2 queries, got %d", queries)
	}
}

// Compare the frozen scalar guard over occupied/deleted slots, durable
// exceptions, inclusive cutoffs, snapshots and cross-zone reopened boundaries.
func TestRecurrenceBatchGuardMatchesScalar(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	from := "2030-05-01"
	sr, err := CreateSeries(ctx, tx, user, "UTC", now, models.SeriesInput{Task: models.TaskInput{Title: "guards", Priority: "medium", ScheduledDate: &from}, Cadence: "daily"})
	if err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		`UPDATE tasks SET deleted_at=created_at WHERE user_id=$1 AND series_id=$2`,
		`UPDATE recurrence_series SET original_cutoff='2030-05-10' WHERE user_id=$1 AND id=$2`,
		`INSERT INTO recurrence_exceptions(user_id,series_id,original_occurrence_date,reason,created_at) VALUES($1,$2,'2030-05-03','invalid_local_time',now())`,
	} {
		if _, err = tx.Exec(ctx, sql, user, sr.ID); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = repository.EnsureSnapshot(ctx, tx, user, "2030-05-05", "Asia/Tokyo", now); err != nil {
		t.Fatal(err)
	}
	late := time.Date(2030, 5, 6, 1, 0, 0, 0, time.UTC)
	examples := []repository.OccurrenceSlot{
		{Original: "2030-05-01", Date: "2030-05-01"},
		{Original: "2030-05-02", Date: "2030-05-02"},
		{Original: "2030-05-03", Date: "2030-05-03"},
		{Original: "2030-05-05", Date: "2030-05-05"},
		{Original: "2030-05-06", Date: "2030-05-05", StartAt: &late},
		{Original: "2030-05-10", Date: "2030-05-10"},
	}
	for _, explicit := range []string{"", sr.ID} {
		slots := make([]repository.OccurrenceSlot, 501)
		for i := range slots {
			slots[i] = examples[i%len(examples)]
		}
		measured := diagnostics.WithRequest(ctx, "")
		measured, finish := diagnostics.StartStage(measured, diagnostics.PlanningMaterialize)
		actual, err := repository.OccurrencesMaterialized(measured, tx, user, sr.ID, slots, explicit, "America/New_York")
		finish()
		if err != nil {
			t.Fatal(err)
		}
		if len(actual) != len(slots) {
			t.Fatal("lost slots")
		}
		if q := diagnostics.StageSummary(measured)[string(diagnostics.PlanningMaterialize)].Queries; q != 2 {
			t.Fatalf("501 slots: queries=%d", q)
		}
		for i, slot := range examples {
			var want bool
			if err := repository.OccurrenceIsMaterialized(ctx, tx, user, sr.ID, slot.Original, slot.Date, explicit, slot.StartAt, "America/New_York", &want); err != nil {
				t.Fatal(err)
			}
			for j := i; j < len(actual); j += len(examples) {
				if actual[j] != want {
					t.Fatalf("slot %d explicit=%q got=%v want=%v", j, explicit, actual[j], want)
				}
			}
		}
	}
	empty, err := repository.OccurrencesMaterialized(ctx, tx, user, sr.ID, nil, "", "UTC")
	if err != nil || len(empty) != 0 {
		t.Fatalf("empty: %v %v", empty, err)
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := repository.OccurrencesMaterialized(canceled, tx, user, sr.ID, examples, "", "UTC"); err == nil {
		t.Fatal("cancellation ignored")
	}
}
