package services

import (
	"context"
	"errors"
	"time"

	"focuscalendar/internal/localdate"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
)

// MaterializeSeriesReminderHorizon bounds a durable batch to one series and at
// a bounded range of local dates, independent of the account's total series count.
func MaterializeSeriesReminderHorizon(ctx context.Context, tx pgx.Tx, user, zone, series string, now time.Time) error {
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return err
	}
	today := now.In(loc).Format("2006-01-02")
	if err = materializeSelected(ctx, tx, user, zone, today, localdate.Add(today, 3), now, series); err != nil {
		return err
	}
	offset, err := repository.ReminderDeadlineOffset(ctx, tx, user, series)
	if err != nil {
		return err
	}
	if offset == nil || *offset >= 0 {
		return nil
	}
	from, to := localdate.Add(today, -*offset-2), localdate.Add(today, -*offset+3)
	// An offset can put this extra window outside the supported calendar.
	if !localdate.Valid(from) || !localdate.Valid(to) {
		return nil
	}
	return materializeSelected(ctx, tx, user, zone, from, to, now, series)
}

// AdvanceReminderHorizon processes at most one series. The caller holds the
// settings lock before we lock the horizon and recheck its deadline.
func AdvanceReminderHorizon(ctx context.Context, tx pgx.Tx, user, zone string, clock func() time.Time) error {
	row, err := repository.LockReminderHorizon(ctx, tx, user)
	if err != nil {
		return err
	}
	now := clock()
	if row.Due == nil || row.Due.After(now) {
		return nil
	}
	needed, err := repository.HorizonNeeded(ctx, tx, user, now)
	if err != nil {
		return err
	}
	if !needed {
		return repository.ResetHorizon(ctx, tx, user, nil)
	}
	cycle := now
	if row.Cycle != nil {
		cycle = *row.Cycle
	}
	series, err := repository.NextHorizonSeries(ctx, tx, user, row.After, cycle, zone)
	if err == nil {
		if err = MaterializeSeriesReminderHorizon(ctx, tx, user, zone, series, cycle); err != nil {
			return err
		}
		// Commit occurrences and cursor together. An empty page completes the cycle.
		return repository.SaveHorizonCursor(ctx, tx, user, series, cycle)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return err
	}
	local := cycle.In(loc)
	next := time.Date(local.Year(), local.Month(), local.Day()+1, 0, 0, 0, 0, loc)
	return repository.ResetHorizon(ctx, tx, user, &next)
}
