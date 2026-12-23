package services

import (
	"context"
	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"slices"
	"time"
)

// LoadDayReports loads saved and live entries for the requested dates in one transaction.
func LoadDayReports(ctx context.Context, tx pgx.Tx, user, zone string, dates []string, now time.Time) (map[string]Day, error) {
	return loadDayReports(ctx, tx, user, zone, dates, now, nil)
}

// For a compact calendar the range query already returned all live events.
// Count starts only (an overnight event can overlap from an earlier day).
// Saved days still need the full merge, including reopened live entries.
type dayCounts struct{ planned, completed int }

func loadDayReports(ctx context.Context, tx pgx.Tx, user, zone string, dates []string, now time.Time, summaries map[string]dayCounts) (map[string]Day, error) {
	ctx, finish := diagnostics.StartStage(ctx, diagnostics.CalendarLoadDays)
	defer finish()
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return nil, err
	}
	today := now.In(loc).Format("2006-01-02")
	dates = slices.Clone(dates)
	slices.Sort(dates)
	dates = slices.Compact(dates)
	for _, date := range dates {
		if _, err := localdate.Parse(date); err != nil {
			return nil, Invalid("Invalid report date")
		}
	}
	reports := make(map[string]Day, len(dates))
	for chunk := range slices.Chunk(dates, 500) {
		snapshots, err := repository.ListSnapshotSummaries(ctx, tx, user, chunk)
		if err != nil {
			return nil, err
		}
		finalized := []string{}
		liveDates := []string{}
		for _, date := range chunk {
			if _, ok := snapshots[date]; ok {
				finalized = append(finalized, date)
			} else if _, ok := summaries[date]; ok {
				continue
			}
			if date >= today {
				liveDates = append(liveDates, date)
			}
		}
		entries := map[string][]Entry{}
		if len(finalized) > 0 {
			entries, err = repository.ListDateSnapshotEntries(ctx, tx, user, finalized)
			if err != nil {
				return nil, err
			}
		}
		ids := []string{}
		for _, date := range finalized {
			for _, entry := range entries[date] {
				if id, err := uuid.Parse(entry.Task.ID); err == nil {
					ids = append(ids, id.String())
				}
			}
		}
		slices.Sort(ids)
		ids = slices.Compact(ids)
		current := make(map[string]Task, len(ids))
		for part := range slices.Chunk(ids, 500) {
			tasks, err := repository.ListCurrentTasks(ctx, tx, user, part)
			if err != nil {
				return nil, err
			}
			for _, task := range tasks {
				current[task.ID] = task
			}
		}
		live := map[string][]Entry{}
		if len(liveDates) > 0 {
			tasks, err := repository.ListDateScheduledTasks(ctx, tx, user, liveDates)
			if err != nil {
				return nil, err
			}
			groupIDs := []string{}
			for _, task := range tasks {
				if task.GroupID != nil {
					groupIDs = append(groupIDs, *task.GroupID)
				}
			}
			slices.Sort(groupIDs)
			groupIDs = slices.Compact(groupIDs)
			groups := map[string]models.Group{}
			for part := range slices.Chunk(groupIDs, 500) {
				list, err := repository.ListGroupPresentations(ctx, tx, user, part)
				if err != nil {
					return nil, err
				}
				for _, group := range list {
					groups[group.ID] = group
				}
			}
			for _, task := range tasks {
				entry := Entry{Task: task}
				if task.GroupID != nil {
					if group, ok := groups[*task.GroupID]; ok {
						entry.GroupName = &group.Name
						entry.GroupColor = &group.Color
					}
				}
				if task.ScheduledDate != nil {
					date := *task.ScheduledDate
					live[date] = append(live[date], entry)
				}
			}
		}
		for _, date := range chunk {
			var saved *Day
			if snapshot, ok := snapshots[date]; ok {
				saved = &snapshot
			}
			day := assembleDay(date, zone, today, saved, entries[date], live[date], current)
			if counts, ok := summaries[date]; ok && !day.Finalized {
				day.Planned, day.Completed = counts.planned, counts.completed
				if date == today {
					day.Percentage = percentage(day.Planned, day.Completed)
				}
			}
			reports[date] = day
		}
	}
	return reports, nil
}

func assembleDay(date, zone, today string, snapshot *Day, entries, live []Entry, current map[string]Task) Day {
	out := Day{Date: date, Timezone: zone, Entries: []Entry{}}
	if snapshot != nil {
		out.Timezone = snapshot.Timezone
		out.Planned = snapshot.Planned
		out.Completed = snapshot.Completed
		out.Finalized = true
		saved := make(map[string]bool, len(entries))
		for _, entry := range entries {
			id, parseErr := uuid.Parse(entry.Task.ID)
			if task, ok := current[id.String()]; parseErr == nil && ok {
				if entry.Task.Status == "complete" {
					entry.Task.CompletedAt = task.CompletedAt
				}
				entry.Task.ActualFocusSeconds = task.ActualFocusSeconds
				entry.Task.FinishedFocusSeconds = task.FinishedFocusSeconds
				entry.Task.FocusProgress = task.FocusProgress
				entry.Task.RecurrenceCadence = task.RecurrenceCadence
				entry.Task.RecurrenceIntervalDays = task.RecurrenceIntervalDays
				entry.Task.Revision = task.Revision
			}
			saved[entry.Task.ID] = true
			out.Entries = append(out.Entries, entry)
		}
		if date >= today {
			for _, entry := range live {
				if saved[entry.Task.ID] {
					continue
				}
				entry.Timezone = zone
				entry.Live = true
				out.Entries = append(out.Entries, entry)
				out.Planned++
				if entry.Task.Status == "complete" {
					out.Completed++
				}
			}
		}
		out.Percentage = percentage(out.Planned, out.Completed)
		return out
	}
	if date < today {
		out.Finalized = true
		return out
	}
	out.Entries = append(out.Entries, live...)
	out.Planned = len(out.Entries)
	for _, entry := range out.Entries {
		if entry.Task.Status == "complete" {
			out.Completed++
		}
	}
	if date == today {
		out.Percentage = percentage(out.Planned, out.Completed)
	}
	return out
}
