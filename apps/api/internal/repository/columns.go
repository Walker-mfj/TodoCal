package repository

const taskFields = `id::text,title,description,group_id::text,priority,task_local_date(tasks::tasks)::text,
 CASE WHEN scheduled_start_at IS NULL THEN to_char(start_time,'HH24:MI') ELSE to_char(scheduled_start_at AT TIME ZONE (SELECT timezone FROM settings WHERE user_id=tasks.user_id),'HH24:MI') END,
 CASE WHEN scheduled_end_at IS NULL THEN to_char(end_time,'HH24:MI') ELSE to_char(scheduled_end_at AT TIME ZONE (SELECT timezone FROM settings WHERE user_id=tasks.user_id),'HH24:MI') END,deadline,estimated_pomodoros,status,revision,created_at,updated_at,series_id::text,original_occurrence_date::text,focus_minutes,completed_at,deleted_at,
`

const recurrenceAndScheduleFields = ` (SELECT r.cadence FROM recurrence_series r WHERE r.user_id=tasks.user_id AND r.id=tasks.series_id),
 (SELECT r.interval_days FROM recurrence_series r WHERE r.user_id=tasks.user_id AND r.id=tasks.series_id),
 CASE WHEN scheduled_end_at IS NULL THEN scheduled_end_date::text ELSE (scheduled_end_at AT TIME ZONE (SELECT timezone FROM settings WHERE user_id=tasks.user_id))::date::text END,
 scheduled_start_at,scheduled_end_at`
const focusColumns = `id::text,task_id::text,task_title,kind,status,target_seconds,accumulated_us,running_since,started_at,ended_at,pomodoros,revision`

// A newly inserted task cannot already own a focus session (composite foreign key).
const insertedTaskColumns = taskFields + `0::bigint,NULL::bigint,0::double precision,` + recurrenceAndScheduleFields

// ProjectTasks accepts a SQL statement returning complete task rows for user $1.
// Apply pagination inside the selection and result ordering after projection.
func ProjectTasks(selection string) string {
	return "WITH selected_tasks AS (" + selection + ") " + taskProjection
}

// Only send a separate finished time when the total includes stored live
// intervals. An explicit zero matters when the first session is paused.
const taskProjection = `SELECT ` + taskFields + `
 COALESCE(focus.seconds,0)::bigint,
 NULLIF(COALESCE(focus.finished_seconds,0)::bigint, COALESCE(focus.seconds,0)::bigint),
 COALESCE(focus.progress,0)::double precision,` + recurrenceAndScheduleFields + `
 FROM selected_tasks tasks
 LEFT JOIN (
   SELECT f.task_id, sum(f.accumulated_us)/1000000 AS seconds,
          sum(f.accumulated_us) FILTER (WHERE f.status IN ('completed','ended'))/1000000 AS finished_seconds,
          sum(f.accumulated_us::numeric/(f.target_seconds*1000000))
            FILTER (WHERE f.status IN ('completed','ended')) AS progress
   FROM focus_sessions f
   WHERE f.user_id=$1 AND f.kind='focus' AND f.task_id IN (SELECT id FROM selected_tasks)
   GROUP BY f.task_id
 ) focus ON focus.task_id=tasks.id`
