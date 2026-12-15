package repository

import (
	"context"
	"time"

	"focuscalendar/internal/models"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func InsertSeries(ctx context.Context, db DBTX, userID string, seriesID string, template []byte, groupID *string, startDate *string, cadence string, intervalDays int, endDate *string, deadlineOffset *int, deadlineTime *string, now time.Time, zone string) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `INSERT INTO recurrence_series(user_id,id,template,group_id,start_date,cadence,interval_days,end_date,deadline_offset,deadline_time,created_at,timezone) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, userID, seriesID, template, groupID, startDate, cadence, intervalDays, endDate, deadlineOffset, deadlineTime, now, zone)
}

func ListMaterializableSeries(ctx context.Context, db DBTX, userID string, from string, to string, selected ...string) ([]models.Series, error) {
	var series any
	if len(selected) > 0 && selected[0] != "" {
		series = selected[0]
	}
	rows, err := db.Query(ctx, `SELECT id::text,template,group_id::text,start_date::text,cadence,interval_days,end_date::text,stopped_after::text,deadline_offset,deadline_time,created_at,schedule_offset_days,timezone FROM recurrence_series WHERE user_id=$1 AND ($4::uuid IS NULL OR id=$4::uuid) AND start_date+schedule_offset_days<$3::date AND (end_date IS NULL OR end_date+schedule_offset_days+COALESCE((template->>'scheduledEndDate')::date-(template->>'scheduledDate')::date,0)>=$2::date) AND (stopped_after IS NULL OR stopped_after>=$2::date)`, userID, from, to, series)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanMaterializableSeries)
}

func ReadSeriesStopState(ctx context.Context, db DBTX, userID string, seriesID string, resultRev *int64, resultStopped **string) error {
	return db.QueryRow(ctx, `SELECT revision,stopped_after::text FROM recurrence_series WHERE user_id=$1 AND id=$2`, userID, seriesID).Scan(resultRev, resultStopped)
}

func StopSeries(ctx context.Context, db DBTX, userID string, seriesID string, after string) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `UPDATE recurrence_series SET stopped_after=$3,revision=revision+1 WHERE user_id=$1 AND id=$2`, userID, seriesID, after)
}

func ListStoppableTasks(ctx context.Context, db DBTX, userID string, seriesID string, after string, zone string) ([]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND series_id=$2 AND (COALESCE((scheduled_start_at AT TIME ZONE $4)::date,scheduled_date)>$3::date OR (scheduled_date IS NULL AND original_occurrence_date>$3::date)) AND status='incomplete' AND deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=tasks.user_id AND p.task_id=tasks.id)`), userID, seriesID, after, zone)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}

func SaveSeriesStopUndo(ctx context.Context, db DBTX, userID string, seriesID string, undo []byte, now time.Time) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `UPDATE recurrence_series SET stop_undo=$3,
 stop_undo_expires_at=(SELECT greatest(started_at,$4::timestamptz)+interval '720 hours' FROM restore_policy)
 WHERE user_id=$1 AND id=$2`, userID, seriesID, undo, now)
}

func ReadSeries(ctx context.Context, db DBTX, userID string, seriesID string, resultID *string, resultRaw *[]byte, resultGroup **string, resultCadence *string, resultIntervalDays *int, resultEndDate **string, resultStoppedAfter **string, resultRevision *int64, resultCreatedAt *time.Time, resultScheduleOffset *int, resultOffset **int, resultDeadlineTime **string) error {
	return db.QueryRow(ctx, `SELECT id::text,template,group_id::text,cadence,interval_days,end_date::text,stopped_after::text,revision,created_at,schedule_offset_days,deadline_offset,deadline_time FROM recurrence_series WHERE user_id=$1 AND id=$2`, userID, seriesID).Scan(resultID, resultRaw, resultGroup, resultCadence, resultIntervalDays, resultEndDate, resultStoppedAfter, resultRevision, resultCreatedAt, resultScheduleOffset, resultOffset, resultDeadlineTime)
}

func ListEditableOccurrences(ctx context.Context, db DBTX, userID string, seriesID string, today string, zone string) ([]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND series_id=$2 AND deleted_at IS NULL AND COALESCE((scheduled_start_at AT TIME ZONE $4)::date,scheduled_date) >= $3::date AND NOT EXISTS (SELECT 1 FROM daily_plan_entries p WHERE p.user_id=tasks.user_id AND p.task_id=tasks.id)`), userID, seriesID, today, zone)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}

func ReadSeriesStartDate(ctx context.Context, db DBTX, userID string, seriesID string, resultAnchor *string) error {
	return db.QueryRow(ctx, `SELECT start_date::text FROM recurrence_series WHERE user_id=$1 AND id=$2`, userID, seriesID).Scan(resultAnchor)
}

func UpdateSeriesTemplate(ctx context.Context, db DBTX, userID string, seriesID string, template []byte, groupID *string, deadlineOffset *int, deadlineTime *string, scheduleOffset int) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `UPDATE recurrence_series SET template=$3,group_id=$4,deadline_offset=$5,deadline_time=$6,schedule_offset_days=$7,revision=revision+1 WHERE user_id=$1 AND id=$2`, userID, seriesID, template, groupID, deadlineOffset, deadlineTime, scheduleOffset)
}

func ClearShiftedInvalidTimeExceptions(ctx context.Context, db DBTX, userID string, seriesID string, scheduleOffset int, today string) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `DELETE FROM recurrence_exceptions WHERE user_id=$1 AND series_id=$2 AND reason='invalid_local_time' AND original_occurrence_date+$3::integer >= $4::date`, userID, seriesID, scheduleOffset, today)
}

func ReadSeriesStopUndo(ctx context.Context, db DBTX, userID string, seriesID string, resultRaw *[]byte, expires, start **time.Time) error {
	return db.QueryRow(ctx, `SELECT stop_undo,stop_undo_expires_at,(SELECT started_at FROM restore_policy) FROM recurrence_series WHERE user_id=$1 AND id=$2`, userID, seriesID).Scan(resultRaw, expires, start)
}

func ClearSeriesStop(ctx context.Context, db DBTX, userID string, seriesID string) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `UPDATE recurrence_series SET stopped_after=NULL,stop_undo=NULL,stop_undo_expires_at=NULL,revision=revision+1 WHERE user_id=$1 AND id=$2`, userID, seriesID)
}

// A task's accepted reporting date can differ from its current local date.
func TaskHasHistoricalAttribution(ctx context.Context, db DBTX, user, task string) (bool, error) {
	var historical bool
	err := db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM daily_plan_entries WHERE user_id=$1 AND task_id=$2)`, user, task).Scan(&historical)
	return historical, err
}

// Following edits protect any focus session, including one with no elapsed time.
func TaskHasFocusSessions(ctx context.Context, db DBTX, user, task string) (bool, error) {
	var focused bool
	err := db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM focus_sessions WHERE user_id=$1 AND task_id=$2)`, user, task).Scan(&focused)
	return focused, err
}
