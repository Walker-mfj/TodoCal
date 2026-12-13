DROP FUNCTION publish_restore_policy();
DROP TABLE restore_policy;
ALTER TABLE recurrence_series DROP COLUMN stop_undo_expires_at;
