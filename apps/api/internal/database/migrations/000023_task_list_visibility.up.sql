ALTER TABLE tasks ADD COLUMN list_hidden_date date;

CREATE FUNCTION task_list_date(t tasks) RETURNS date LANGUAGE sql STABLE AS $$
 SELECT COALESCE(task_local_date(t), (t.deadline AT TIME ZONE
   (SELECT timezone FROM settings WHERE user_id=t.user_id))::date)
$$;
