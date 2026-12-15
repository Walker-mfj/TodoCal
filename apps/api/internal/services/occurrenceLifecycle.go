package services

import (
	"context"
	"slices"
	"time"

	"focuscalendar/internal/repository"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func deleteOccurrences(ctx context.Context, tx pgx.Tx, user, zone, kind string, now time.Time, tasks []Task) error {
	for chunk := range slices.Chunk(tasks, 500) {
		ids := make([]string, 0, len(chunk))
		changes := make([]taskChange, 0, len(chunk))
		for _, before := range chunk {
			after := before
			after.DeletedAt = &now
			after.UpdatedAt = now
			after.Revision++
			ids = append(ids, before.ID)
			changes = append(changes, taskChange{Before: &before, After: after, Kind: kind, Zone: zone, At: now, AdjustHistory: true})
		}
		if err := repository.DeleteOccurrences(ctx, tx, user, ids, kind, now); err != nil {
			return err
		}
		if err := recordTaskChanges(ctx, tx, user, changes); err != nil {
			return err
		}
	}
	return nil
}

func restoreOccurrences(ctx context.Context, tx pgx.Tx, user, zone string, now time.Time, revisions map[string]int64) (map[string]Task, error) {
	return restoreGroup(ctx, tx, user, zone, now, revisions, nil)
}

// Automatic rule reconciliation is independent of user-initiated restore expiry.
func restoreGroup(ctx context.Context, tx pgx.Tx, user, zone string, now time.Time, revisions map[string]int64, start *time.Time) (map[string]Task, error) {
	ids := make([]string, 0, len(revisions))
	expected := make(map[string]int64, len(revisions))
	for key, revision := range revisions {
		id, err := uuid.Parse(key)
		if err != nil {
			return nil, Conflict()
		}
		canonical := id.String()
		if _, duplicate := expected[canonical]; duplicate {
			return nil, Conflict()
		}
		expected[canonical] = revision
		ids = append(ids, canonical)
	}
	before := make(map[string]Task, len(ids))
	// Validate the complete undo before the first write, even across chunk boundaries.
	for chunk := range slices.Chunk(ids, 500) {
		tasks, err := repository.DeletedOccurrences(ctx, tx, user, chunk)
		if err != nil {
			return nil, err
		}
		if len(tasks) != len(chunk) {
			return nil, Conflict()
		}
		for _, task := range tasks {
			rev, ok := expected[task.ID]
			if !ok || rev != task.Revision || (start != nil && !now.Before(RestoreDeadline(*task.DeletedAt, *start))) {
				return nil, Conflict()
			}
			before[task.ID] = task
		}
	}
	restored := make(map[string]Task, len(before))
	for chunk := range slices.Chunk(ids, 500) {
		tasks, err := repository.RestoreOccurrences(ctx, tx, user, chunk, now)
		if err != nil {
			return nil, err
		}
		if len(tasks) != len(chunk) {
			return nil, Conflict()
		}
		changes := make([]taskChange, 0, len(tasks))
		for _, after := range tasks {
			old := before[after.ID]
			restored[after.ID] = after
			changes = append(changes, taskChange{Before: &old, After: after, Kind: "restored", Zone: zone, At: now, AdjustHistory: true})
		}
		if err := recordTaskChanges(ctx, tx, user, changes); err != nil {
			return nil, err
		}
	}
	return restored, nil
}
