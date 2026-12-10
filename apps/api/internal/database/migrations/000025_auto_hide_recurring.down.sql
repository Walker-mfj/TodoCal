DROP FUNCTION past_recurring_occurrence(tasks,date,timestamptz);
ALTER TABLE tasks DROP COLUMN keep_in_task_list;
ALTER TABLE settings DROP COLUMN auto_hide_recurring;
