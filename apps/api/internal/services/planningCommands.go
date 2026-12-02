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
	reports, e := LoadDayReports(ctx, tx, p.ID, zone, dates, now)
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
	date := params.Date

	if e := Materialize(ctx, tx, p.ID, zone, date, localdate.Add(date, 1), now); e != nil {
		return nil, e
	}
	return AnalyticsDayReport(ctx, tx, p.ID, zone, date, now)
}
func GetSeriesCommand(ctx context.Context, tx pgx.Tx, p Principal, zone string, now time.Time, input CommandInput, params Parameters) (any, error) {
	return GetSeries(ctx, tx, p.ID, params.ID)
}
