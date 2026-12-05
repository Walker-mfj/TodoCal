package services

// Frozen pre-Stage-E day/aggregate path for behavioral parity; do not optimize.
import (
	"context"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
	"time"
)

func legacyAnalyticsDay(ctx context.Context, tx pgx.Tx, user, zone, date string, now, cutoff time.Time, asOf bool) (AnalyticsDay, error) {
	out := AnalyticsDay{FocusTimezone: zone, CompletedIDs: []string{}, FocusSessions: []FocusEntry{}}
	plan, e := DayReport(ctx, tx, user, zone, date, now)
	if e != nil {
		return out, e
	}
	loc, e := time.LoadLocation(zone)
	if e != nil {
		return out, e
	}
	start, end := localdate.Boundary(date, loc), localdate.Boundary(localdate.Add(date, 1), loc)
	if asOf && !cutoff.Before(start) && cutoff.Before(end) {
		plan, e = DayAt(ctx, tx, user, plan.Timezone, date, cutoff)
		if e != nil {
			return out, e
		}
	}
	out.Day = plan
	end = minTime(end, minTime(now, cutoff))
	if end.Before(start) {
		out.Percentage = nil
		return out, nil
	}
	out.CompletedIDs, e = repository.ListCompletedTaskIDs(ctx, tx, user, date, minTime(now, cutoff), zone)
	if e != nil {
		return out, e
	}
	out.CompletedTasks = len(out.CompletedIDs)
	intervals, e := repository.ListFocusIntervals(ctx, tx, user, start, end)
	if e != nil {
		return out, e
	}
	// Ordinary reports credit completed sessions back to their start day even
	// when completion falls beyond the period boundary. Historical comparisons
	// must only count completions known at their as-of cutoff.
	completionCutoff := now
	if asOf {
		completionCutoff = minTime(now, cutoff)
	}
	entries := map[string]*FocusEntry{}
	order := []string{}
	for _, interval := range intervals {
		id, title, status := interval.ID, interval.Title, interval.Status
		target, accum := interval.Target, interval.Accumulated
		ended, pom := interval.Ended, interval.Pomodoros
		intervalStart, intervalEnd := interval.Start, interval.End
		finish := end
		if intervalEnd != nil {
			finish = minTime(finish, *intervalEnd)
		} else {
			finish = minTime(finish, time.UnixMicro(intervalStart.UnixMicro()+target*1000000-accum))
		}
		begin := analyticsMaxTime(start, intervalStart)
		seconds := float64(max(int64(0), finish.UnixMicro()-begin.UnixMicro())) / 1e6
		count := 0
		if pom == 1 && ended != nil && !interval.SessionStarted.Before(start) && interval.SessionStarted.Before(localdate.Boundary(localdate.Add(date, 1), loc)) && !ended.After(completionCutoff) {
			count = 1
		}
		if seconds == 0 && count == 0 {
			continue
		}
		entry := entries[id]
		if entry == nil {
			entry = &FocusEntry{ID: id, TaskTitle: title, Status: status}
			entries[id] = entry
			order = append(order, id)
		}
		entry.FocusSeconds += seconds
		entry.Pomodoros = max(entry.Pomodoros, count)
	}
	for _, id := range order {
		entry := *entries[id]
		out.FocusSessions = append(out.FocusSessions, entry)
		out.FocusSeconds += entry.FocusSeconds
		out.Pomodoros += entry.Pomodoros
	}
	return out, nil
}
func legacyAnalyticsAggregate(ctx context.Context, tx pgx.Tx, user, zone, from, to string, now, cutoff time.Time, comparison bool) (Metrics, []AnalyticsDay, error) {
	metrics := Metrics{}
	days := []AnalyticsDay{}
	ids := map[string]bool{}
	loc, e := time.LoadLocation(zone)
	if e != nil {
		return metrics, days, e
	}
	if e = Materialize(ctx, tx, user, zone, from, to, now); e != nil {
		return metrics, days, e
	}
	for date := from; date < to; date = localdate.Add(date, 1) {
		d, err := legacyAnalyticsDay(ctx, tx, user, zone, date, now, cutoff, comparison)
		if err != nil {
			return metrics, days, err
		}
		days = append(days, d)
		if boundary := localdate.Boundary(date, loc); boundary.After(cutoff) || boundary.After(now) {
			continue
		}
		metrics.Planned += d.Planned
		metrics.Completed += d.Completed
		metrics.FocusSeconds += d.FocusSeconds
		metrics.Pomodoros += d.Pomodoros
		if d.Planned > 0 {
			metrics.PlannedDays++
			if d.Completed == d.Planned {
				metrics.CompleteDays++
			}
		}
		for _, id := range d.CompletedIDs {
			ids[id] = true
		}
	}
	metrics.CompletedTasks = len(ids)
	metrics.Percentage = percent(metrics.Completed, metrics.Planned)
	return metrics, days, nil
}
