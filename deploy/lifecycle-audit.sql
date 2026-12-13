BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL statement_timeout = '5s';

SELECT job, mode, next_run_at, last_success_at, consecutive_failures,
       mode = 'apply' AND canary_used >= canary_limit AS paused,
       cursor <> '' AS has_cursor
FROM lifecycle_jobs
UNION ALL
SELECT 'outbox', 'apply', next_run_at, last_success_at, consecutive_failures, false, false
FROM notification_maintenance WHERE name = 'cleanup'
ORDER BY job;

SELECT day, job, mode, deleted, batch_count, scanned, blocked,
       measured_at, backlog, measured_blocked, backlog - measured_blocked AS measured_eligible
FROM lifecycle_daily WHERE day BETWEEN current_date - 7 AND current_date
ORDER BY day DESC, job, mode;

SELECT pg_database_size(current_database()) AS database_bytes;
SELECT relname AS table_name, pg_total_relation_size(relid) AS table_bytes,
       n_dead_tup AS dead_tuples, n_live_tup AS live_tuples,
       last_autovacuum, autovacuum_count
FROM pg_stat_user_tables
WHERE schemaname = current_schema() AND relname IN
  ('auth_sessions', 'auth_refresh_tokens', 'tasks', 'task_events',
   'schedule_undos', 'mutation_receipts', 'recurrence_exceptions',
   'daily_snapshots', 'daily_plan_entries', 'focus_sessions', 'notification_outbox')
ORDER BY relname;
ROLLBACK;
