package repository

import (
	"context"
	"time"

	"focuscalendar/internal/models"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func HistoricalSnapshotExists(ctx context.Context, db DBTX, userID string, date string, resultFinalized *bool) error {
	return db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM daily_snapshots WHERE user_id=$1 AND date=$2)`, userID, date).Scan(resultFinalized)
}

func EnsureSnapshot(ctx context.Context, db DBTX, userID string, date string, zone string, now time.Time) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `INSERT INTO daily_snapshots(user_id,date,timezone,planned,completed,finalized_at) VALUES($1,$2,$3,0,0,$4) ON CONFLICT DO NOTHING`, userID, date, zone, now)
}

func DeleteSnapshotEntry(ctx context.Context, db DBTX, userID string, date string, taskID string) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `DELETE FROM daily_plan_entries WHERE user_id=$1 AND date=$2 AND task_id=$3`, userID, date, taskID)
}

func InsertHistoricalEntry(ctx context.Context, db DBTX, userID string, date string, taskID string, state []byte, groupID *string, zone string) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `INSERT INTO daily_plan_entries(user_id,date,task_id,task_state) VALUES($1,$2,$3,jsonb_build_object('timezone',$6::text,'task',$4::jsonb,'groupName',(SELECT name FROM groups WHERE user_id=$1 AND id=$5),'groupColor',(SELECT color FROM groups WHERE user_id=$1 AND id=$5)))`, userID, date, taskID, state, groupID, zone)
}

func RecountSnapshot(ctx context.Context, db DBTX, userID string, date string) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `UPDATE daily_snapshots SET planned=(SELECT count(*) FROM daily_plan_entries WHERE user_id=$1 AND date=$2),completed=(SELECT count(*) FROM daily_plan_entries WHERE user_id=$1 AND date=$2 AND task_state->'task'->>'status'='complete'),revision=revision+1 WHERE user_id=$1 AND date=$2`, userID, date)
}

func FindDeletedTask(ctx context.Context, db DBTX, userID string, taskID string) (models.Task, error) {
	return ScanTask(db.QueryRow(ctx, ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND id=$2 AND deleted_at IS NOT NULL`), userID, taskID))
}

func RestoreTask(ctx context.Context, db DBTX, userID string, taskID string, now time.Time) (models.Task, error) {
	return ScanTask(db.QueryRow(ctx, ProjectTasks(`UPDATE tasks SET deleted_at=NULL,updated_at=$3,revision=revision+1 WHERE user_id=$1 AND id=$2 RETURNING tasks.*`), userID, taskID, now))
}

func DeleteTaskDeletionException(ctx context.Context, db DBTX, userID string, taskID string) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `DELETE FROM recurrence_exceptions WHERE user_id=$1 AND task_id=$2 AND reason='deleted'`, userID, taskID)
}

func TaskPlanDates(ctx context.Context, db DBTX, user, task string) ([]string, error) {
	rows, err := db.Query(ctx, `SELECT date::text
 FROM daily_plan_entries WHERE user_id=$1 AND task_id=$2`, user, task)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func SnapshotTaskZone(ctx context.Context, db DBTX, user, date, task string) (string, error) {
	var zone string
	err := db.QueryRow(ctx, `SELECT COALESCE((SELECT task_state->>'timezone'
 FROM daily_plan_entries WHERE user_id=$1 AND date=$2 AND task_id=$3),timezone)
 FROM daily_snapshots WHERE user_id=$1 AND date=$2`, user, date, task).Scan(&zone)
	return zone, err
}

func DeletionAttribution(ctx context.Context, db DBTX, user, task string) (map[string]string, error) {
	rows, err := db.Query(ctx, `SELECT p.date::text,COALESCE(p.task_state->>'timezone',s.timezone)
 FROM daily_plan_entries p JOIN daily_snapshots s ON s.user_id=p.user_id AND s.date=p.date
 WHERE p.user_id=$1 AND p.task_id=$2`, user, task)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var date, zone string
		if err = rows.Scan(&date, &zone); err != nil {
			return nil, err
		}
		out[date] = zone
	}
	return out, rows.Err()
}

func LatestDeletionState(ctx context.Context, db DBTX, user, task string) ([]byte, error) {
	var raw []byte
	err := db.QueryRow(ctx, `SELECT after_state FROM task_events
 WHERE user_id=$1 AND task_id=$2 AND kind='deleted'
 ORDER BY occurred_at DESC,(after_state->>'revision')::bigint DESC LIMIT 1`, user, task).Scan(&raw)
	return raw, err
}

func LatestPlanAttribution(ctx context.Context, db DBTX, user, task string) (zone, date string, err error) {
	err = db.QueryRow(ctx, `SELECT COALESCE(p.task_state->>'timezone',s.timezone),p.date::text
 FROM daily_plan_entries p JOIN daily_snapshots s ON s.user_id=p.user_id AND s.date=p.date
 WHERE p.user_id=$1 AND p.task_id=$2 ORDER BY p.date DESC LIMIT 1`, user, task).Scan(&zone, &date)
	return zone, date, err
}

func LatestDeletionZone(ctx context.Context, db DBTX, user, task string) (string, error) {
	var zone string
	err := db.QueryRow(ctx, `SELECT timezone FROM task_events
 WHERE user_id=$1 AND task_id=$2 AND kind='deleted'
 ORDER BY occurred_at DESC,(after_state->>'revision')::bigint DESC LIMIT 1`, user, task).Scan(&zone)
	return zone, err
}
