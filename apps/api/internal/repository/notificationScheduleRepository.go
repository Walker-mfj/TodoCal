package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

const focusDueExpression = `((running_since AT TIME ZONE 'UTC') + (target_seconds::double precision - accumulated_us::double precision/1000000) * interval '1 second') AT TIME ZONE 'UTC'`

type NotificationDeadlines struct{ Focus, Horizon, Cleanup *time.Time }

func ScheduleDeadlines(ctx context.Context, db DBTX) (NotificationDeadlines, error) {
	var deadlines NotificationDeadlines
	err := db.QueryRow(ctx, `SELECT
 (SELECT min(`+focusDueExpression+`) FROM focus_sessions WHERE status='running'),
 (SELECT min(next_run_at) FROM notification_horizons),
 (SELECT next_run_at FROM notification_maintenance WHERE name='cleanup')`).Scan(&deadlines.Focus, &deadlines.Horizon, &deadlines.Cleanup)
	return deadlines, err
}

func accountCursor(after string) any {
	if after == "" {
		return nil
	}
	return after
}

func NextFocusAccount(ctx context.Context, db DBTX, now time.Time, after string) (string, error) {
	var user string
	err := db.QueryRow(ctx, `SELECT user_id FROM focus_sessions WHERE status='running'
 AND `+focusDueExpression+` <= $1
 AND ($2::uuid IS NULL OR user_id > $2::uuid) ORDER BY user_id LIMIT 1`, now, accountCursor(after)).Scan(&user)
	return user, err
}

func NextHorizonAccount(ctx context.Context, db DBTX, now time.Time, after string) (string, error) {
	var user string
	err := db.QueryRow(ctx, `SELECT user_id FROM notification_horizons WHERE next_run_at <= $1
 AND ($2::uuid IS NULL OR user_id > $2::uuid) ORDER BY user_id LIMIT 1`, now, accountCursor(after)).Scan(&user)
	return user, err
}

type ReminderHorizon struct {
	Due, Cycle *time.Time
	After      *string
}

func LockReminderHorizon(ctx context.Context, tx pgx.Tx, user string) (ReminderHorizon, error) {
	var row ReminderHorizon
	err := tx.QueryRow(ctx, "SELECT next_run_at,after_series::text,cycle_at FROM notification_horizons WHERE user_id=$1 FOR UPDATE", user).Scan(&row.Due, &row.After, &row.Cycle)
	return row, err
}

func HorizonNeeded(ctx context.Context, db DBTX, user string, now time.Time) (bool, error) {
	var needed bool
	err := db.QueryRow(ctx, "SELECT notification_horizon_needed($1,$2)", user, now).Scan(&needed)
	return needed, err
}

func NextHorizonSeries(ctx context.Context, db DBTX, user string, after *string, cycle time.Time, zone string) (string, error) {
	var series string
	err := db.QueryRow(ctx, `SELECT r.id::text FROM recurrence_series r
 JOIN notification_preferences p ON p.user_id=r.user_id
 WHERE r.user_id=$1 AND ($2::uuid IS NULL OR r.id>$2::uuid)
 AND ((p.task_start AND r.template->>'startTime' IS NOT NULL) OR (p.deadline AND r.deadline_offset IS NOT NULL))
 AND (r.end_date IS NULL OR r.end_date+r.schedule_offset_days >= ($3::timestamptz AT TIME ZONE $4)::date)
 AND (r.stopped_after IS NULL OR r.stopped_after >= ($3::timestamptz AT TIME ZONE $4)::date)
 AND (r.original_cutoff IS NULL OR r.original_cutoff+r.schedule_offset_days > ($3::timestamptz AT TIME ZONE $4)::date)
 ORDER BY r.id LIMIT 1`, user, after, cycle, zone).Scan(&series)
	return series, err
}

func SaveHorizonCursor(ctx context.Context, db DBTX, user, series string, cycle time.Time) error {
	_, err := db.Exec(ctx, "UPDATE notification_horizons SET after_series=$2,cycle_at=$3 WHERE user_id=$1", user, series, cycle)
	return err
}

func ResetHorizon(ctx context.Context, db DBTX, user string, next *time.Time) error {
	_, err := db.Exec(ctx, "UPDATE notification_horizons SET next_run_at=$2,after_series=NULL,cycle_at=NULL WHERE user_id=$1", user, next)
	return err
}

func ReminderDeadlineOffset(ctx context.Context, db DBTX, user, series string) (*int, error) {
	var offset *int
	err := db.QueryRow(ctx, `SELECT CASE WHEN p.deadline THEN r.deadline_offset END
 FROM recurrence_series r JOIN notification_preferences p ON p.user_id=r.user_id
 WHERE r.user_id=$1 AND r.id=$2`, user, series).Scan(&offset)
	return offset, err
}
