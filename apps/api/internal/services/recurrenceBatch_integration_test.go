package services

import (
	"context"
	"encoding/json"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"
	"testing"
	"time"

	"github.com/google/uuid"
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

// A finalized May 5 in Tokyo can reopen between Tokyo and New York midnight.
// An explicit series bypasses only the snapshot guard.
func TestRecurrenceBatchGuardAcrossChunks(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	from := "2030-05-01"
	sr, err := CreateSeries(ctx, tx, user, "UTC", now, models.SeriesInput{Task: models.TaskInput{Title: "guards", Priority: "medium", ScheduledDate: &from}, Cadence: "daily"})
	if err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		`UPDATE tasks SET deleted_at=created_at WHERE user_id=$1 AND series_id=$2`,
		`INSERT INTO tasks(user_id,id,title,series_id,original_occurrence_date,scheduled_date,created_at,updated_at)
		 VALUES($1,gen_random_uuid(),'live',$2,'2030-05-04','2030-05-04',now(),now())`,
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
	tokyoMidnight := time.Date(2030, 5, 5, 15, 0, 0, 0, time.UTC)
	beforeTokyoMidnight := tokyoMidnight.Add(-time.Microsecond)
	newYorkMidnight := time.Date(2030, 5, 6, 4, 0, 0, 0, time.UTC)
	examples := []struct {
		name, original, date string
		start                *time.Time
		ordinary, explicit   bool
	}{
		{"deleted occurrence", from, from, nil, true, true},
		{"available", "2030-05-02", "2030-05-02", nil, false, false},
		{"exception", "2030-05-03", "2030-05-03", nil, true, true},
		{"finalized all-day", "2030-05-05", "2030-05-05", nil, true, false},
		{"before reopening", "2030-05-06", "2030-05-05", &beforeTokyoMidnight, true, false},
		{"reopening includes Tokyo midnight", "2030-05-06", "2030-05-05", &tokyoMidnight, false, false},
		{"reopening excludes New York midnight", "2030-05-06", "2030-05-05", &newYorkMidnight, true, false},
		{"before cutoff", "2030-05-09", "2030-05-09", nil, false, false},
		{"at cutoff", "2030-05-10", "2030-05-10", nil, true, true},
		{"after cutoff", "2030-05-11", "2030-05-11", nil, true, true},
		{"live occurrence", "2030-05-04", "2030-05-04", nil, true, true},
	}
	slots := make([]repository.OccurrenceSlot, 501)
	for i := range slots {
		example := examples[i%len(examples)]
		slots[i] = repository.OccurrenceSlot{SeriesID: sr.ID, Original: example.original, Date: example.date, StartAt: example.start}
	}
	for _, explicit := range []string{"", sr.ID} {
		measured := diagnostics.WithRequest(ctx, "")
		measured, finish := diagnostics.StartStage(measured, diagnostics.PlanningMaterialize)
		actual, err := repository.OccurrencesMaterialized(measured, tx, user, slots, explicit, "America/New_York")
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
		for i, got := range actual {
			example := examples[i%len(examples)]
			want := example.ordinary
			if explicit == sr.ID {
				want = example.explicit
			}
			if got != want {
				t.Fatalf("slot %d (%s) explicit=%q got=%v want=%v", i, example.name, explicit, got, want)
			}
		}
	}
	empty, err := repository.OccurrencesMaterialized(ctx, tx, user, nil, "", "UTC")
	if err != nil || len(empty) != 0 {
		t.Fatalf("empty: %v %v", empty, err)
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := repository.OccurrencesMaterialized(canceled, tx, user, slots, "", "UTC"); err == nil {
		t.Fatal("cancellation ignored")
	}
}

// The explicit series can create a finalized snapshot in the middle of a
// multi-series range. Only series evaluated after that creation see its guard.
func TestMaterializePreservesExplicitSnapshotOrdering(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	from, to := "2030-03-05", "2030-03-06"
	template, err := json.Marshal(models.TaskInput{Title: "past", Priority: "medium", ScheduledDate: &from})
	if err != nil {
		t.Fatal(err)
	}
	for range 3 {
		if _, err := repository.InsertSeries(ctx, tx, user, uuid.NewString(), template, nil, &from, "daily", 1, nil, nil, nil, now, "UTC"); err != nil {
			t.Fatal(err)
		}
	}
	series, err := repository.ListMaterializableSeries(ctx, tx, user, localdate.Add(from, -2), localdate.Add(to, 2))
	if err != nil || len(series) != 3 {
		t.Fatalf("series=%d err=%v", len(series), err)
	}
	if err := Materialize(ctx, tx, user, "UTC", from, to, now, series[1].ID); err != nil {
		t.Fatal(err)
	}
	for i, sr := range series {
		var created, adjusted bool
		err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM tasks WHERE user_id=$1 AND series_id=$2),
			EXISTS(SELECT 1 FROM daily_plan_entries WHERE user_id=$1 AND task_state->'task'->>'seriesId'=$2::text)`, user, sr.ID).Scan(&created, &adjusted)
		if err != nil || created != (i <= 1) || adjusted != (i == 1) {
			t.Fatalf("series %d: created=%v adjusted=%v err=%v", i, created, adjusted, err)
		}
	}
}
