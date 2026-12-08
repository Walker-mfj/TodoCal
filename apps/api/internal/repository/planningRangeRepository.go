package repository

import (
	"context"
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
	days, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.Day, error) {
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
		var entry models.Entry
		if err = rows.Scan(&date, &entry); err != nil {
			return nil, err
		}
		out[date] = append(out[date], entry)
	}
	return out, rows.Err()
}

// DateScheduledTasksSQL is shared with the read-only performance plan collector.
func DateScheduledTasksSQL() string {
	return ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND task_local_date(tasks)=ANY($2::text[]::date[]) AND deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=tasks.user_id AND p.task_id=tasks.id AND p.date<>task_local_date(tasks))`) + ` ORDER BY start_time NULLS FIRST,id`
}

func ListDateScheduledTasks(ctx context.Context, db DBTX, user string, dates []string) ([]models.Task, error) {
	rows, err := db.Query(ctx, DateScheduledTasksSQL(), user, dates)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}

func ListCurrentTasks(ctx context.Context, db DBTX, user string, ids []string) ([]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND id=ANY($2::text[]::uuid[]) AND deleted_at IS NULL`), user, ids)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}

// Preserve requested UUID spelling as the lookup key, including historical JSON.
func ListGroupPresentations(ctx context.Context, db DBTX, user string, ids []string) ([]models.Group, error) {
	rows, err := db.Query(ctx, `SELECT requested.id,g.name,g.color,g.revision FROM unnest($2::text[]) AS requested(id) JOIN groups g ON g.user_id=$1 AND g.id=requested.id::uuid`, user, ids)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanGroup)
}
