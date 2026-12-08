package services

import (
	"context"
	"encoding/json"
	"maps"
	"slices"
	"time"

	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"

	"github.com/jackc/pgx/v5"
)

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

func Finalize(ctx context.Context, tx pgx.Tx, user, zone, date string, now time.Time) error {
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return err
	}
	return finalizeRange(ctx, tx, user, zone, date, localdate.Add(date, 1), now, loc, nil)
}

// Ordinary dates use their own next local midnight, including DST changes.
// A forward zone change instead seals every crossed date at the command time.
func finalizeRange(ctx context.Context, tx pgx.Tx, user, zone, from, to string, now time.Time, loc *time.Location, fixedCutoff *time.Time) error {
	var dates []string
	cutoffs := map[string]time.Time{}
	for date := from; date < to; date = localdate.Add(date, 1) {
		dates = append(dates, date)
		if fixedCutoff != nil {
			cutoffs[date] = *fixedCutoff
		} else {
			cutoffs[date] = localdate.Boundary(localdate.Add(date, 1), loc)
		}
	}
	days, err := repository.ListSettlementDays(ctx, tx, user, dates)
	if err != nil {
		return err
	}
	return settleSnapshotDays(ctx, tx, user, zone, now, days, cutoffs)
}

func settleSnapshotDays(ctx context.Context, tx pgx.Tx, user, zone string, now time.Time, days []repository.SettlementDay, cutoffs map[string]time.Time) error {
	var newDates, existingDates []string
	var boundaries []time.Time
	for _, day := range days {
		if day.Exists {
			existingDates = append(existingDates, day.Date)
		} else {
			newDates = append(newDates, day.Date)
			boundaries = append(boundaries, cutoffs[day.Date])
		}
	}
	states := map[string][]Task{}
	if len(newDates) > 0 {
		var err error
		states, err = repository.ListSettlementStates(ctx, tx, user, zone, newDates, boundaries)
		if err != nil {
			return err
		}
	}
	if len(existingDates) > 0 {
		tasks, err := repository.ListSettlementSupplements(ctx, tx, user, existingDates)
		if err != nil {
			return err
		}
		for _, task := range tasks {
			date := *task.ScheduledDate
			states[date] = append(states[date], task)
		}
	}

	// Earlier dates have first claim, exactly as if each date had committed
	// its entries before the next date reconstructed a moved task.
	claimed := make(map[string]bool)
	type destination struct {
		date         string
		supplemental bool
	}
	var targets []destination
	var tasks []Task
	var headerDates []string
	var planned, completed []int
	for _, day := range days {
		count, complete := 0, 0
		for _, task := range states[day.Date] {
			if claimed[task.ID] {
				continue
			}
			claimed[task.ID] = true
			targets = append(targets, destination{day.Date, day.Exists})
			tasks = append(tasks, task)
			count++
			if task.Status == "complete" {
				complete++
			}
		}
		if !day.Exists && (count > 0 || day.Touched) {
			headerDates = append(headerDates, day.Date)
			planned, completed = append(planned, count), append(completed, complete)
		}
	}
	if len(headerDates) > 0 {
		if err := repository.InsertSettlementHeaders(ctx, tx, user, zone, now, headerDates, planned, completed, false); err != nil {
			return err
		}
	}
	entries, err := snapshotEntries(ctx, tx, user, zone, tasks)
	if err != nil {
		return err
	}
	var initial, supplemental []repository.DatedSnapshotEntry
	for i, entry := range entries {
		target := targets[i]
		if target.supplemental {
			entry.Timezone = zone
		}
		raw, err := json.Marshal(entry)
		if err != nil {
			return err
		}
		row := repository.DatedSnapshotEntry{Date: target.date, TaskID: entry.Task.ID, State: string(raw)}
		if target.supplemental {
			supplemental = append(supplemental, row)
		} else {
			initial = append(initial, row)
		}
	}
	if _, err = writeDatedEntries(ctx, tx, user, initial, false); err != nil {
		return err
	}
	changed, err := writeDatedEntries(ctx, tx, user, supplemental, true)
	if err != nil || len(changed) == 0 {
		return err
	}
	return repository.RecountSettlementDates(ctx, tx, user, changed)
}

func writeDatedEntries(ctx context.Context, tx pgx.Tx, user string, entries []repository.DatedSnapshotEntry, supplemental bool) ([]string, error) {
	changed := map[string]bool{}
	for chunk := range slices.Chunk(entries, 500) {
		dates, err := repository.InsertDatedSnapshotEntries(ctx, tx, user, chunk, supplemental)
		if err != nil {
			return nil, err
		}
		for _, date := range dates {
			changed[date] = true
		}
	}
	return slices.Collect(maps.Keys(changed)), nil
}
