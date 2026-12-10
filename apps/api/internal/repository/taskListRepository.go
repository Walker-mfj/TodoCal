package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"focuscalendar/internal/models"
)

func ListTasks(ctx context.Context, db DBTX, userID, cursor, search, priority, status, groupID, view, today string, now time.Time, limit int, grouped bool) ([]models.Task, error) {
	const overdue = `status='incomplete' AND (task_local_date(tasks)<$8::date OR deadline<$9)`
	const filters = ` WHERE user_id=$1 AND deleted_at IS NULL
 AND ($3='' OR strpos(lower(title),lower($3))>0)
 AND ($4='' OR priority=$4) AND ($5='' OR status=$5)
 AND ($6='' OR ($6='none' AND group_id IS NULL) OR group_id=NULLIF(NULLIF($6,'none'),'')::uuid)
 AND ($7 IN ('','all') OR ($7='today' AND task_local_date(tasks)=$8::date) OR ($7='upcoming' AND task_local_date(tasks)>$8::date)
 OR ($7='overdue' AND ` + overdue + `) OR ($7='unscheduled' AND scheduled_date IS NULL)
 OR ($7='previously-unfinished' AND status='incomplete' AND task_local_date(tasks)<$8::date))
`
	query := ProjectTasks(`SELECT tasks.* FROM tasks`+filters+` AND ($2='' OR id>NULLIF($2,'')::uuid) ORDER BY id LIMIT $10`) + ` ORDER BY id`
	if grouped {
		query = `WITH candidates AS (
     SELECT tasks AS occurrence, COALESCE(series_id,id) AS list_key, task_local_date(tasks) AS local_date,
       (` + overdue + `) AS is_overdue
     FROM tasks` + filters + ` AND ($2='' OR COALESCE(series_id,id)>NULLIF($2,'')::uuid)
   ), representatives AS (
     SELECT DISTINCT ON (list_key) occurrence, list_key,
       count(*) FILTER (WHERE (occurrence).series_id IS NOT NULL AND is_overdue) OVER (PARTITION BY list_key) AS overdue
     FROM candidates
     ORDER BY list_key, ((occurrence).status='complete'),
       CASE WHEN (occurrence).status='complete' THEN (occurrence).completed_at END DESC NULLS LAST,
       local_date, (occurrence).start_time, (occurrence).id
     LIMIT $10
   ), selected_tasks AS (SELECT (occurrence).* FROM representatives),
   projected AS (` + taskProjection + `)
   SELECT projected.*, overdue FROM projected JOIN representatives ON projected.id=(occurrence).id::text ORDER BY list_key`
	}
	rows, err := db.Query(ctx, query, userID, cursor, search, priority, status, groupID, view, today, now, limit)
	if err != nil {
		return nil, err
	}
	if grouped {
		return pgx.CollectRows(rows, func(row pgx.CollectableRow) (models.Task, error) { return scanTask(row, true) })
	}
	return collectTasks(rows)
}

// Half-open overlap includes overnight events beginning before the visible range.
func ListCalendarTasks(ctx context.Context, db DBTX, user, from, to string, start, end time.Time) ([]models.Task, error) {
	rows, err := db.Query(ctx, ProjectTasks(`SELECT tasks.* FROM tasks WHERE user_id=$1 AND deleted_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=tasks.user_id AND p.task_id=tasks.id) AND (
 (scheduled_start_at IS NOT NULL AND scheduled_start_at<$5 AND scheduled_end_at>$4)
 OR (scheduled_start_at IS NULL AND scheduled_date >= $2::date AND scheduled_date<$3::date))`)+` ORDER BY task_local_date(tasks::tasks),scheduled_start_at NULLS FIRST,start_time NULLS FIRST,id`, user, from, to, start, end)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}
