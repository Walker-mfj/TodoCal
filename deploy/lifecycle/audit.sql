BEGIN READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL statement_timeout = '5s';

SELECT job, automatic_day, mode, next_run_at, last_success_at, consecutive_failures,
       mode = 'apply' AND automatic_day IS NULL AND canary_used >= canary_limit AS paused,
       mode = 'apply' AND automatic_day IS NOT NULL AND canary_used >= canary_limit AS budget_exhausted,
       cursor <> '' AS has_cursor, run_cutoff, canary_used, canary_limit,
       CASE WHEN job='tasks' THEN task_scope END AS scope, last_apply_at
FROM lifecycle_jobs
UNION ALL
SELECT 'outbox', NULL::date, 'apply', next_run_at, last_success_at, consecutive_failures, false, false, false, NULL, NULL, NULL, NULL, NULL
FROM notification_maintenance WHERE name = 'cleanup'
ORDER BY job;

-- Show active measurement progress without exposing the keyset cursor.
WITH active AS (
 SELECT job,mode,task_scope,enabled_at FROM lifecycle_jobs WHERE mode <> 'off'
 UNION ALL SELECT 'outbox','apply','',enabled_at FROM notification_maintenance WHERE name='cleanup'
)
SELECT a.job, a.mode, m.started_at, m.cutoff, m.eligible+m.blocked AS scanned_so_far,
       coalesce(m.failures,0) AS measurement_failures, s.measured_at,
       now() - coalesce(s.measured_at,a.enabled_at) >= interval '26 hours' AS measurement_stale
FROM active a LEFT JOIN lifecycle_measurements m USING(job,mode,task_scope,enabled_at)
LEFT JOIN LATERAL (
 SELECT max(measured_at) AS measured_at FROM lifecycle_daily d
 WHERE d.job=a.job AND d.mode=a.mode AND d.complete AND d.measured_at>=a.enabled_at
) s ON true ORDER BY a.job;

SELECT started_at, started_at + interval '720 hours' AS earliest_task_canary FROM restore_policy;

SELECT day, job, mode, last_cutoff, deleted, batch_count, scanned, eligible,
       blocked, blocked_reasons, side_counts, duration_ms, complete, response_bytes, oldest_age_seconds,
       measured_at, backlog, measured_blocked, backlog - measured_blocked AS measured_eligible
FROM lifecycle_daily WHERE day BETWEEN current_date - 7 AND current_date
ORDER BY day DESC, job, mode;

SELECT pg_database_size(current_database()) AS database_bytes;
SELECT relname AS table_name, pg_total_relation_size(relid) AS table_bytes,
       n_dead_tup AS dead_tuples, n_live_tup AS live_tuples,
       last_autovacuum, autovacuum_count
FROM pg_stat_user_tables
WHERE schemaname = current_schema() AND relname IN
  ('auth_attempts', 'push_subscriptions', 'auth_sessions', 'auth_refresh_tokens', 'tasks', 'task_events',
   'schedule_undos', 'mutation_receipts', 'recurrence_exceptions',
   'daily_snapshots', 'daily_plan_entries', 'focus_sessions', 'notification_outbox')
ORDER BY relname;
-- Size/age only. Legacy receipts have no deletion horizon.
SELECT count(*) AS receipts, min(created_at) AS oldest_receipt,
       sum(octet_length(response_body)) AS response_bytes FROM mutation_receipts;
SELECT min(window_start) AS oldest_bucket, count(*) FILTER
       (WHERE window_start < now() - interval '30 min') AS expired FROM auth_attempts;
SELECT count(DISTINCT session_id) AS push_linked_sessions,
       count(DISTINCT session_id) FILTER (WHERE revoked_at IS NOT NULL) AS with_revoked_reference
FROM push_subscriptions;
SELECT wal_bytes,stats_reset FROM pg_stat_wal;
ROLLBACK;
