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
	accountZone, err := repository.AccountTimezone(ctx, tx, user)
	if err != nil {
		return Task{}, err
	}
	for chunk := range slices.Chunk(edits, 500) {
		raw, err := json.Marshal(chunk)
		if err != nil {
			return Task{}, err
		}
		byID, err := repository.UpdateOccurrences(ctx, tx, user, raw, now)
		if err != nil {
			return Task{}, err
		}
		changes := make([]taskChange, 0, len(byID))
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
		err := repository.SaveOccurrenceExceptions(ctx, tx, user, chunk, reason, now)
		if err != nil {
			return err
		}
	}
	return nil
}
