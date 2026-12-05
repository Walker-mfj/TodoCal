package services

import (
	"context"
	"time"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func Materialize(ctx context.Context, tx pgx.Tx, user, zone, from, to string, now time.Time, explicitSeries ...string) error {
	return materializeSelected(ctx, tx, user, zone, from, to, now, "", explicitSeries...)
}

// selected restricts the scheduler batch; explicitSeries retains the separate
// user-command permission to materialize against a finalized snapshot.
func materializeSelected(ctx context.Context, tx pgx.Tx, user, zone, from, to string, now time.Time, selected string, explicitSeries ...string) error {
	ctx, finish := diagnostics.StartStage(ctx, diagnostics.PlanningMaterialize)
	defer finish()
	explicit := ""
	if len(explicitSeries) > 0 {
		explicit = explicitSeries[0]
	}
	if _, e := localdate.Parse(from); e != nil {
		return Invalid("Invalid range start")
	}
	if _, e := localdate.Parse(to); e != nil {
		return Invalid("Invalid range end")
	}
	if n := localdate.Days(from, to); n < 1 || n > 93 {
		return Invalid("Calendar range must be 1–93 days")
	}
	loc, e := time.LoadLocation(zone)
	if e != nil {
		return e
	}
	all, e := repository.ListMaterializableSeries(ctx, tx, user, localdate.Add(from, -2), localdate.Add(to, 2), selected)
	if e != nil {
		return e
	}
	for _, sr := range all {
		seriesLoc, err := time.LoadLocation(sr.Timezone)
		if err != nil {
			return err
		}
		seriesFrom, seriesTo := from, to
		if sr.Timezone != zone {
			seriesFrom, seriesTo = localdate.Add(from, -2), localdate.Add(to, 2)
		}
		// Reminder horizons only need future starts, not overlapping past starts.
		if selected == "" {
			seriesFrom = localdate.Add(seriesFrom, -sr.EndOffset)
		}
		if first := localdate.Add(*sr.Task.ScheduledDate, sr.ScheduleOffset); seriesFrom < first {
			seriesFrom = first
		}
		anchor := localdate.Add(*sr.Task.ScheduledDate, sr.ScheduleOffset)
		if remainder := localdate.Days(anchor, seriesFrom) % sr.IntervalDays; remainder != 0 {
			seriesFrom = localdate.Add(seriesFrom, sr.IntervalDays-remainder)
		}
		pending := make([]materializationSlot, 0, min(500, max(0, localdate.Days(seriesFrom, seriesTo)/sr.IntervalDays+1)))
		flush := func() error {
			err := materializeSlots(ctx, tx, user, zone, sr, pending, explicit, loc, now)
			pending = pending[:0]
			return err
		}
		for date := seriesFrom; date < seriesTo; date = localdate.Add(date, sr.IntervalDays) {
			original := localdate.Add(date, -sr.ScheduleOffset)
			if original < *sr.Task.ScheduledDate || (sr.EndDate != nil && original > *sr.EndDate) || (sr.StoppedAfter != nil && date > *sr.StoppedAfter) || localdate.Days(*sr.Task.ScheduledDate, original)%sr.IntervalDays != 0 {
				continue
			}
			in := sr.Task
			in.ScheduledDate = &date
			if in.StartTime != nil {
				endDate := localdate.Add(date, sr.EndOffset)
				in.ScheduledEndDate = &endDate
			}
			startAt, endAt, resolveErr := taskInstants(in, sr.Timezone, nil)
			invalid := resolveErr != nil
			if sr.Offset != nil {
				instant, err := localdate.Instant(localdate.Add(date, *sr.Offset), *sr.DeadlineTime, seriesLoc)
				if err != nil {
					invalid = true
				} else {
					v := instant.UTC()
					in.Deadline = &v
				}
			}
			reportDate := date
			if startAt != nil {
				reportDate = startAt.In(loc).Format("2006-01-02")
			}
			pending = append(pending, materializationSlot{OccurrenceSlot: repository.OccurrenceSlot{Original: original, Date: reportDate, StartAt: startAt}, input: in, endAt: endAt, invalid: invalid})
			if len(pending) == 500 {
				if err := flush(); err != nil {
					return err
				}
			}
		}
		if err := flush(); err != nil {
			return err
		}
	}
	return nil
}

type materializationSlot struct {
	repository.OccurrenceSlot
	input   models.TaskInput
	endAt   *time.Time
	invalid bool
}

func materializeSlots(ctx context.Context, tx pgx.Tx, user, zone string, sr Series, pending []materializationSlot, explicit string, loc *time.Location, now time.Time) error {
	slots := make([]repository.OccurrenceSlot, len(pending))
	for i, slot := range pending {
		slots[i] = slot.OccurrenceSlot
	}
	exists, err := repository.OccurrencesMaterialized(ctx, tx, user, sr.ID, slots, explicit, zone)
	if err != nil {
		return err
	}
	for i, slot := range pending {
		// Suppression precedes invalid-time recording, including transferred slots.
		if exists[i] {
			continue
		}
		if slot.invalid {
			if _, err := repository.InsertInvalidTimeException(ctx, tx, user, sr.ID, slot.Original, now); err != nil {
				return err
			}
			continue
		}
		effective := now
		if start := localdate.Boundary(slot.Date, loc).UTC(); effective.After(start) {
			effective = start
		}
		if effective.Before(sr.CreatedAt) {
			effective = sr.CreatedAt
		}
		in := slot.input
		t, err := repository.InsertOccurrence(ctx, tx, user, uuid.NewString(), in.Title, in.Description, in.GroupID, in.Priority, *in.ScheduledDate, in.StartTime, in.EndTime, in.Deadline, in.EstimatedPomodoros, effective, sr.ID, slot.Original, in.FocusMinutes, in.ScheduledEndDate, slot.StartAt, slot.endAt)
		if err != nil {
			return err
		}
		if err = recordTaskEvent(ctx, tx, user, zone, "created", effective, nil, t, explicit == sr.ID); err != nil {
			return err
		}
	}
	return nil
}
