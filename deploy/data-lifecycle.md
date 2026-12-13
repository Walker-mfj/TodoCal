# TodoCal – Data lifecycle

## Acceptance record · 2026-12-13

Team `622845`, Go source `todocal-api-production` (`2832226`). Keep dashboard
`TodoCal production` (`1214199`) unchanged.

[TodoCal – Data lifecycle](https://telemetry.betterstack.com/team/t622845/dashboards/1238092)
(`1238092`) was created empty. Charts and incidents remain unverified.
The pre-implementation 24-hour source query found 1,440 request summaries,
996 pool summaries and no lifecycle events or metrics. Deployed exporter
flags, credential match and on-call routing remain unconfirmed.
No routing changes. Recheck team on-call and escalation settings and the
scope of the existing Slack integration before attaching production alerts.

**Pending live acceptance.** Keep new deletion jobs off until deployment,
signal and recovery checks pass. Source activity alone does not establish
receipt of lifecycle events. Keep test data in a separate staging source.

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

1. Migrate through 000028 before this scheduler. Check deployed release,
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

Set the affected `RETENTION_<JOB>_MODE=off` in every instance and redeploy.
For a suspected integrity issue switch all new apply modes off together
with `RETENTION_APPLY_ENABLED=false`. Stop the old leader, check in-flight
transactions and verify the next health tick against SQL. Outbox has its
own maintenance schedule. Preserve observations and isolate the affected
time range and job. A binary rollback cannot reverse committed deletes.

Restore the last verified backup or point-in-time copy into an isolated
database. Reconcile later writes and dependencies per tenant. Rehearse
selective recovery and validate history, Focus and subscriptions before
any controlled repair. Never replace production wholesale. Require a
successful comparison and a fresh dry run before resuming. Keep receipt
deletion disabled pending the retry contract.
