package services

import (
	"context"
	"encoding/json"
	"testing"
)

// Protected and deleted slots straddle the 500-row boundary. The second edit
// batch still has live tasks, so a skipped batch loses both edits and events.
func TestFollowingEditPreservesProtectedSlotsAcrossChunks(t *testing.T) {
	tx, user, now := rangeFixture(t, 0)
	ctx := context.Background()
	first := "2030-05-01"
	sr, err := CreateSeries(ctx, tx, user, "UTC", now, SeriesInput{Task: TaskInput{Title: "original", ScheduledDate: &first}, Cadence: "daily"})
	if err != nil {
		t.Fatal(err)
	}
	seed := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	seed(`INSERT INTO tasks(user_id,id,series_id,original_occurrence_date,scheduled_date,title,status,completed_at,deleted_at,created_at,updated_at)
		SELECT $1,gen_random_uuid(),$2,$3::date+i,$3::date+i,'original',
			CASE WHEN i=500 THEN 'complete' ELSE 'incomplete' END,
			CASE WHEN i=500 THEN $4::timestamptz END,CASE WHEN i=501 THEN $4::timestamptz END,$4,$4
		FROM generate_series(1,504) i`, user, sr.ID, first, now)
	seed(`INSERT INTO daily_snapshots(user_id,date,timezone,planned,completed,finalized_at)
		VALUES($1,$2::date+499,'UTC',1,0,$3)`, user, first, now)
	seed(`INSERT INTO daily_plan_entries(user_id,date,task_id,task_state)
		SELECT user_id,scheduled_date,id,'{"task":{"title":"frozen"}}'::jsonb FROM tasks
		WHERE user_id=$1 AND series_id=$2 AND scheduled_date=$3::date+499`, user, sr.ID, first)
	var id string
	if err = tx.QueryRow(ctx, `SELECT id::text FROM tasks WHERE user_id=$1 AND series_id=$2 AND original_occurrence_date=$3`, user, sr.ID, first).Scan(&id); err != nil {
		t.Fatal(err)
	}
	selected, err := GetTask(ctx, tx, user, id)
	if err != nil {
		t.Fatal(err)
	}
	input := selected.TaskInput
	input.Title = "edited"
	result, err := UpdateFollowing(ctx, tx, user, "UTC", now, selected, input, sr.Revision, map[string]json.RawMessage{"title": nil})
	if err != nil {
		t.Fatal(err)
	}
	var total, correct, edits, reparented int
	if err = tx.QueryRow(ctx, `SELECT count(*),count(*) FILTER (WHERE CASE
		WHEN original_occurrence_date BETWEEN $3::date+499 AND $3::date+501 THEN title='original' AND revision=2
		ELSE title='edited' AND revision=3 END)
		FROM tasks WHERE user_id=$1 AND series_id=$2`, user, result.SeriesID, first).Scan(&total, &correct); err != nil {
		t.Fatal(err)
	}
	if err = tx.QueryRow(ctx, `SELECT count(*) FILTER(WHERE kind='updated'),count(*) FILTER(WHERE kind='series_reparented')
		FROM task_events WHERE user_id=$1 AND after_state->>'seriesId'=$2`, user, *result.SeriesID).Scan(&edits, &reparented); err != nil {
		t.Fatal(err)
	}
	if total != 505 || correct != 505 || edits != 502 || reparented != 505 {
		t.Fatalf("tasks=%d correct states=%d updated events=%d reparented events=%d", total, correct, edits, reparented)
	}
}
