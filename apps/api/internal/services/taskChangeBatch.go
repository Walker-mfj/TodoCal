package services

import (
	"context"
	"encoding/json"
	"maps"
	"slices"
	"time"

	"focuscalendar/internal/repository"

	"github.com/jackc/pgx/v5"
)

// Each phase contains at most one change for any task, so it can read all
// provenance before writing. A later phase sees the previous phase's journal.
type taskChange struct {
	Before        *Task
	After         Task
	Kind, Zone    string
	At            time.Time
	AdjustHistory bool
}

type eventHistory struct {
	entries    map[string]string
	latestDate string
	deleted    *repository.DeletionRecord
}

func recordTaskChanges(ctx context.Context, tx pgx.Tx, user string, changes []taskChange) error {
	for chunk := range slices.Chunk(changes, 500) {
		if err := recordTaskChangeChunk(ctx, tx, user, chunk); err != nil {
			return err
		}
	}
	return nil
}

func readEventHistory(ctx context.Context, tx pgx.Tx, user string, changes []taskChange) (map[string]*eventHistory, error) {
	histories := make(map[string]*eventHistory, len(changes))
	var ids, deletedIDs []string
	for _, change := range changes {
		histories[change.After.ID] = &eventHistory{}
		if change.Before != nil {
			ids = append(ids, change.After.ID)
			if change.Before.DeletedAt != nil {
				deletedIDs = append(deletedIDs, change.After.ID)
			}
		}
	}
	if len(ids) > 0 {
		entries, err := repository.ReadTaskAttributions(ctx, tx, user, ids)
		if err != nil {
			return nil, err
		}
		for _, entry := range entries {
			h := histories[entry.TaskID]
			if h.entries == nil {
				h.entries = map[string]string{}
			}
			h.entries[entry.Date] = entry.Zone
			if entry.Date > h.latestDate {
				h.latestDate = entry.Date
			}
		}
	}
	if len(deletedIDs) > 0 {
		records, err := repository.ReadLatestDeletions(ctx, tx, user, deletedIDs)
		if err != nil {
			return nil, err
		}
		for i := range records {
			h := histories[records[i].TaskID]
			h.deleted = &records[i]
		}
	}
	return histories, nil
}

func (h *eventHistory) project(change taskChange) (taskChange, map[string]string, error) {
	after := change.After
	var attribution map[string]string
	if change.Kind == "deleted" {
		attribution = h.entries
	}
	if change.Before != nil {
		same := sameScheduledStart(*change.Before, after)
		if change.Kind == "restored" && same && h.deleted != nil {
			var err error
			attribution, err = decodeRestoredAttribution(h.deleted.State, *change.Before)
			if err != nil {
				return change, nil, err
			}
		}
		if h.latestDate != "" {
			zone := h.entries[h.latestDate]
			projected := projectTask(after, zone)
			if same || (projected.ScheduledDate != nil && *projected.ScheduledDate == h.latestDate) {
				change.Zone = zone
			}
		} else if same && change.Before.DeletedAt != nil && h.deleted != nil {
			change.Zone = h.deleted.Zone
		}
		before := projectTask(*change.Before, change.Zone)
		change.Before = &before
	}
	change.After = projectTask(after, change.Zone)
	return change, attribution, nil
}

func recordTaskChangeChunk(ctx context.Context, tx pgx.Tx, user string, changes []taskChange) error {
	histories, err := readEventHistory(ctx, tx, user, changes)
	if err != nil {
		return err
	}
	events := make([]repository.TaskEventRow, 0, len(changes))
	var adjustments []repository.HistoryAdjustment
	for _, change := range changes {
		h := histories[change.After.ID]
		projected, attribution, err := h.project(change)
		if err != nil {
			return err
		}
		event, err := projected.eventRow(attribution)
		if err != nil {
			return err
		}
		events = append(events, event)
		if projected.AdjustHistory && projected.Kind != "group_cleared" && projected.Kind != "series_reparented" {
			adjustments = append(adjustments, projected.snapshotAdjustments(event.Date, h.entries, attribution)...)
		}
	}
	if err = repository.InsertTaskEvents(ctx, tx, user, events); err != nil {
		return err
	}
	return repository.ApplyHistoryAdjustments(ctx, tx, user, adjustments)
}

func (c taskChange) eventRow(attribution map[string]string) (repository.TaskEventRow, error) {
	loc, err := time.LoadLocation(c.Zone)
	if err != nil {
		return repository.TaskEventRow{}, err
	}
	date := c.At.In(loc).Format("2006-01-02")
	row := repository.TaskEventRow{TaskID: c.After.ID, Kind: c.Kind, At: c.At.Truncate(time.Microsecond), Date: date, Zone: c.Zone}
	if c.Before != nil {
		row.Before, err = json.Marshal(c.Before)
		if err != nil {
			return row, err
		}
	}
	row.After, err = json.Marshal(deletionState{Task: c.After, HistoricalAttribution: attribution})
	past := len(attribution) > 0 || (c.After.ScheduledDate != nil && *c.After.ScheduledDate < date) || (c.Before != nil && c.Before.ScheduledDate != nil && *c.Before.ScheduledDate < date)
	row.Historical = c.AdjustHistory && past && c.Kind != "group_cleared" && c.Kind != "series_reparented"
	return row, err
}

func (c taskChange) snapshotAdjustments(today string, stored, restored map[string]string) []repository.HistoryAdjustment {
	dates := make(map[string]string, len(stored)+len(restored)+2)
	// Accepted or journaled dates take precedence while the start is unchanged.
	if c.Before == nil || !sameScheduledStart(*c.Before, c.After) || len(stored)+len(restored) == 0 {
		for _, t := range []*Task{c.Before, &c.After} {
			if t != nil && t.ScheduledDate != nil && *t.ScheduledDate < today {
				dates[*t.ScheduledDate] = c.Zone
			}
		}
	}
	maps.Copy(dates, stored)
	maps.Copy(dates, restored)
	var out []repository.HistoryAdjustment
	for date, zone := range dates {
		adj := repository.HistoryAdjustment{Date: date, TaskID: c.After.ID, Zone: c.Zone, At: c.At.Truncate(time.Microsecond), ExistingOnly: date >= today}
		task := projectTask(c.After, zone)
		if task.DeletedAt == nil && task.ScheduledDate != nil && *task.ScheduledDate == date {
			adj.State = &task
			adj.EntryZone = zone
		}
		out = append(out, adj)
	}
	return out
}
