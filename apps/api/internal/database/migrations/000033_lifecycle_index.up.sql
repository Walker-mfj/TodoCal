CREATE INDEX CONCURRENTLY lifecycle_idx_recurrence_exceptions ON recurrence_exceptions (user_id, task_id) WHERE task_id IS NOT NULL;
