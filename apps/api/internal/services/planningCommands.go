package services

import (
	"context"
	"time"

	"focuscalendar/internal/diagnostics"
	"focuscalendar/internal/localdate"
	"focuscalendar/internal/models"
	"focuscalendar/internal/repository"

	"github.com/jackc/pgx/v5"
)

func CreateSeriesCommand(ctx context.Context, tx pgx.Tx, p Principal, zone string, now time.Time, input CommandInput, params Parameters) (any, models.Outcome, error) {
	in, e := input.Series()
	if e != nil {
		return nil, 0, e
	}
	out, e := CreateSeries(ctx, tx, p.ID, zone, now, in)
	return out, models.Created, e
}
func StopSeriesCommand(ctx context.Context, tx pgx.Tx, p Principal, zone string, now time.Time, input CommandInput, params Parameters) (any, models.Outcome, error) {
	in, e := input.RevisionCommand()
	if e != nil {
		return nil, 0, e
	}
	if in.ExpectedRevision < 1 {
		return nil, 0, Invalid("Provide expectedRevision")
	}
	out, e := Stop(ctx, tx, p.ID, zone, params.ID, now, in.ExpectedRevision)
	return out, models.Updated, e
}
func CalendarCommand(ctx context.Context, tx pgx.Tx, p Principal, zone string, now time.Time, input CommandInput, params Parameters) (any, error) {
	from, to := params.Query.Get("from"), params.Query.Get("to")

	if e := Materialize(ctx, tx, p.ID, zone, from, to, now); e != nil {
		return nil, e
	}
	loc, e := time.LoadLocation(zone)
	if e != nil {
		return nil, e
	}
	liveCtx, finishLive := diagnostics.StartStage(ctx, diagnostics.CalendarLoadLiveTasks)
	live, e := repository.ListCalendarTasks(liveCtx, tx, p.ID, from, to, localdate.Boundary(from, loc), localdate.Boundary(to, loc))
	finishLive()
	if e != nil {
		return nil, e
	}
	overlappingHistory := []Day{}
	historyCtx, finishHistory := diagnostics.StartStage(ctx, diagnostics.CalendarLoadOverlappingHistory)
	historyDates, e := repository.ListOverlappingHistoricalDates(historyCtx, tx, p.ID, from)
	finishHistory()
	if e != nil {
		return nil, e
	}
	dates := append([]string{}, historyDates...)
	for date := from; date < to; date = localdate.Add(date, 1) {
		dates = append(dates, date)
	}
	var summaries map[string]dayCounts
	if params.Query.Get("compact") == "true" {
		summaries = make(map[string]dayCounts)
		for date := from; date < to; date = localdate.Add(date, 1) {
			summaries[date] = dayCounts{}
		}
		for _, task := range live {
			if task.ScheduledDate == nil {
				continue
			}
			date := *task.ScheduledDate
			if counts, ok := summaries[date]; ok {
				counts.planned++
				if task.Status == "complete" {
					counts.completed++
				}
				summaries[date] = counts
			}
		}
	}
	reports, e := loadDayReports(ctx, tx, p.ID, zone, dates, now, summaries)
	if e != nil {
		return nil, e
	}
	days := []Day{}
	for date := from; date < to; date = localdate.Add(date, 1) {
		days = append(days, reports[date])
	}
	for _, date := range historyDates {
		overlappingHistory = append(overlappingHistory, reports[date])
	}
	warningCtx, finishWarnings := diagnostics.StartStage(ctx, diagnostics.CalendarLoadWarnings)
	warnings, e := repository.ListInvalidTimeExceptions(warningCtx, tx, p.ID, from, to)
	finishWarnings()
	if e != nil {
		return nil, e
	}
	return map[string]any{"from": from, "to": to, "tasks": live, "days": days, "overlappingHistory": overlappingHistory, "warnings": warnings}, nil
}
func DayDetailsCommand(ctx context.Context, tx pgx.Tx, p Principal, zone string, now time.Time, input CommandInput, params Parameters) (any, error) {
	return AnalyticsDayReport(ctx, tx, p.ID, zone, params.Date, now)
}
func GetSeriesCommand(ctx context.Context, tx pgx.Tx, p Principal, zone string, now time.Time, input CommandInput, params Parameters) (any, error) {
	return GetSeries(ctx, tx, p.ID, params.ID)
}
