# TodoCal – Data lifecycle

## Acceptance record · 2026-12-13

Team `622845`, Go source `todocal-api-production` (`2832226`). Keep dashboard
`TodoCal production` (`1214199`) unchanged.

[TodoCal – Data lifecycle](https://telemetry.betterstack.com/team/t622845/dashboards/1238092)
(`1238092`) has no charts or lifecycle alerts yet. The production source now
has 25 max gauges and the lc_series label from the manifest, saved via
the UI for new logs only and confirmed via the API. Both the log and
metric queries still returned no lifecycle samples. No historical backfill,
paid features or changes to alert delivery. There are no lifecycle alert
links or incident open/close timestamps to report.
The pre-implementation 24-hour source query found 1,440 request summaries,
996 pool summaries and no lifecycle events or metrics. Deployed exporter
flags, credential match and on-call routing remain unconfirmed.
No routing changes. Recheck team on-call and escalation settings and the
scope of the existing Slack integration before attaching production alerts.

## Production activation

The production leader runs cleanup on deployment. The defaults require both
`APP_ENV=production` and the Lightsail scheduler lock at
`/run/todocal-scheduler/leader.lock`. The migration itself never starts a job.
Other environments keep the new jobs off by default. No dry-run interval,
dashboard, alert delivery or manual budget grant is required.

| Job | Default on production | Retention | Daily ceiling |
| --- | --- | --- | --- |
| Undo | apply | 24 hours after expiry | 50 |
| Sessions | apply | 720 hours after revocation or final expiry, without push references | 50 |
| Tasks | apply, including recurring | 720 hours from the later of deletion and first publication | 5 tasks or expired restore groups combined |
| Receipts | off | Keep retry evidence | No deletes |

The first leader publishes the Restore policy once via
`publish_restore_policy()` when task apply is enabled. This starts the
30-day grace period for existing deletions. It does not immediately
purge old tasks. Publication survives restarts and disabling cleanup.
Tell users about Restore expiry and the 404 response for purged Undo IDs
in release communications. Existing notification outbox cleanup is independent.

The scheduler allocates the remaining UTC day allowance under the job
lock. The effective limit includes committed usage and the remaining
daily allowance. Unused allowance does not carry forward. A full scan
schedules the next run in 24 hours. A paused partial scan can resume
at the next UTC midnight. A restart or toggling off and on does not
replenish the day's spend. Check `automatic_day`, `canary_limit` and
`canary_used` with [the audit](lifecycle-audit.sql).

Before release verify a restorable backup and plan for the
[offline migration](lightsail/blueGreen.md#schema-changes) through 000038.
Review the [measured Focus latency impact](lifecycle-performance.md).
No production deletion or policy publication occurred when preparing the PR.

### Overrides

To disable the automatic defaults set `RETENTION_AUTOMATIC=false` and
leave all job modes unset. To disable one job set its
`RETENTION_<JOB>_MODE=off`. Explicit `dry_run` performs a read-only
business scan. `RETENTION_APPLY_ENABLED=false` disables automatic apply.
Remove explicit apply modes when disabling the master switch. Recreate
both slots through the normal deployment handoff for changes to take
effect. A manually configured apply job with automation disabled uses
the cumulative operator-granted budget and does not refill automatically.
TTL overrides accept Go durations no shorter than the minima above.
`RETENTION_BATCH_SIZE` accepts 1–500. Daily limits still apply.

### Optional dry-run comparison

Use a short read-only transaction against the same cutoff and scope.
Concurrent writes can change counts between snapshots.

   ```sql
   BEGIN READ ONLY;
   SET LOCAL statement_timeout = '5s';
   WITH samples AS (
     SELECT DISTINCT ON (job) job, measured_at AS at, backlog, measured_blocked
     FROM lifecycle_daily d JOIN lifecycle_jobs j USING (job, mode)
     WHERE mode='dry_run' AND d.complete AND d.measured_at >= j.enabled_at
     ORDER BY job, day DESC
   )
   SELECT job, at, backlog, measured_blocked, CASE job
     WHEN 'undo' THEN (SELECT count(*) FROM schedule_undos WHERE expires_at <= at - interval '24 hours')
     WHEN 'sessions' THEN (SELECT count(*) FROM auth_sessions WHERE
       coalesce(revoked_at,greatest(expires_at,refresh_expires_at)) <= at - interval '720 hours')
     WHEN 'receipts' THEN (SELECT count(*) FROM mutation_receipts WHERE created_at <= at - interval '168 hours')
     WHEN 'tasks' THEN (SELECT count(*) FROM tasks CROSS JOIN lifecycle_jobs j
       WHERE j.job='tasks' AND deleted_at <= at - interval '720 hours'
       AND (j.task_scope='recurring' OR (series_id IS NULL AND
         (j.task_scope='settled' OR (scheduled_date IS NULL AND scheduled_start_at IS NULL)))))
   END AS candidates FROM samples;
   ROLLBACK;
   ```

   This compares scanned candidates, including blocked rows. For sessions
   count those with any push_subscriptions.session_id reference as blocked.
   All receipt candidates are blocked. Use the task history comparisons
   and fixture checks for eligibility. Before publication task counts are
   estimates. Do not extrapolate dry-run eligibility to a deletion count.

### Handoff evidence

Save the [audit](lifecycle-audit.sql) with revision, UTC interval, TTL,
mode, scope, next run, last success, paused status and budget. Include
observed due-to-start lag, HTTP p95 and blocked/scanned ratio per job.
Daily last_cutoff is the most recent page cutoff for a new job. The
outbox uses finished_at older than 30 days and has no stored page cutoff.
Blocked reasons and side_counts aggregate page activity, including repeat
visits, separately from the read-only measurement. Side counts cover
deleted refresh tokens and task events, detached Focus and exception
links, and retired series metadata. A missing sample is unknown. Export
only aggregates before the 35-day SQL window advances.

With steady leadership, budget for 480 health and 288 PostgreSQL records
per day plus daily replays (up to nine series per tick at hourly and UTC
rollover reporting), runs, failures and restarts. Record actual ingested
bytes, remaining free allowance, process restarts, drop deltas, retention
and incident links. Leave alerts pending if delivery or free coverage
cannot be verified. The [process quota](monitoring.md#data-lifecycle)
cannot guarantee the account bill.

### Local recovery evidence · 2026-12-13

With no competing tests, run `GOFLAGS='-run=TestLifecycle' make test-integration`
then `sh scripts/lifecycleRecovery.sh` against disposable local Compose.
The race-enabled tests passed, including scheduler reconstruction between
pages, canary replay, cascade accounting, rejected audit labels and lost
exports (queue, budget, cancelled send). The synthetic drill dumped two
tenants with overlapping IDs, forced an FK violation and a 30 ms statement
timeout, and verified both partial changes rolled back. After a committed
loss it restored the custom archive into a separate schema, copied one
parent then one child and verified the other tenant retained revision 2.
Both rehearsal schemas were removed. Staging still needs actual application
backup restore, process restart, live exporter interruption and isolated
incident open and close evidence.

## Reproduce the local checks

Use Node.js 24 for the offline checks. From the repository root, use only the disposable integration databases.
The integration script resets test schemas. Run it when other tests are idle.

```sh
log=$(mktemp)
GOFLAGS='-run=TestLifecycleTelemetry -v' make test-integration > "$log" &&
node scripts/lifecycleMonitoring.mjs --check "$log" &&
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U focus -d focus_scheduler_test < deploy/lifecycle-audit.sql
```

Verified against [TestLifecycleTelemetry](../apps/api/internal/workers/lifecycleStats_integration_test.go)
stdout and the scheduler test DB. The fixture uses a simulated clock and
staging logger with export disabled. Two dry-run Undo pages scanned four
rows. SQL inside the test confirmed two blocked rows before measurement.
Health showed two eligible, two blocked, backlog four, growth three and zero
deletes. The previous day's total was zero. Tasks was paused in apply mode,
receipts off. The fixture uses a 1 GiB database budget only for arithmetic.
Never copy it to production. The [audit](lifecycle-audit.sql) returned five
jobs, one database and eleven tables. Teardown cleared the daily rows.

## Verify a deployment

1. Migrate through 000038 before this scheduler. Check deployed release,
   `APP_ENV`, `OBSERVABILITY_ENABLED=true` and
   `OBSERVABILITY_LOG_EXPORT_ENABLED=true` in each active API slot. Compare
   `BETTER_STACK_LOG_ENDPOINT` and `BETTER_STACK_LOG_TOKEN` privately with
   the intended Telemetry source. Record only match/mismatch. Use the
   [existing exporter](monitoring.md#stage-2-exporters-opt-in).
2. In isolated staging with a registered handler, set `RETENTION_UNDO_MODE=dry_run`,
   keep apply disabled and verify scheduler leadership. After mode sync,
   search the staging LOGS source in Live tail separately for
   `event="lifecycle_health"`, `event="lifecycle_run"`,
   `event="lifecycle_postgres"` and `event="lifecycle_daily"`. Allow a
   completed scan and UTC rollover. Daily rows require prior-day activity
   or measurement. Verify top-level event fields, environment, UTC time
   and numeric types. Reject identifiers, task text, cursors and secrets.
3. Match by day, job and mode against the audit on the same database.
   Compare daily deleted totals to `deleted`, health blocked to
   `measured_blocked`, and run blocked to page totals for that run.
   `complete` describes the independent measurement. Check the measurement
   timestamp before treating a repeated backlog as a fresh sample. A run
   spanning midnight contributes to multiple daily rows. Check database
   size and vacuum estimates at comparable times. A missing field is unknown.
4. Check provider retention, metric quota, exporter drop deltas and source
   isolation before repeating read-only observations on production. Keep
   the raw check window, anonymized counts, dashboard/chart links and
   routing evidence in the rollout record.

## Metric and dashboard contract

The [offline manifest](lifecycle-monitoring.json) defines event-to-gauge
mapping, chart order and proposed thresholds. It performs no provisioning.
Inspect the source template, fields and metrics schema first. Reuse matching
definitions and create only missing ones via
[Logs to metrics](https://betterstack.com/docs/logs/dashboards/logs-to-metrics).
Use `new_data` only. Match the exact event and source environment before
extracting each numeric field. Return NULL for other records or absent
fields, preserve zero and fractional ratios. The synthetic `signal` is a
constant 1 only on health. Restrict duration to completed runs. Keep
`lc_blocked` exclusive to health and `lc_final_deleted` exclusive to daily.
Use only bounded `lc_series` values for job/mode, table or database. Never
label by timestamp, cursor, run ID or user. Use one environment per source.

For example, map `undo/dry_run`, `tasks/apply`, `tasks` (table) and
`database` to distinct series. Health owns `eligible` as well as `blocked`.
Run values for those two fields remain available in logs. The current
day's health gauge `lc_deleted_today` resets at UTC midnight.

### Query templates awaiting real samples

Use the row-based metrics collection. Run each candidate query before
adding its chart. For ad hoc checks replace `{{source}}` with the collection
from metrics query help, time bounds with the observed UTC interval and
`{{time}}` with the chosen interval bucket. Check names and series first.

```sql
SELECT name, label('lc_series') AS series, min(dt), max(dt),
       maxMerge(value_max) AS peak, countMerge(events_count) AS samples
FROM {{source}}
WHERE dt BETWEEN {{start_time}} AND {{end_time}} AND startsWith(name, 'lc_')
GROUP BY name, series ORDER BY name, series LIMIT 500
```

Use a native timestamp merge before selecting the latest observation.
For table charts remove the time bucket column and group by series.
For PostgreSQL trends and run duration, substitute one manifest metric
and the corresponding unit at a time.

```sql
SELECT time, series, argMax(observation, stamp) AS "Table bytes"
FROM (
  SELECT {{time}} AS time, dt AS stamp, label('lc_series') AS series,
         maxMerge(value_max) AS observation
  FROM {{source}}
  WHERE dt BETWEEN {{start_time}} AND {{end_time}} AND name = 'lc_table_bytes'
  GROUP BY time, stamp, series
)
GROUP BY time, series ORDER BY time
```

A max gauge preserves a peak within a native interval. It cannot recover
individual runs or their order if several land together. Check sample counts
per timestamp and series. For collisions use raw run logs for individual
durations and defer any chart that would claim exact latest values.
Never sum gauges across time.

Use a table for the previous day's totals. Partition by the reported day,
even when the export lands after midnight. Include the following day in
the dashboard window. Keep dry runs out of the apply chart.

```sql
SELECT toDate(toDateTime(day_epoch, 'UTC')) AS day, series,
       argMax(deleted, stamp) AS "Committed deletes"
FROM (
  SELECT dt AS stamp, label('lc_series') AS series,
         maxMergeIf(value_max, name = 'lc_day_start_unix') AS day_epoch,
         maxMergeIf(value_max, name = 'lc_final_deleted') AS deleted
  FROM {{source}}
  WHERE dt BETWEEN {{start_time}} AND {{end_time}}
    AND name IN ('lc_day_start_unix','lc_final_deleted')
    AND endsWith(label('lc_series'), '/apply')
  GROUP BY stamp, series
  HAVING uniqExact(name) = 2
)
GROUP BY day, series ORDER BY day DESC, series
```

For the daily backlog pair `lc_backlog` with `lc_measurement_age_seconds`
at the same stamp, remove the apply filter and group by measurement date
`toDate(stamp - toIntervalSecond(toInt64(age)), 'UTC')` and series. Take
`argMax(backlog, stamp)` for that day. Verify day boundaries with
`measured_at` because ingestion timestamp rounding can shift midnight.
The measurement timestamp is the start of a completed traversal. A scan
that crosses midnight belongs to its original UTC day. Independent page
snapshots give a rolling estimate if rows change during the scan.

### Job alerts

Migration 38 adds four proposed health gauges to the manifest. Extract
`lc_budget_exhausted`, `lc_measurement_failures`, `lc_measurement_stale` and
`lc_measurement_in_progress` from the matching fields without the `lc_`
prefix. They are pending provider configuration. The 25 previously
configured gauges remain unchanged.

Use `paused` for manual pauses only. When automatic daily capacity is
spent, `paused=0` and `budget_exhausted=1`. Growth and cleanup failure
alerts still apply. For lateness require `lc_budget_exhausted=0`, for
growth require `lc_measurement_stale=0`. Add that guard metric to the
inner filter and conditional aggregates and require four present metrics
instead of three. Both flags also omit their corresponding metric when
suppressed. For measurement failure and staleness, filter only disabled
jobs and ambiguous modes. Continue checking measurement health even
during manual pauses. Distinguish partial scan progress from failure using
[the SQL audit](lifecycle-audit.sql). A progress cursor is private.



This example applies the guard **after** choosing the latest job state
in each time bucket. Use the same pattern for `lc_success_age_seconds`
and `lc_growth_days`. Never filter out off or paused rows before selecting
the current mode. For the status table retain all states, display the
latest stamp, elapsed seconds since that stamp and measurement age.
Join optional fields by stamp and series via conditional merges in the
same scan. Return NULL when absent, including before first success.

```sql
WITH samples AS (
  SELECT {{time}} AS time, dt AS stamp, label('lc_series') AS series,
         splitByChar('/', assumeNotNull(series))[1] AS job,
         splitByChar('/', assumeNotNull(series))[2] AS mode,
         maxMergeIf(value_max, name = 'lc_consecutive_failures') AS failures,
         maxMergeIf(value_max, name = 'lc_paused') AS paused,
         uniqExact(name) AS present
  FROM {{source}}
  WHERE dt BETWEEN {{start_time}} AND {{end_time}}
    AND name IN ('lc_health_signal','lc_paused','lc_consecutive_failures')
  GROUP BY time, stamp, series
  HAVING countIf(name = 'lc_health_signal') > 0
),
ranked AS (
  SELECT *, max(stamp) OVER (PARTITION BY time, job) AS latest
  FROM samples
),
current_modes AS (
  SELECT *, count(*) OVER (PARTITION BY time, job) AS mode_count
  FROM ranked WHERE stamp = latest
)
SELECT time, series, failures AS "Consecutive failures"
FROM current_modes
WHERE mode_count = 1 AND present = 3 AND paused = 0
  AND mode IN ('apply','dry_run')
ORDER BY time
```

Verify series and bucket alignment through a mode change. If two modes
share the latest native timestamp, hold the alert until a distinct sample.
Use the latest complete health interval for evaluation. Suppress growth
on stale measurements and check four successive UTC days in the same
mode. Detect gaps independently of the job predicates.

## Incident drill and response

Create charts only after a nonempty query with correct UTC boundaries,
units, series cardinality and DB agreement. Follow the manifest's section
and row order with 12 columns and height 6. Reflow partial rows. Defer
missing series, including budget ratio without an approved budget. Review
a week's breach history before enabling alerts. Group by environment and
job, scope to the active mode and verify the source on each chart.

| Condition | Drill in an isolated source | Response and recovery |
| --- | --- | --- |
| No health for 45 min | Stop all health, including off jobs. Restore one fresh tick | Check leader, API, exporter, quota and source. Recover on receipt |
| Success age >172800 s | Cross 48 hours, then finish a full run | Inspect schedule, locks, cursor and blocked rows. Age starts at enablement until first success |
| Consecutive failures ≥3 | Replay 2, 3, partial success, then completion | Check failure reason. Disable the affected job if needed. Verify reset only after completion |
| Measurement failures ≥3 | Fail three page reads then resume | Check query cost and locks. A successful full scan clears this count |
| Measurement stale ≥26 hours | Withhold the first or next completed scan | Inspect checkpoint progress and storage. Resume until a fresh scan completes |
| Growth ≥3 days | Replay four increasing daily samples then a flat day | Separate blocked dependencies from throughput. Check measurement age before tuning |
| Budget ratio >0.80 or >0.90 | Cross each threshold then return below it | Use two alerts. Verify budget and relation growth, vacuum and actual free space separately |

For signal loss use a source-wide line of `maxMerge(value_max)` for
`lc_health_signal` without mode filtering. Test a 15-minute bucket with
`lower_than 1`, `on_missing_data=start_incident` and 1800 seconds of
confirmation. The manifest's 2700 seconds is elapsed time since last health,
not a provider confirmation setting. Verify elapsed time across bucket
edges. If the chart cannot detect a full outage at 45 minutes, use an
independent heartbeat driven by observed health arrival with a 45-minute
expiry. API uptime and backup heartbeats cannot substitute. Leave other
missing observations unknown. Check that sparse buckets do not close
ongoing incidents. Without a verified `OBSERVABILITY_DATABASE_BUDGET_BYTES`
use agreed absolute byte thresholds or leave capacity alerts pending.
Database size alone cannot measure [disk utilization](lightsail/resourceAlerts.md).

Use a test-only team or verified isolated notification policy. Check email,
Slack and other integrations before enabling any drill. If isolation cannot
be confirmed, stop at offline checks. Record redacted open/close timestamps,
incident links, policy, alert IDs, and proof of suppression for off, paused
and superseded modes. Disable each test alert, confirm no active test
incidents and remove only the temporary drill configuration. The offline
checker tests numeric boundaries, recovery values and the job guard over pre-merged samples in SQLite. ClickHouse aggregation and incident delivery require separate verification.

## Stop and recover

Stop immediately on history drift, lost Focus, regenerated tasks, exceeded
limits, a deadlock or two consecutive 15-minute HTTP p95 regressions above
10%. Under operator control freeze new budgets first. This waits for
claimed job rows. This temporary freeze expires on the next automatic
UTC refill. Disable the affected modes for a persistent stop.

```sql
UPDATE lifecycle_jobs SET canary_limit=canary_used
WHERE job IN ('undo','sessions','tasks') RETURNING job, canary_used;
SELECT state, wait_event_type, count(*), min(xact_start)
FROM pg_stat_activity WHERE datname=current_database() AND xact_start IS NOT NULL
GROUP BY state, wait_event_type;
```

Set the affected `RETENTION_<JOB>_MODE=off` in every instance and redeploy.
For a suspected integrity issue switch all new apply modes off together
with `RETENTION_APPLY_ENABLED=false`. Leaving any apply mode configured
with the master switch off fails startup. Drain the old leader through
the [host handoff](lightsail/blueGreen.md#normal-deployment-and-rollback),
respect any hold and verify no stale standby remains. Check in-flight
transactions and verify the next health tick against SQL. Outbox has its
own maintenance schedule. Preserve observations and isolate the affected
time range and job. A binary rollback cannot reverse committed deletes.

Restore the last verified backup or point-in-time copy into an isolated
database. Reconcile later writes and dependencies per tenant. Rehearse
selective recovery and validate history, Focus and subscriptions before
any controlled repair. Never replace production wholesale. Require a
documented root cause, successful comparison and a fresh dry run before resuming. Keep receipt
deletion disabled pending the retry contract.
