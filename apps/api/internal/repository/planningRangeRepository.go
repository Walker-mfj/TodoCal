package repository

import (
	"context"
	"encoding/json"
	"focuscalendar/internal/models"
	"github.com/jackc/pgx/v5"
)

// Date and ID lists are bounded by the caller. Explicit sets avoid scanning
// all intervening dates when an old overnight task overlaps the visible range.
func ListSnapshotSummaries(ctx context.Context, db DBTX, user string, dates []string) (map[string]models.Day, error) {
	rows, err := db.Query(ctx, `SELECT date::text,timezone,planned,completed FROM daily_snapshots WHERE user_id=$1 AND date=ANY($2::text[]::date[])`, user, dates)
	if err != nil {
		return nil, err
	}
	days, err := collect(rows, func(row pgx.Row) (models.Day, error) {
		var day models.Day
		err := row.Scan(&day.Date, &day.Timezone, &day.Planned, &day.Completed)
		return day, err
	})
	if err != nil {
		return nil, err
	}
	out := make(map[string]models.Day, len(days))
	for _, day := range days {
		out[day.Date] = day
	}
	return out, nil
}

func ListDateSnapshotEntries(ctx context.Context, db DBTX, user string, dates []string) (map[string][]models.Entry, error) {
	rows, err := db.Query(ctx, `SELECT date::text,task_state FROM daily_plan_entries WHERE user_id=$1 AND date=ANY($2::text[]::date[]) ORDER BY date,task_state->'task'->>'startTime' NULLS FIRST,task_id`, user, dates)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string][]models.Entry)
	for rows.Next() {
		var date string
		var raw []byte
		var entry models.Entry
		if err = rows.Scan(&date, &raw); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(raw, &entry); err != nil {
			return nil, err
		}
		out[date] = append(out[date], entry)
	}
	return out, rows.Err()
}

func ListDateScheduledTasks(ctx context.Context, db DBTX, user string, dates []string) ([]models.Task, error) {
	rows, err := db.Query(ctx, `SELECT `+TaskColumns+` FROM tasks WHERE user_id=$1 AND task_local_date(tasks)=ANY($2::text[]::date[]) AND deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=tasks.user_id AND p.task_id=tasks.id AND p.date<>task_local_date(tasks)) ORDER BY start_time NULLS FIRST,id`, user, dates)
	if err != nil {
		return nil, err
	}
	return collect(rows, ScanTask)
}

func ListCurrentTasks(ctx context.Context, db DBTX, user string, ids []string) ([]models.Task, error) {
	rows, err := db.Query(ctx, `SELECT `+TaskColumns+` FROM tasks WHERE user_id=$1 AND id=ANY($2::text[]::uuid[]) AND deleted_at IS NULL`, user, ids)
	if err != nil {
		return nil, err
	}
	return collect(rows, ScanTask)
}

func ListGroupPresentations(ctx context.Context, db DBTX, user string, ids []string) ([]models.Group, error) {
	rows, err := db.Query(ctx, `SELECT id::text,name,color,revision FROM groups WHERE user_id=$1 AND id=ANY($2::text[]::uuid[])`, user, ids)
	if err != nil {
		return nil, err
	}
	return collect(rows, scanGroup)
}
