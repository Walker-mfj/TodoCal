ALTER TABLE settings ADD COLUMN auto_hide_recurring boolean NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN keep_in_task_list boolean NOT NULL DEFAULT false;

CREATE FUNCTION past_recurring_occurrence(t tasks, today date, as_of timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT t.series_id IS NOT NULL AND t.status='incomplete'
   AND COALESCE(task_local_date(t)<today,false)
   AND (t.scheduled_end_at IS NULL OR t.scheduled_end_at<=as_of)
$$;
