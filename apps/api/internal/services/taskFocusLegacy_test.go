package services

// Frozen e57cf1a task projections and filters for same-transaction plan and result comparisons.
const legacyFocusTaskColumns = `id::text,title,description,group_id::text,priority,task_local_date(tasks)::text,
 CASE WHEN scheduled_start_at IS NULL THEN to_char(start_time,'HH24:MI') ELSE to_char(scheduled_start_at AT TIME ZONE (SELECT timezone FROM settings WHERE user_id=tasks.user_id),'HH24:MI') END,
 CASE WHEN scheduled_end_at IS NULL THEN to_char(end_time,'HH24:MI') ELSE to_char(scheduled_end_at AT TIME ZONE (SELECT timezone FROM settings WHERE user_id=tasks.user_id),'HH24:MI') END,deadline,estimated_pomodoros,status,revision,created_at,updated_at,series_id::text,original_occurrence_date::text,focus_minutes,completed_at,deleted_at,
 COALESCE((SELECT sum(f.accumulated_us)/1000000 FROM focus_sessions f WHERE f.user_id=tasks.user_id AND f.task_id=tasks.id AND f.kind='focus'),0)::bigint,
 COALESCE((SELECT sum(f.accumulated_us::numeric/(f.target_seconds*1000000)) FROM focus_sessions f WHERE f.user_id=tasks.user_id AND f.task_id=tasks.id AND f.kind='focus' AND f.status IN ('completed','ended')),0)::double precision,
 (SELECT r.cadence FROM recurrence_series r WHERE r.user_id=tasks.user_id AND r.id=tasks.series_id),
 (SELECT r.interval_days FROM recurrence_series r WHERE r.user_id=tasks.user_id AND r.id=tasks.series_id),
 CASE WHEN scheduled_end_at IS NULL THEN scheduled_end_date::text ELSE (scheduled_end_at AT TIME ZONE (SELECT timezone FROM settings WHERE user_id=tasks.user_id))::date::text END,
 scheduled_start_at,scheduled_end_at`

const legacyFocusTaskList = `SELECT ` + legacyFocusTaskColumns + ` FROM tasks WHERE user_id=$1 AND deleted_at IS NULL
 AND ($2='' OR id>NULLIF($2,'')::uuid) AND ($3='' OR strpos(lower(title),lower($3))>0)
 AND ($4='' OR priority=$4) AND ($5='' OR status=$5)
 AND ($6='' OR ($6='none' AND group_id IS NULL) OR group_id=NULLIF(NULLIF($6,'none'),'')::uuid)
 AND ($7 IN ('','all') OR ($7='today' AND task_local_date(tasks)=$8::date) OR ($7='upcoming' AND task_local_date(tasks)>$8::date)
 OR ($7='overdue' AND status='incomplete' AND deadline<$9) OR ($7='unscheduled' AND scheduled_date IS NULL)
 OR ($7='previously-unfinished' AND status='incomplete' AND task_local_date(tasks)<$8::date))
 ORDER BY id LIMIT $10`

const legacyFocusDateTasks = `SELECT ` + legacyFocusTaskColumns + ` FROM tasks WHERE user_id=$1 AND task_local_date(tasks)=ANY($2::text[]::date[]) AND deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM daily_plan_entries p WHERE p.user_id=tasks.user_id AND p.task_id=tasks.id AND p.date<>task_local_date(tasks)) ORDER BY start_time NULLS FIRST,id`
