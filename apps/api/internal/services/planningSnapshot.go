package services

import (
	"context"
	"encoding/json"
	"focuscalendar/internal/models"
	"slices"
	"time"

	"focuscalendar/internal/localdate"
	"focuscalendar/internal/repository"

	"github.com/jackc/pgx/v5"
)

func endedEntries(ctx context.Context, tx pgx.Tx, user, zone, date string, cutoff time.Time) ([]Entry, error) {
	list, e := repository.ListHistoricalTaskStates(ctx, tx, user, date, cutoff, zone)
	if e != nil {
		return nil, e
	}
	return snapshotEntries(ctx, tx, user, zone, list)
}

// Enrichment is read once per distinct group set, while input order and
// historical task projections remain the same as scalar enrich.
func snapshotEntries(ctx context.Context, tx pgx.Tx, user, zone string, tasks []Task) ([]Entry, error) {
	ids := []string{}
	for _, task := range tasks {
		if task.GroupID != nil {
			ids = append(ids, *task.GroupID)
		}
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	groups := map[string]models.Group{}
	for chunk := range slices.Chunk(ids, 500) {
		list, err := repository.ListGroupPresentations(ctx, tx, user, chunk)
		if err != nil {
			return nil, err
		}
		for _, group := range list {
			groups[group.ID] = group
		}
	}
	entries := make([]Entry, 0, len(tasks))
	for _, task := range tasks {
		entry := Entry{Task: projectTask(task, zone)}
		if task.GroupID != nil {
			if group, ok := groups[*task.GroupID]; ok {
				entry.GroupName = &group.Name
				entry.GroupColor = &group.Color
			}
		}
		entries = append(entries, entry)
	}
	return entries, nil
}

// All chunks remain in the caller's account transaction. A later chunk error
// aborts that transaction, including its snapshot header and earlier chunks.
func writeSnapshotEntries(ctx context.Context, tx pgx.Tx, user, date string, entries []Entry, supplemental bool) (bool, error) {
	changed := false
	for chunk := range slices.Chunk(entries, 500) {
		batch := make([]repository.SnapshotEntryInsert, 0, len(chunk))
		for _, entry := range chunk {
			raw, err := json.Marshal(entry)
			if err != nil {
				return false, err
			}
			batch = append(batch, repository.SnapshotEntryInsert{TaskID: entry.Task.ID, State: raw})
		}
		inserted, err := repository.InsertSnapshotEntries(ctx, tx, user, date, batch, supplemental)
		if err != nil {
			return false, err
		}
		changed = changed || inserted > 0
	}
	return changed, nil
}

func Finalize(ctx context.Context, tx pgx.Tx, user, zone, date string, now time.Time) error {
	loc, e := time.LoadLocation(zone)
	if e != nil {
		return e
	}
	return finalizeAt(ctx, tx, user, zone, date, now, localdate.Boundary(localdate.Add(date, 1), loc))
}

func finalizeAt(ctx context.Context, tx pgx.Tx, user, zone, date string, now, cutoff time.Time) error {
	var exists bool
	if e := repository.SnapshotExists(ctx, tx, user, date, &exists); e != nil {
		return e
	}
	if exists {
		return supplementSnapshot(ctx, tx, user, zone, date)
	}
	entries, e := endedEntries(ctx, tx, user, zone, date, cutoff)
	if e != nil {
		return e
	}
	if len(entries) == 0 {
		var touched bool
		e = repository.DayHasHistory(ctx, tx, user, date, &touched)
		if e != nil {
			return e
		}
		if !touched {
			return nil
		}
	}
	complete := 0
	for _, entry := range entries {
		if entry.Task.Status == "complete" {
			complete++
		}
	}
	_, e = repository.InsertSnapshot(ctx, tx, user, date, zone, len(entries), complete, now)
	if e != nil {
		return e
	}
	_, e = writeSnapshotEntries(ctx, tx, user, date, entries, false)
	return e
}

// Add only previously unattributed contributions; accepted entry payloads stay
// intact, including when a forward zone jump seals a reopened date early.
func supplementSnapshot(ctx context.Context, tx pgx.Tx, user, zone, date string) error {
	tasks, err := repository.ListUnattributedTasks(ctx, tx, user, date)
	if err != nil {
		return err
	}
	entries, err := snapshotEntries(ctx, tx, user, zone, tasks)
	if err != nil {
		return err
	}
	for i := range entries {
		entries[i].Timezone = zone
	}
	changed, err := writeSnapshotEntries(ctx, tx, user, date, entries, true)
	if err != nil {
		return err
	}
	if changed {
		_, err = repository.RecountSnapshot(ctx, tx, user, date)
	}
	return err
}
