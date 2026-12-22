# Embedded notification scheduler

Implemented in [PR #32](https://github.com/Walker-mfj/TodoCal/pull/32); legacy
Cron and standalone worker removed in [PR #35](https://github.com/Walker-mfj/TodoCal/pull/35).
This describes the current implementation, not a rollout proposal.

## Runtime and ownership

`apps/api/cmd/api/main.go` starts the scheduler after database setup and stops it
with the API. There is no enable flag, jobs HTTP endpoint, separate worker
executable or Cloudflare Cron. Cloudflare serves static assets and proxies API
requests. Deployment configuration is in the [runbook](../../deploy/README.md).

The coordinator in `internal/workers/scheduler.go` owns one timer and five
independent lanes. Each lane runs at most one operation at a time.

| Lane | Work |
|---|---|
| Focus | Settle expired sessions at their logical completion time |
| Dispatch | Discover eligible events and deliver/retry durable outbox entries |
| Horizon | Materialize recurring reminder occurrences with durable per-series progress |
| Cleanup | Remove terminal outbox rows older than 30 days, at most 500 per batch |
| Lifecycle | Delegate one bounded retention page to the lifecycle runner |

[NotificationSchedule](../../apps/api/internal/workers/notificationSchedule.go)
keeps independent account cursors for Focus and Horizon. The urgent Focus lane
calls only `SettleFocus` under the account lock. Horizon locks settings before
[AdvanceReminderHorizon](../../apps/api/internal/services/reminderHorizon.go)
locks the queue row. Occurrences and the series cursor commit together.

The timer is rearmed immediately after handing work to a lane, without waiting
for slow delivery to finish. Completion triggers a new deadline query. Startup
queries persisted work, so a restart does not rely on an old in-memory timer.

Relevant committed mutations wake the coordinator through a coalesced channel.
Database triggers mark a transaction-local schedule-dirty flag; only successful
dirty commits publish a wake. Read-only GETs do not wake it, but GETs that actually
materialize tasks or settle Focus do. Task title/description, priority, end time
and revision-only edits do not change notification scheduling.

Reconciliation is **once per 15 minutes per coordinator**, not a timer per
account. It is a final backup for missed changes. Known failures use explicit
retry timers and must not wait for reconciliation.

## Timeout and retry decisions

| Operation | Budget |
|---|---|
| Full `NotificationSchedule.Next()`, including the lifecycle deadline probe | 2 seconds |
| Lifecycle deadline probe within `Next()` | 250 ms |
| Lifecycle lane invocation including failure bookkeeping | 6 seconds |
| Each Focus, Horizon or cleanup lane invocation | 2 seconds |
| Dispatch lane invocation | 20 seconds |
| Individual push provider request | 5 seconds |

These are cancellation budgets, not promised notification latencies. Database
locks, load and process suspension can delay work. The coordinator runs the
deadline query synchronously: a slow query also delays its next scheduling
decision, even though already-running lanes are independent.

Query and lane failures use exponential backoff from one second, capped at a
60-second base plus up to 25% jitter. Delivery retry dates are persisted in the
outbox. Account cursors advance before an attempt so a failing account does not
always block later accounts; in-memory fairness cursors reset on restart.

Horizon commits one selected series and its `after_series` cursor atomically.
The fixed cycle timestamp prevents midnight from moving the target during paging.
Each series examines bounded date ranges (at most eight local dates), including
early deadlines; the next cycle is due at local midnight. Accounts without
eligible recurring reminders have no Horizon deadline. Relevant preference,
timezone and recurrence changes reactivate or reset their progress.

Completed series stay committed across retries/restarts. A timeout rolls back the
current series and cursor together; an individually slow series can still fail
repeatedly. The large-single-series integration test exercises 100k historical
occurrences and 100k exceptions, but cannot prove progress under arbitrary lock
contention. Increasing the timeout alone would not solve unbounded work.

## Historical planning

The scheduler does not sweep all accounts to finalize past plans.
`services.WithTx()` catches up an account when the user returns, with up to
31 days per transaction and a persisted watermark. Focus settlement and reminder
materialization have separate service paths. An inactive account's historical
snapshots can therefore remain unfinalized until an API operation needs catch-up.

Keep the 100-day catch-up and concurrent API catch-up regressions in
`controllers/planning_test.go` and `controllers/planningWorker_test.go`.
See [planning finalization](../features/07-planning-finalization.md).

## Tradeoffs and measured limits

This design reuses PostgreSQL and the existing API instead of adding a queue
service or scheduling service. Durable outbox records and Horizon cursors preserve
work; timers avoid minute-by-minute polling of all accounts.

Production Blue-Green slots share one pre-created local inode (read-only mount).
`RunHostLeader` holds an exclusive kernel flock through cancellation and lane drain;
the standby attempts acquisition every 200 ms. A DB disconnect does not release
ownership. Dirty domain commits publish transactional PostgreSQL NOTIFY, and the
leader listens on a dedicated connection and wakes on reconnect. Local wakes and
15-minute reconciliation remain. This is single-host only, not distributed HA
or exactly-once provider delivery. A stopped host cannot run timers. Device
delivery still depends on VAPID, valid subscriptions and the push provider.

The global candidate view remains the main query-cost concern. Deadline queries
repeat after mutations and lane completion, so single-query timings do not prove
throughput under sustained load. The shared PostgreSQL benchmark at 100k tasks
and five devices/account passed below two seconds: full Next averaged 438.9 ms
and peaked at 462.7 ms over 10 iterations. This supports retaining the current
architecture and budget for now, not a production capacity guarantee.

Use the [benchmark procedure](../../deploy/README.md#progress-and-query-cost-verification)
and complete execution plans before changing indexes or introducing a
mutation-maintained deadline table. Benchmarking an empty database migration
does not measure index build cost or write blocking on a populated production
database. A plan may reasonably choose a sequential scan when many rows qualify.

Lateness policy bounds stale notifications: Focus, break and lead reminders allow
five minutes; task start allows ten; deadline allows fifteen. Lead reminders stop
at task start. Recovery after sleep can settle state while dropping notifications
that are too late. Pending outbox retries are not deleted by terminal cleanup.

## Data lifecycle

The host leader uses [LifecycleRunner](../../apps/api/internal/workers/lifecycleRunner.go)
for retention jobs, retry state and reporting. The runner locks the
`lifecycle_jobs` row before [PurgeTaskPage](../../apps/api/internal/services/taskPurge.go)
locks account settings and tasks in apply mode. A page
has a five-second context and a 250 ms lock timeout inside its transaction.
The cursor, fixed cutoff, canary cost, daily counters and business changes
commit together. A partial scan resumes after one second, a complete one
after 24 hours. Failure backoff with jitter is job-specific. Mode changes
start a new traversal and retain cumulative canary usage. The production
Lightsail leader activates Undo, Sessions and Tasks automatically and
refreshes their allowances each UTC day. Receipt deletion remains disabled.
The reporting loop and its delivery status do not gate cleanup.

The existing terminal outbox cleanup keeps its own deadline. Under the
same leadership context a separate reporting loop emits health and takes
read-only measurements, including for paused canaries. Use the
[release and recovery procedure](../../deploy/lifecycle/README.md) and
[SQL audit](../../deploy/lifecycle/audit.sql) before changing modes.
