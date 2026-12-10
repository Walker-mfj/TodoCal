-- A non-null marker belongs to this occurrence. Compare the old and new
-- schedule in the same timezone only when a write actually reschedules it.
CREATE FUNCTION clear_rescheduled_overdue_hide() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF task_list_date(OLD) IS DISTINCT FROM task_list_date(NEW) THEN
   NEW.list_hidden_date := NULL;
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER tasks_reset_overdue_hide BEFORE UPDATE OF scheduled_date,scheduled_start_at,deadline ON tasks
FOR EACH ROW WHEN (OLD.list_hidden_date IS NOT NULL)
EXECUTE FUNCTION clear_rescheduled_overdue_hide();
