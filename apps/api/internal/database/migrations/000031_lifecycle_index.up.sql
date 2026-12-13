CREATE INDEX CONCURRENTLY lifecycle_idx_tasks ON tasks (deleted_at, user_id, id) WHERE deleted_at IS NOT NULL;
