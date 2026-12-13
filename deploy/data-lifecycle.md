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

**Pending live acceptance.** Keep new deletion jobs off until deployment,
signal and recovery checks pass. Source activity alone does not establish
receipt of lifecycle events. Keep test data in a separate staging source.

## Release gates

**Hold apply.** No release, policy publication, staging restore, live
canary or production observation window has occurred for this revision.
The four new jobs default off with zero budget. Live mode, cutoff,
success, deletes, deferrals, lag and telemetry cost are unknown. Keep
the existing terminal outbox cleanup running independently.

1. In isolated staging verify a recent off-host backup, checksum, restore,
   application consistency and recovery duration. Rehearse the
   [migration and load checks](lifecycle-performance.md), with the audit
   writes enabled. Require a clean schema version 36 and all five valid
   indexes. The [Lightsail migration path](lightsail/blueGreen.md#schema-changes)
   stops writers for a changed fingerprint. Plan the outage before release.
   With all new jobs off, check readiness, one leader, Focus deadlines,
   push delivery and outbox progress. Repeat after the approved upgrade.
2. Use the following conservative starting values in api.env on all slots.
   The batch setting accepts 1–500 and defaults to 500. Tasks cap pages at
   25 roots and 500 children. TTL values below are minima and defaults.
   Keep durations in hours. Never shorten a TTL to generate candidates.

   ```dotenv
   RETENTION_APPLY_ENABLED=false
   RETENTION_UNDO_PUBLISHED=false
   RETENTION_RESTORE_ENABLED=false
   RETENTION_BATCH_SIZE=5
   RETENTION_UNDO_MODE=off
   RETENTION_UNDO_TTL=24h
   RETENTION_SESSIONS_MODE=off
   RETENTION_SESSIONS_TTL=720h
   RETENTION_RECEIPTS_MODE=off
   RETENTION_RECEIPTS_TTL=168h
   RETENTION_TASKS_MODE=off
   RETENTION_TASKS_TTL=720h
   ```

3. After validation change one mode at a time to `dry_run` and recreate
   the API containers via the approved slot handoff. Editing the file
   alone or submitting the installed digest can leave old settings active.
   Check SQL after leadership changes. Require at least **72 hours and
   three full scans** per job and proposed scope before apply. Capture
   three distinct last_success_at values since the same enabled_at and
   match each to a completed lifecycle_run for that mode. Daily complete
   flags only describe independent backlog measurements. Use four daily
   measurements within one activation to demonstrate three growth days.
   Require the live signal,
   privacy, free quota and isolated alarm tests below, plus acceptable
   HTTP latency, scheduler delay and database load. Defer receipt sizing
   until late-page cost is known. Receipt apply is rejected until a new
   retry contract and implementation exist.
4. Compare independent counts in a short read-only transaction against
   the same cutoff and scope. For example, with default TTLs use the
   following for the dry-run daily sample. Account for concurrent writes
   between snapshots. Investigate drift before proceeding.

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

### First apply and controlled expansion

Only after all gates pass, publish the [Undo behavior](../docs/features/05-schedule-undo.md)
and verify clients tolerate missing expired rows. Set
`RETENTION_UNDO_PUBLISHED=true`, `RETENTION_APPLY_ENABLED=true` and only
`RETENTION_UNDO_MODE=apply`. Confirm the job is paused at zero. A reviewed
operator can then authorize the **first** cumulative budget with this
one-time update. Require exactly one returned row. Check schedule after
reconciliation. Never reset canary_used.

```sql
UPDATE lifecycle_jobs SET canary_limit=50
WHERE job='undo' AND mode='apply' AND canary_limit=0 AND canary_used=0
RETURNING job, canary_used, canary_limit;
```

Pause and inspect SQL, API behavior and budget usage before enabling
sessions separately with the same ceiling of 50. Verify revoked and
active push references, login and refresh. A paused page may have no
completion yet. Further runs require an explicitly reviewed higher
absolute limit guarded by the observed old limit and usage. A restart
does not replenish it. Wait for the scheduler to pick up DB changes.

Task publication is a separate product change. After all API writers and
clients support the deadline, announce the policy, then run
`SELECT publish_restore_policy();` once under operator control. It locks
recurrence_series against writers and sets legacy stop deadlines. Record
the returned UTC timestamp. Repeating the call preserves it. This enables
Restore expiry independently of cleanup flags. Allow **720 hours from
publication** and at least 720 hours after deletion. Verify backup freshness,
blocked fraction, history, Focus and recurrence before switching
`RETENTION_RESTORE_ENABLED=true` and `RETENTION_TASKS_MODE=apply`.
Use the guarded initial budget above for tasks with limit **5** and
`task_scope='unscheduled'`. Each expired stop group retired also costs
one unit. Linked child changes do not consume additional units.

Allow at least one stable 24-hour apply cycle per scope. Expand from
unscheduled to settled, then recurring. These scopes are cumulative.
Repeat the following sequence for each expansion.

1. Save the audit and freeze the task budget with
   `UPDATE lifecycle_jobs SET canary_limit=canary_used WHERE job='tasks' RETURNING canary_used, canary_limit;`
   Set `RETENTION_TASKS_MODE=off` on every slot, complete the handoff and
   verify SQL shows off, no cursor and no current last_success_at. Mode
   changes clear traversal and success state while preserving usage and
   last_apply_at. Changing scope alone leaves an old cursor in place.
2. While off, update the scope and require exactly one returned row.
   For the second expansion use settled as the previous scope and
   recurring as the new one.

   ```sql
   UPDATE lifecycle_jobs SET task_scope='settled'
   WHERE job='tasks' AND mode='off' AND task_scope='unscheduled'
     AND canary_limit=canary_used
   RETURNING job, mode, task_scope;
   ```

3. Only then enable `RETENTION_TASKS_MODE=dry_run` on all slots.
   Record mode, scope and enabled_at from lifecycle_jobs. The first page
   can run immediately. Require a fresh **72 hours and three full scans**
   under this activation as in step 3 of the release gates. Daily activity
   totals may include an earlier scope on the transition day. Exclude
   mixed totals from scope comparisons. After all gates pass, return to
   apply, verify the job is paused and review the next cumulative limit.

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

1. Migrate through 000036 before this scheduler. Check deployed release,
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
This is the last independent measurement available for the day.

### Job alerts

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
claimed job rows and prevents another apply page after commit.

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
