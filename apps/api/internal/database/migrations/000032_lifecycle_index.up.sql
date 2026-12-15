CREATE INDEX CONCURRENTLY lifecycle_idx_focus_sessions ON focus_sessions (user_id, task_id) WHERE task_id IS NOT NULL;
