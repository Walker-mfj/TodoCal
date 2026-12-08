package services

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"testing"
	"time"

	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Two occurrences were accepted into the same snapshot from different zones.
// The other two have no saved provenance, one past and one future at deletion.
func TestOccurrenceLifecyclePreservesHistoryOnDeleteAndRestore(t *testing.T) {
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
	if err = repository.InsertSettlementHeaders(ctx, tx, user, "Europe/Paris", created, []string{acceptedDate}, []int{2}, []int{1}, false); err != nil {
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
	revisions := make(map[string]int64, len(tasks))
	for _, task := range tasks {
		revisions[task.ID] = task.Revision + 1
	}
	if err = deleteOccurrences(ctx, tx, user, commandZone, "deleted", at, tasks); err != nil {
		t.Fatal(err)
	}

	type header struct {
		Date, Zone                   string
		Planned, Completed, Revision int
	}
	const headers = `SELECT date::text,timezone,planned,completed,revision FROM daily_snapshots WHERE user_id=$1 ORDER BY date`
	assertDeleted := func() {
		t.Helper()
		assertLifecycleRows(t, tx, headers, []header{
			{first, commandZone, 0, 0, 2}, {acceptedDate, "Europe/Paris", 0, 0, 3},
		}, user)
		var deleted, exceptions, entries, undoEvents int
		if err := tx.QueryRow(ctx, `SELECT
			(SELECT count(*) FROM tasks WHERE user_id=$1 AND deleted_at=$2 AND updated_at=$2),
			(SELECT count(*) FROM recurrence_exceptions x JOIN tasks t ON (t.user_id,t.id)=(x.user_id,x.task_id)
			  WHERE x.user_id=$1 AND x.reason='deleted' AND x.created_at=$2 AND x.series_id=t.series_id AND x.original_occurrence_date=t.original_occurrence_date),
			(SELECT count(*) FROM daily_plan_entries WHERE user_id=$1),
			(SELECT count(*) FROM task_events WHERE user_id=$1 AND kind='restored')`,
			user, at).Scan(&deleted, &exceptions, &entries, &undoEvents); err != nil {
			t.Fatal(err)
		}
		if deleted != 4 || exceptions != 4 || entries != 0 || undoEvents != 0 {
			t.Fatalf("deleted=%d exceptions=%d entries=%d restored events=%d", deleted, exceptions, entries, undoEvents)
		}
	}
	assertDeleted()
	checkLifecycleEvents(t, tx, user, tasks, "deleted", at)
	stale := maps.Clone(revisions)
	stale[tasks[2].ID]--
	var fault *Fault
	if _, err := restoreOccurrences(ctx, tx, user, "UTC", at.Add(time.Hour), stale); !errors.As(err, &fault) || fault.Code != "revision_conflict" {
		t.Fatalf("stale revision returned %v", err)
	}
	assertDeleted()
	checkLifecycleEvents(t, tx, user, tasks, "deleted", at)
	restoredAt := at.Add(time.Hour)
	restored, err := restoreOccurrences(ctx, tx, user, "UTC", restoredAt, revisions)
	if err != nil {
		t.Fatal(err)
	}
	for _, original := range tasks {
		got := restored[original.ID]
		if got.ID != original.ID || got.Status != original.Status || got.Revision != original.Revision+2 ||
			got.DeletedAt != nil || got.UpdatedAt.UnixMicro() != restoredAt.UnixMicro() {
			t.Fatalf("restored occurrence %s: %+v", original.ID, got)
		}
	}
	var exceptions int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM recurrence_exceptions WHERE user_id=$1`, user).Scan(&exceptions); err != nil || exceptions != 0 {
		t.Fatalf("remaining exceptions=%d err=%v", exceptions, err)
	}
	checkLifecycleEvents(t, tx, user, tasks, "restored", restoredAt)
	assertLifecycleRows(t, tx, headers, []header{
		{first, commandZone, 1, 0, 3}, {acceptedDate, "Europe/Paris", 2, 1, 5},
	}, user)
	type entry struct {
		ID, Date, Zone, Start, Status, Group, Color string
		Revision                                    int64
	}
	assertLifecycleRows(t, tx, `SELECT task_id::text,date::text,task_state->>'timezone',task_state->'task'->>'startTime',
		task_state->'task'->>'status',task_state->>'groupName',task_state->>'groupColor',(task_state->'task'->>'revision')::bigint
		FROM daily_plan_entries WHERE user_id=$1 ORDER BY task_state->'task'->>'originalOccurrenceDate'`, []entry{
		{tasks[0].ID, first, commandZone, "13:00", "incomplete", "shared", "#112233", 3},
		{tasks[1].ID, acceptedDate, "Asia/Tokyo", "05:00", "complete", "shared", "#112233", 4},
		{tasks[2].ID, acceptedDate, commandZone, "13:00", "incomplete", "shared", "#112233", 3},
	}, user)
}

func checkLifecycleEvents(t *testing.T, tx pgx.Tx, user string, tasks []Task, kind string, at time.Time) {
	t.Helper()
	type event struct {
		ID, Zone, Date, Start, Attribution string
		Historical, WasDeleted, IsDeleted  bool
		BeforeRevision, AfterRevision      int64
	}
	const la = "America/Los_Angeles"
	want := []event{
		{tasks[0].ID, la, "2030-03-21", "13:00", "", true, false, true, 1, 2},
		{tasks[1].ID, "Asia/Tokyo", "2030-03-22", "05:00", "Asia/Tokyo", true, false, true, 2, 3},
		{tasks[2].ID, la, "2030-03-21", "13:00", la, true, false, true, 1, 2},
		{tasks[3].ID, la, "2030-03-21", "13:00", "", false, false, true, 1, 2},
	}
	if kind == "restored" {
		for i := range want {
			want[i].BeforeRevision++
			want[i].AfterRevision++
			want[i].WasDeleted, want[i].IsDeleted = true, false
		}
	}
	assertLifecycleRows(t, tx, `SELECT task_id::text,timezone,local_date::text,after_state->>'startTime',
		COALESCE(after_state->'historicalAttribution'->>'2030-03-21',''),historical_adjustment,
		before_state->>'deletedAt' IS NOT NULL,after_state->>'deletedAt' IS NOT NULL,
		(before_state->>'revision')::bigint,(after_state->>'revision')::bigint
		FROM task_events WHERE user_id=$1 AND kind=$2 AND occurred_at=$3 ORDER BY after_state->>'originalOccurrenceDate'`, want, user, kind, at)
}

func assertLifecycleRows[T comparable](t *testing.T, tx pgx.Tx, sql string, want []T, args ...any) {
	t.Helper()
	rows, err := tx.Query(t.Context(), sql, args...)
	if err != nil {
		t.Fatal(err)
	}
	got, err := pgx.CollectRows(rows, pgx.RowToStructByPos[T])
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("got %+v\nwant %+v", got, want)
	}
}
