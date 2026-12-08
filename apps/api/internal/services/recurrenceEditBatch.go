package services

import (
	"context"
	"encoding/json"
	"slices"
	"time"

	"focuscalendar/internal/repository"

	"github.com/jackc/pgx/v5"
)

// Carry the validated local fields and the exact resolved instants together.
// before is projected in the series timezone and is never sent in the SQL input.
type occurrenceEdit struct {
	TaskInput
	ID       string     `json:"id"`
	StartAt  *time.Time `json:"startAt"`
	EndAt    *time.Time `json:"endAt"`
	before   Task
	restored bool
}

func prepareOccurrenceEdit(zone string, now time.Time, old Task, in TaskInput, endpoints ...*time.Time) (occurrenceEdit, error) {
	start, end, err := prepareTaskUpdate(&in, zone, now, old, endpoints...)
	if err != nil {
		return occurrenceEdit{}, err
	}
	// PostgreSQL rounds JSON timestamp input, whereas pgx's binary timestamp
	// encoder truncates to microseconds. Preserve the single-task write result.
	micros := func(t *time.Time) *time.Time {
		if t == nil {
			return nil
		}
		v := t.Truncate(time.Microsecond)
		return &v
	}
	in.Deadline = micros(in.Deadline)
	return occurrenceEdit{TaskInput: in, ID: old.ID, StartAt: micros(start), EndAt: micros(end), before: old}, nil
}

// The group supplied by the command has already been checked. An occurrence's
// own group, when retained, is protected by the composite task/group FK.
func saveOccurrenceEdits(ctx context.Context, tx pgx.Tx, user, seriesZone string, now time.Time, edits []occurrenceEdit, selected Task) (Task, error) {
	if len(edits) == 0 {
		return selected, nil
	}
	var accountZone string
	if err := tx.QueryRow(ctx, `SELECT timezone FROM settings WHERE user_id=$1`, user).Scan(&accountZone); err != nil {
		return Task{}, err
	}
	for chunk := range slices.Chunk(edits, 500) {
		raw, err := json.Marshal(chunk)
		if err != nil {
			return Task{}, err
		}
		rows, err := tx.Query(ctx, repository.ProjectTasks(`UPDATE tasks SET
			title=p->>'title',description=p->>'description',group_id=(p->>'groupId')::uuid,priority=p->>'priority',
			scheduled_date=(p->>'scheduledDate')::date,start_time=(p->>'startTime')::time,end_time=(p->>'endTime')::time,
			scheduled_end_date=(p->>'scheduledEndDate')::date,scheduled_start_at=(p->>'startAt')::timestamptz,
			scheduled_end_at=(p->>'endAt')::timestamptz,deadline=(p->>'deadline')::timestamptz,
			estimated_pomodoros=(p->>'estimatedPomodoros')::integer,focus_minutes=(p->>'focusMinutes')::integer,
			updated_at=$3,revision=revision+1
			FROM jsonb_array_elements($2::jsonb) AS patch(p)
			WHERE user_id=$1 AND id=(p->>'id')::uuid RETURNING tasks.*`), user, raw, now)
		if err != nil {
			return Task{}, err
		}
		updated, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (Task, error) { return repository.ScanTask(row) })
		if err != nil {
			return Task{}, err
		}
		byID := make(map[string]Task, len(updated))
		for _, t := range updated {
			byID[t.ID] = t
		}
		changes := make([]taskChange, 0, len(updated))
		var moved []string
		for _, edit := range chunk {
			after, ok := byID[edit.ID]
			if !ok {
				return Task{}, Conflict()
			}
			// Normalizing a previously excluded slot does not create a durable
			// move exception that would protect it on the next cadence change.
			if !edit.restored && !sameDate(edit.before.ScheduledDate, projectTask(after, seriesZone).ScheduledDate) {
				moved = append(moved, edit.ID)
			}
			changes = append(changes, taskChange{Before: &edit.before, After: after, Kind: "updated", Zone: accountZone, At: now, AdjustHistory: true})
			if edit.ID == selected.ID {
				selected = after
			}
		}
		if err = saveOccurrenceExceptions(ctx, tx, user, now, moved, "moved"); err != nil {
			return Task{}, err
		}
		if err = recordTaskChanges(ctx, tx, user, changes); err != nil {
			return Task{}, err
		}
	}
	return selected, nil
}

func saveOccurrenceExceptions(ctx context.Context, tx pgx.Tx, user string, now time.Time, ids []string, reason string) error {
	for chunk := range slices.Chunk(ids, 500) {
		_, err := tx.Exec(ctx, `INSERT INTO recurrence_exceptions(user_id,series_id,original_occurrence_date,task_id,reason,created_at)
			SELECT user_id,series_id,original_occurrence_date,id,$3,$4 FROM tasks
			WHERE user_id=$1 AND id=ANY($2::uuid[]) AND series_id IS NOT NULL
			ON CONFLICT(user_id,series_id,original_occurrence_date) DO UPDATE SET reason=EXCLUDED.reason`, user, chunk, reason, now)
		if err != nil {
			return err
		}
	}
	return nil
}
