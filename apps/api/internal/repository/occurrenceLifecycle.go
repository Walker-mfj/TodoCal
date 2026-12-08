package repository

import (
	"context"
	"time"

	"focuscalendar/internal/models"
)

// Both commands must count exactly the same completed occurrences. Preview
// can use an aggregate without loading each task's full presentation.
const deletableTail = ` FROM tasks WHERE user_id=$1 AND series_id=$2 AND original_occurrence_date >= $3::date
 AND deleted_at IS NULL AND (scheduled_date IS NULL OR task_local_date(tasks)>=$4::date)
 AND NOT EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=tasks.user_id AND p.task_id=tasks.id)`

func CountCompletedDeletableTail(ctx context.Context, db DBTX, user, series, cutoff, today string) (int, error) {
	var count int
	err := db.QueryRow(ctx, `SELECT count(*)`+deletableTail+` AND status='complete'`, user, series, cutoff, today).Scan(&count)
	return count, err
}

func DeletableTailTasks(ctx context.Context, db DBTX, user, series, cutoff, today string) ([]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`SELECT tasks.*`+deletableTail)+` ORDER BY original_occurrence_date`, user, series, cutoff, today)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}

func DeleteOccurrences(ctx context.Context, db DBTX, user string, ids []string, reason string, now time.Time) error {
	_, err := db.Exec(ctx, `WITH deleted AS (
 UPDATE tasks SET deleted_at=$3,updated_at=$3,revision=revision+1 WHERE user_id=$1 AND id=ANY($2::uuid[])
 RETURNING user_id,series_id,original_occurrence_date,id)
 INSERT INTO recurrence_exceptions(user_id,series_id,original_occurrence_date,task_id,reason,created_at)
 SELECT user_id,series_id,original_occurrence_date,id,$4,$3 FROM deleted
 ON CONFLICT(user_id,series_id,original_occurrence_date) DO UPDATE SET reason=EXCLUDED.reason`, user, ids, now, reason)
	return err
}

func DeletedOccurrences(ctx context.Context, db DBTX, user string, ids []string) ([]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NOT NULL`), user, ids)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}
func RestoreOccurrences(ctx context.Context, db DBTX, user string, ids []string, now time.Time) ([]models.Task, error) {
	rows, err := db.Query(ctx, `WITH cleared AS (
 DELETE FROM recurrence_exceptions WHERE user_id=$1 AND task_id=ANY($2::uuid[]) AND reason='deleted'), selected_tasks AS (
 UPDATE tasks SET deleted_at=NULL,updated_at=$3,revision=revision+1 WHERE user_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NOT NULL
 RETURNING tasks.*) `+taskProjection, user, ids, now)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}
