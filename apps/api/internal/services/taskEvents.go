package services

import (
	"context"
	"errors"
	"time"

	"focuscalendar/internal/repository"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func Event(ctx context.Context, tx pgx.Tx, user, zone, kind string, now time.Time, before *Task, after Task) error {
	return recordTaskEvent(ctx, tx, user, zone, kind, now, before, after, true)
}

// Automatic lazy materialization only journals the occurrence. Settlement must
// collect the complete day's states before creating its snapshot.
func recordTaskEvent(ctx context.Context, tx pgx.Tx, user, zone, kind string, now time.Time, before *Task, after Task, adjustHistory bool) error {
	var attribution map[string]string
	var attributionErr error
	if kind == "deleted" {
		attribution, attributionErr = repository.DeletionAttribution(ctx, tx, user, after.ID)
	} else if kind == "restored" && before != nil && sameScheduledStart(*before, after) {
		attribution, attributionErr = restoredAttribution(ctx, tx, user, *before)
	}
	if attributionErr != nil {
		return attributionErr
	}
	if before != nil {
		savedZone, savedDate, e := repository.LatestPlanAttribution(ctx, tx, user, after.ID)
		if e != nil && !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		if e == nil {
			projected := projectTask(after, savedZone)
			if sameScheduledStart(*before, after) || (projected.ScheduledDate != nil && *projected.ScheduledDate == savedDate) {
				zone = savedZone
			}
		} else if before.DeletedAt != nil && sameScheduledStart(*before, after) {
			// A deletion removed its plan entry, but the journal still records
			// that entry's original zone for a later restore.
			savedZone, e = repository.LatestDeletionZone(ctx, tx, user, after.ID)
			if e != nil && !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
			if e == nil {
				zone = savedZone
			}
		}
	}
	after = projectTask(after, zone)
	if before != nil {
		projected := projectTask(*before, zone)
		before = &projected
	}
	change := taskChange{Before: before, After: after, Kind: kind, At: now, Zone: zone, AdjustHistory: adjustHistory}
	event, err := change.eventRow(attribution)
	if err != nil {
		return err
	}
	_, err = repository.InsertTaskEvent(ctx, tx, user, uuid.NewString(), after.ID, kind, now, event.Date, zone, event.Before, event.After, event.Historical)
	if err != nil {
		return err
	}
	if !adjustHistory || kind == "group_cleared" || kind == "series_reparented" {
		return nil
	}
	return refreshHistorical(ctx, tx, user, zone, now, before, after, attribution)
}

func Exception(ctx context.Context, tx pgx.Tx, user string, t Task, reason string, now time.Time) error {
	if t.SeriesID == nil {
		return nil
	}
	_, e := repository.UpsertRecurrenceException(ctx, tx, user, t.SeriesID, t.OriginalOccurrenceDate, t.ID, reason, now)
	return e
}
