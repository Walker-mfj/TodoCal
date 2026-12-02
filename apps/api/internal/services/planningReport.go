package services

import (
	"context"
	"errors"
	"math"
	"time"

	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"

	"github.com/jackc/pgx/v5"
)

type Entry = models.Entry

type Day = models.Day

func percentage(planned, completed int) *float64 {
	if planned == 0 {
		return nil
	}
	v := math.Round(float64(completed)*1000/float64(planned)) / 10
	if completed < planned && v >= 100 {
		v = 99.9
	}
	return &v
}

func enrich(ctx context.Context, tx pgx.Tx, user string, t Task) (Entry, error) {
	entry := Entry{Task: t}
	if t.GroupID == nil {
		return entry, nil
	}
	e := repository.ReadGroupPresentation(ctx, tx, user, t.GroupID, &entry.GroupName, &entry.GroupColor)
	if errors.Is(e, pgx.ErrNoRows) {
		e = nil
	}
	return entry, e
}

func liveEntries(ctx context.Context, tx pgx.Tx, user, date string) ([]Entry, error) {
	list, e := repository.ListScheduledTasks(ctx, tx, user, date)
	if e != nil {
		return nil, e
	}
	entries := []Entry{}
	for _, t := range list {
		v, err := enrich(ctx, tx, user, t)
		if err != nil {
			return nil, err
		}
		entries = append(entries, v)
	}
	return entries, nil
}

func DayReport(ctx context.Context, tx pgx.Tx, user, zone, date string, now time.Time) (Day, error) {
	reports, err := LoadDayReports(ctx, tx, user, zone, []string{date}, now)
	if err != nil {
		return Day{}, err
	}
	return reports[date], nil
}

// DayAt reconstructs a partial historical comparison without changing its snapshot.
func DayAt(ctx context.Context, tx pgx.Tx, user, zone, date string, cutoff time.Time) (Day, error) {
	out := Day{Date: date, Timezone: zone, Finalized: true, Entries: []Entry{}}
	states, e := repository.ListComparisonTaskStates(ctx, tx, user, date, zone, cutoff.Add(time.Microsecond))
	if e != nil {
		return out, e
	}
	out.Planned = len(states)
	for _, state := range states {
		entry, err := enrich(ctx, tx, user, projectTask(state.Task, state.Timezone))
		if err != nil {
			return out, err
		}
		entry.Timezone = state.Timezone
		out.Entries = append(out.Entries, entry)
		if entry.Task.Status == "complete" {
			out.Completed++
		}
	}
	out.Percentage = percentage(out.Planned, out.Completed)
	return out, nil
}
