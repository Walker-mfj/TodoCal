package services

import (
	"context"
	"errors"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
	"time"
)

// Frozen pre-batching implementation for behavioral parity tests; not routine benchmarks.
func legacyDayReport(ctx context.Context, tx pgx.Tx, user, zone, date string, now time.Time) (Day, error) {
	out := Day{Date: date, Timezone: zone, Entries: []Entry{}}
	e := repository.ReadSnapshotSummary(ctx, tx, user, date, &out)
	if e == nil {
		out.Finalized = true
		out.Entries, e = repository.ListSnapshotEntries(ctx, tx, user, date)
		if e != nil {
			return out, e
		}
		// Sessions evolve independently from the saved daily plan. Keep the
		// snapshot's planned content while exposing current focus and revision.
		for i := range out.Entries {
			current, err := GetTask(ctx, tx, user, out.Entries[i].Task.ID)
			if err != nil {
				var fault *Fault
				if errors.As(err, &fault) && fault.Code == "not_found" {
					continue
				}
				return out, err
			}
			if out.Entries[i].Task.Status == "complete" {
				out.Entries[i].Task.CompletedAt = current.CompletedAt
			}
			out.Entries[i].Task.ActualFocusSeconds = current.ActualFocusSeconds
			out.Entries[i].Task.FocusProgress = current.FocusProgress
			out.Entries[i].Task.RecurrenceCadence = current.RecurrenceCadence
			out.Entries[i].Task.RecurrenceIntervalDays = current.RecurrenceIntervalDays
			out.Entries[i].Task.Revision = current.Revision
		}
		// A backward zone change can reopen a date with an accepted plan.
		// Unattributed tasks supplement that plan without replacing its entries.
		loc, err := time.LoadLocation(zone)
		if err != nil {
			return out, err
		}
		if date >= now.In(loc).Format("2006-01-02") {
			live, err := liveEntries(ctx, tx, user, date)
			if err != nil {
				return out, err
			}
			saved := map[string]bool{}
			for _, entry := range out.Entries {
				saved[entry.Task.ID] = true
			}
			for _, entry := range live {
				if saved[entry.Task.ID] {
					continue
				}
				entry.Timezone, entry.Live = zone, true
				out.Entries = append(out.Entries, entry)
				out.Planned++
				if entry.Task.Status == "complete" {
					out.Completed++
				}
			}
		}
		out.Percentage = percentage(out.Planned, out.Completed)
		return out, nil
	}
	if !errors.Is(e, pgx.ErrNoRows) {
		return out, e
	}
	loc, e := time.LoadLocation(zone)
	if e != nil {
		return out, e
	}
	today := now.In(loc).Format("2006-01-02")
	if date < today {
		out.Finalized = true
		return out, nil
	}
	out.Entries, e = liveEntries(ctx, tx, user, date)
	if e != nil {
		return out, e
	}
	out.Planned = len(out.Entries)
	for _, entry := range out.Entries {
		if entry.Task.Status == "complete" {
			out.Completed++
		}
	}
	if date == today {
		out.Percentage = percentage(out.Planned, out.Completed)
	}
	return out, nil
}
