package repository

import (
	"context"
	"time"

	"focuscalendar/internal/models"
)

// PostgreSQL does not guarantee RETURNING order. Match every change to its task ID.
func UpdateOccurrences(ctx context.Context, db DBTX, user string, raw []byte, now time.Time) (map[string]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`UPDATE tasks SET
			title=p->>'title',description=p->>'description',group_id=(p->>'groupId')::uuid,priority=p->>'priority',
			scheduled_date=(p->>'scheduledDate')::date,start_time=(p->>'startTime')::time,end_time=(p->>'endTime')::time,
			scheduled_end_date=(p->>'scheduledEndDate')::date,scheduled_start_at=(p->>'startAt')::timestamptz,
			scheduled_end_at=(p->>'endAt')::timestamptz,deadline=(p->>'deadline')::timestamptz,
			estimated_pomodoros=(p->>'estimatedPomodoros')::integer,focus_minutes=(p->>'focusMinutes')::integer,
			updated_at=$3,revision=revision+1
			FROM jsonb_array_elements($2::jsonb) AS patch(p)
			WHERE user_id=$1 AND id=(p->>'id')::uuid RETURNING tasks.*`), user, raw, now)
	if err != nil {
		return nil, err
	}
	updated, err := collectTasks(rows)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]models.Task, len(updated))
	for _, t := range updated {
		byID[t.ID] = t
	}
	return byID, nil
}

func SaveOccurrenceExceptions(ctx context.Context, db DBTX, user string, ids []string, reason string, now time.Time) error {
	_, err := db.Exec(ctx, `INSERT INTO recurrence_exceptions(user_id,series_id,original_occurrence_date,task_id,reason,created_at)
			SELECT user_id,series_id,original_occurrence_date,id,$3,$4 FROM tasks
			WHERE user_id=$1 AND id=ANY($2::uuid[]) AND series_id IS NOT NULL
			ON CONFLICT(user_id,series_id,original_occurrence_date) DO UPDATE SET reason=EXCLUDED.reason`, user, ids, reason, now)
	return err
}
