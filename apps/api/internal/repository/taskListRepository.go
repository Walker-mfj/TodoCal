package repository

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"focuscalendar/internal/models"
)

func ListTasks(ctx context.Context, db DBTX, userID, cursor, search, priority, status, groupID, view, today string, now time.Time, limit int, grouped bool, ids []string) ([]models.Task, error) {
	const overdue = `status='incomplete' AND (` + taskLocalDate + `<$8::date OR deadline<$9)`
	const filters = ` WHERE user_id=$1 AND deleted_at IS NULL
 AND ($3='' OR strpos(lower(title),lower($3))>0)
 AND ($4='' OR priority=$4) AND ($5='' OR status=$5)
 AND ($6='' OR ($6='none' AND group_id IS NULL) OR group_id=NULLIF(NULLIF($6,'none'),'')::uuid)
 AND ($7 IN ('','all','hidden') OR ($7='today' AND ` + taskLocalDate + `=$8::date) OR ($7='upcoming' AND ` + taskLocalDate + `>$8::date)
 OR ($7='overdue' AND ` + overdue + `) OR ($7='unscheduled' AND scheduled_date IS NULL)
 OR ($7='previously-unfinished' AND status='incomplete' AND ` + taskLocalDate + `<$8::date))
`
	const eligible = `status='incomplete' AND COALESCE(` + taskLocalDate + `,(deadline AT TIME ZONE ` + ownerZone + `)::date)<$8::date`
	const hidden = `list_hidden OR (status='incomplete' AND list_hidden_date IS NOT NULL)
 OR ((SELECT auto_hide_recurring FROM settings WHERE user_id=$1)
 AND NOT keep_in_task_list AND past_recurring_occurrence(tasks,$8::date,$9))`
	visibility := ""
	if grouped || view == "hidden" {
		visibility = ` AND (` + hidden + `) = ($7='hidden')`
	}
	args := []any{userID, cursor, search, priority, status, groupID, view, today, now, limit}
	if len(ids) > 0 {
		visibility += ` AND id=ANY($11::text[]::uuid[])`
		args = append(args, ids)
	}
	query := ProjectTasks(`SELECT tasks.* FROM tasks`+filters+visibility+` AND ($2='' OR id>NULLIF($2,'')::uuid) ORDER BY id LIMIT $10`) + ` ORDER BY id`
	if grouped {
		query = `WITH candidates AS (
     SELECT tasks AS occurrence, COALESCE(series_id,id) AS list_key, ` + taskLocalDate + ` AS local_date,
       (` + overdue + `) AS is_overdue, COALESCE((` + eligible + `),false) AS can_hide
     FROM tasks` + filters + visibility + ` AND ($2='' OR COALESCE(series_id,id)>NULLIF($2,'')::uuid)
   ), representatives AS (
     SELECT DISTINCT ON (list_key) occurrence, list_key, can_hide,
       count(*) FILTER (WHERE (occurrence).series_id IS NOT NULL AND is_overdue) OVER (PARTITION BY list_key) AS overdue
     FROM candidates
     ORDER BY list_key, ((occurrence).status='complete'),
       CASE WHEN (occurrence).status='complete' THEN (occurrence).completed_at END DESC NULLS LAST,
       local_date, (occurrence).start_time, (occurrence).id
     LIMIT $10
   ), selected_tasks AS (SELECT (occurrence).* FROM representatives),
   projected AS (` + taskProjection + `)
   SELECT projected.*, overdue, can_hide FROM projected JOIN representatives ON projected.id=(occurrence).id::text ORDER BY list_key`
	}
	rows, err := db.Query(ctx, query, args...)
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
 OR (scheduled_start_at IS NULL AND scheduled_date >= $2::date AND scheduled_date<$3::date))`)+` ORDER BY `+taskLocalDate+`,scheduled_start_at NULLS FIRST,start_time NULLS FIRST,id`, user, from, to, start, end)
	if err != nil {
		return nil, err
	}
	return collectTasks(rows)
}

func SetOverdueVisibility(ctx context.Context, db DBTX, userID string, task models.Task, today string, hide bool) error {
	_, err := db.Exec(ctx, `UPDATE tasks SET list_hidden_date=CASE WHEN $5 THEN task_list_date(tasks) END
 WHERE user_id=$1 AND (id=$2 OR series_id=$3) AND deleted_at IS NULL
 AND (($5 AND status='incomplete' AND task_list_date(tasks)<$4::date AND list_hidden_date IS NULL)
 OR (NOT $5 AND list_hidden_date IS NOT NULL))`,
		userID, task.ID, task.SeriesID, today, hide)
	return err
}

func SetTaskListVisibility(ctx context.Context, db DBTX, userID string, task models.Task, hide bool, now time.Time) error {
	if hide {
		_, err := db.Exec(ctx, `UPDATE tasks SET list_hidden=true WHERE user_id=$1 AND id=$2 AND deleted_at IS NULL AND NOT list_hidden`, userID, task.ID)
		return err
	}
	// The hidden list groups occurrences into one row per series.
	_, err := db.Exec(ctx, `WITH preference AS (
 SELECT auto_hide_recurring, ($4::timestamptz AT TIME ZONE timezone)::date AS today FROM settings WHERE user_id=$1
 ), candidates AS (
 SELECT tasks.id, preference.auto_hide_recurring AND past_recurring_occurrence(tasks,preference.today,$4) AS auto_hidden
 FROM tasks CROSS JOIN preference
 WHERE user_id=$1 AND (id=$2 OR series_id=$3) AND deleted_at IS NULL
  )
 UPDATE tasks SET list_hidden=false, list_hidden_date=NULL, keep_in_task_list=keep_in_task_list OR candidates.auto_hidden
 FROM candidates WHERE tasks.user_id=$1 AND tasks.id=candidates.id
 AND (list_hidden OR list_hidden_date IS NOT NULL OR (candidates.auto_hidden AND NOT keep_in_task_list))`, userID, task.ID, task.SeriesID, now)
	return err
}
