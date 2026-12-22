# Lifecycle query and load verification, 2026-12-13

**Performance evidence before automatic activation.** In a short, deliberately unpaced local
stress test even the indexed variant raised Focus service p95 from 2.39 to
4.12 ms. Repeat on a staging copy with the intended batch size and schedule,
equal offered load, same-account writes and a realistic distribution of
accounts. Record end-to-end HTTP p95, scheduler due-to-start delay, WAL,
lock waits, deadlocks and vacuum progress with cleanup off and on.
Stop on any deadlock or an HTTP p95 increase above 10% for two consecutive
15-minute windows. Start with a smaller canary and batch before increasing.

## Local experiment

Use a fresh disposable Compose project for each run. From the repository root
run `LIFECYCLE_PROFILE=1 GOFLAGS='-v -run=TestLifecycleProfile' make test-integration`.
The opt-in test resets scheduler test data. For the baseline use the same
profiling test on the migration 30 revision with a separate fresh volume.
Never point it at an application database. The measured runs used PostgreSQL
18.3, Go race instrumentation and warm buffers. The fixture concentrates
50,000 tasks in one account, first 500 then 20,000 deleted, one deletion
event per deleted task, 30,000 rows in each referencing table on other tasks,
1,000 plan dates and 50,000 receipts. This models expensive negative FK
lookups. It does not simulate a normal user's calendar or event mix.

Single SELECT samples with EXPLAIN (ANALYZE, BUFFERS). Each entry gives
execution time in ms and shared buffer hits excluding planning.

| Probe | Migration 30 | Migration 35 |
| --- | ---: | ---: |
| First 25 unscheduled, 1% deleted | 3.756 / 821 | 0.033 / 25 |
| First 25 unscheduled, 40% deleted | 5.543 / 1157 | 0.024 / 26 |
| focus_sessions | 0.929 / 613 | 0.011 / 3 |
| recurrence_exceptions | 0.731 / 371 | 0.008 / 3 |
| daily_plan_entries | 0.738 / 281 | 0.009 / 3 |
| schedule_undos | 0.760 / 400 | 0.011 / 3 |
| task_events | 0.011 / 3 | 0.010 / 3 |
| Receipt sizing, first 101 | 18.326 / 2326 | 19.457 / 2331 |

The partial task index replaced sequential scans and sorting. Each negative FK
probe switched from a sequential scan to an index-only scan. A single plan
date had masked the cost of the date between the two keys in the primary key.
Retain task_events_history_idx, schedule_undos_expiry_idx and
notification_finished_retention for their existing access paths. The receipt
measurement performs a parallel scan and top-N sort with SHA-256 per candidate.
Check late pages at staging scale before enabling measurement. No receipt
index or deletion path was added.

Six committed cleanup transactions of 25 roots and 25 events each ran
back-to-back alongside 100 serial pairs of Focus View and scheduler Next
calls on the same pool. Focus used another account. Page wall time includes
transaction setup, candidate selection and commit, giving an upper bound on
settings lock duration. Next measures deadline lookup, not job lateness.
The probes bypass HTTP. WAL is the cluster insert LSN delta across the run,
including probes and background activity.

| Schema and load | Page range ms | Focus p95 ms | Next p95 ms | WAL bytes |
| --- | ---: | ---: | ---: | ---: |
| 30 off | — | 2.324 | 0.176 | 22952 |
| 30 apply | 473–544 | 8.760 | 1.300 | 51832 |
| 35 off | — | 2.391 | 0.169 | 22976 |
| 35 apply | 40–73 | 4.121 | 0.246 | 51904 |

## Vacuum

SHOW autovacuum was on with default table reloptions. On both runs
pg_stat_user_tables showed 19,500 dead tasks from fixture updates and zero
dead events before the six commits, then 19,650 and 150. Autovacuum counts
did not advance over this short interval. A single ordinary VACUUM (ANALYZE)
per table reduced both estimates to zero. Heap sizes stayed at 9,478,144 and
5,292,032 bytes respectively, consistent with space available for reuse.
There is no evidence of persistent accumulation here. Leave settings unchanged.
Track n_live_tup, n_dead_tup, last_autovacuum and autovacuum_count through
several real cycles. If tuning becomes necessary, capture reloptions first,
restore prior overrides explicitly and use ALTER TABLE ... RESET only for
previously unset options. Never schedule VACUUM FULL for this cleanup.

## Deployment and recovery

Migrations 31–35 each contain one concurrent build, with one concurrent drop
per down file. The embedded golang-migrate PostgreSQL driver executes each
file directly via ExecContext. Do not wrap these files in a transaction or
create equivalent indexes manually. TestLifecycleIndexes runs the application
migrator on an empty isolated schema, verifies readiness and validity, then
exercises the five down files in reverse order. Rehearse the full upgrade and
rollback on a staging copy with production-sized tables before deployment.

Concurrent builds allow other writers but require extra scans, disk and
potential waits for old transactions. The Lightsail blue-green migration path
still stops writers, backs up and runs an offline migration with a 180-second
command timeout. The API's 30-second startup context guards pool startup and
Ping. The driver's Up call uses its own context and may outlive that budget.
Time the whole operation in staging and arrange a maintenance window with
adequate timeout headroom before deployment if needed.

Verify five matching rows and both flags true before enabling any job.

```sql
SELECT indexrelid::regclass, indisready, indisvalid, pg_get_indexdef(indexrelid)
FROM pg_index JOIN pg_class ON oid = indexrelid
WHERE relnamespace = current_schema()::regnamespace
  AND starts_with(relname, 'lifecycle_idx_');
SELECT version, dirty FROM schema_migrations;
```

On interruption keep writers stopped. Inspect pg_stat_progress_create_index
and outstanding transactions before attempting recovery. Confirm the failed
migration and actual index definition. Once no build is running, remove only
its invalid index using that migration's standalone down file. Reconcile a
dirty migration marker with the last verified schema version using the
migration tool under operator review, then resume. If the index is already
valid verify the matching definition before reconciling. Never blindly clear
dirty state or restart an old binary after a partial migration.

## Backlog measurement across ticks · 2026-12-14

Run `LIFECYCLE_PROFILE=1 GOFLAGS='-run=TestLifecycleLargeMeasurement -v' make test-integration`
on the isolated test databases. The fixture creates 10,000 soft-deleted
tasks and reconstructs the worker every simulated 15-minute tick. It
checks that all 10,000 tasks remain and that no partial count appears in
the daily report. The local run observed the following progression.

| Tick | Elapsed | Rows checkpointed | Published backlog |
| --- | --- | --- | --- |
| 1 | 4.03 s | 3,075 | No sample |
| 2 | 4.03 s | 6,150 | No sample |
| 3 | 4.01 s | 8,875 | No sample |
| 4 | 1.53 s | Cleared | 10,000 |

The timing and number of ticks depend on the workload. A single page
that cannot finish within five seconds can still stall the scan. Inspect
measurement failures and age independently of deletion failures. The
test holds business rows stable. During live edits, each page sees its
own snapshot with the same cutoff, so the count is an estimate.
