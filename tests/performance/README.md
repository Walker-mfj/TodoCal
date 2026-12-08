# Local performance measurements

The initial performance testing implementation is complete: isolated PostgreSQL, deterministic domain fixtures, report parity/query budgets, Calendar service and full transaction benchmarks, weekly/monthly analytics measurements, representative SQL plans, controlled comparisons and isolated HTTP/k6 workloads. [Deterministic regression gates](regression.md) protect all 24 transaction scenarios in ordinary CI; timing and load experiments have [conditional nightly/weekly schedules](automation.md) and manual entrypoints. This directory is the maintained reference, replacing the retired performance testing proposal.

The harness itself does not change production behavior. [Stage D/E read batching](stageDE.md) and per-day [settlement entry writes](settlementBatches.md) use it for parity and before/after verification. Completing this infrastructure does not establish production rollout acceptance or capacity. Deferred work is listed below; it is not a prerequisite for using the delivered tests.

## Requirements and safety

Use Docker Compose v2, Go from `apps/api/go.mod`, Bash and an unused local port 55439. PostgreSQL is pinned to 18.3 (matching the development/deployment major); benchstat is pinned in `benchstat.version`. Run from the repository root. No Better Stack credentials are needed.

The runner ignores application database URLs and Compose overrides. Its dedicated `todocal-performance` project owns its volume, local-only credentials and loopback port. The Go entrypoint checks the exact target, `PERF_ENV=performance`, and a database comment installed by `init.sql` **before migration**. This guards accidental targeting; it is not a defense against a privileged operator deliberately impersonating that database. Never port-forward production onto the performance port. No general-purpose SQL reset command exists. Seed refuses nonempty account data. All seed changes are committed together; on failure they roll back. A failed post-commit ANALYZE/output operation requires explicit reset before retry.

Use `run.sh test` to run performance packages sequentially; do not export `PERF_TEST_DATABASE_URL` into `go test ./...`, which can run fixture-owning packages in parallel. Database commands (`up`, `down`, `reset`, `test`, `regression`, `regression-record`, `seed`, `explain` and both benchmark commands) take an exclusive OS-user lock at `/tmp/todocal-performance-$UID.lock`, shared by all worktrees; a competing command fails immediately. The lock uses atomic `mkdir` and does not require `flock` on macOS. Direct Go/SQL invocations bypass this runner lock: do not run them concurrently, or run the existing services integration suite against this DB (that suite resets schemas). The fixed project/port intentionally allows one local run at a time. Stop the runner before reset. Normal success, failure and handled interrupts release the lock. A SIGKILL or machine crash can leave a stale lock: verify that its recorded PID and all performance/Docker commands have stopped, then remove only its `pid` file and empty lock directory. The runner never guesses that a lock is stale or deletes it automatically. `down` preserves data; only `reset --discard-fixture` removes the dedicated volume. Large/heavy setup can be slow because it uses domain mutations; the seeder has a 30-minute cap. Start with small and record setup cost first.

## Benchmark path: empty database, rollback fixtures

```sh
tests/performance/run.sh up
tests/performance/run.sh test
tests/performance/run.sh bench baseline
# Check out/build the candidate with the same harness and conditions, then:
tests/performance/run.sh bench candidate
tests/performance/run.sh compare .local/performance/baseline/benchmarks.txt .local/performance/candidate/benchmarks.txt
```

The runner executes six independent samples of three measured iterations, fails if tests/benchmarks fail or none run, and publishes raw output and matching environment metadata together under `.local/performance/<label>/` only after success. Existing labels are rejected; choose a new one for each run. Failed runs do not publish a completed result. `bash tests/performance/run_test.sh` checks this artifact behavior without Docker. These small samples are a reproducibility starting point, not a timing gate. Increase iterations/duration on controlled hardware before drawing optimization conclusions. Keep the exact command with each report. The benchmark path requires no persistent users; if previously seeded, explicitly reset first.

- `BenchmarkDayReportRange`: run the current implementation against the frozen #63 report fixture (12 cases): 0/150/1000 tasks and 1/7/42/93 days, stored snapshots, reopened dates, deletion, focus enrichment and foreign-account IDs. Its parity tests also check UTC/Tokyo/Los Angeles and a bounded read-query budget. `queries/op` counts SQL executions attributed to the report stage, not network round trips.
- `BenchmarkCalendarPerformance`: 150/1000 base tasks plus one bounded daily series, 1/7/42/93 days. `settled` measures CalendarCommand on pre-settled history; `unsettled` includes all bounded Settle batches followed by CalendarCommand. Every iteration restores a savepoint outside the timer, so cold work does not silently become a warm settled read. SQL result decoding and domain assembly are timed. `stage-queries/op` sums disjoint innermost operation counts; transaction/control SQL and uninstrumented work are excluded.
- The Calendar service workload reuses an existing transaction and connection; DB cache state is not measured or flushed. It excludes pool acquisition, account lock acquisition, per-batch commits, HTTP serialization and proxy RTT. It does **not** measure the full `WithTx` request lifecycle. It has fixed UTC request semantics; the seed/parity tests cover other zones. ANALYZE runs outside the timer. Tracer overhead is included, exporters are off.

Compare matching benchmark names between revisions. Scalar implementations remain only in behavioral parity tests. Routine benchmarks no longer emit `legacy_true` or `legacy_false` rows; rerun both revisions with the same current harness instead of mixing historical row names. Do not compare the new Calendar fixture with the different frozen report fixture. Do not extrapolate nanoseconds/op to HTTP p95/p99 or concurrent user capacity.

## Full transaction benchmarks

```sh
tests/performance/run.sh bench-transaction transaction-baseline
# Same fixture, machine and settings on the candidate:
tests/performance/run.sh bench-transaction transaction-candidate
tests/performance/run.sh compare .local/performance/transaction-baseline/benchmarks.txt .local/performance/transaction-candidate/benchmarks.txt
```

`BenchmarkTransactionalPerformance` adds 24 scenarios: 150/1000 base tasks × settled/unsettled × Calendar 1/7/42/93 days or weekly/monthly Reports. It calls the production `services.WithTx` wrapper, including pool acquisition, account lock SQL, all settlement batches and actual commits. It uses the fixed UTC clock `2030-03-20T12:00:00Z`. These are sequential uncontended transactions, without authentication, HTTP encoding, proxy RTT, scheduler hooks/workers or exporters; they are not HTTP latency or capacity tests.

The **transaction fixture v1** adds one daily series from January 17 through April 15 and three completed 25-minute focus sessions (February 12, March 12 and March 19) linked to a base task. The series is created at an earlier clock, leaving historical occurrences for settlement to materialize. Settled setup finishes catch-up first; unsettled setup leaves the 62-day history unfinalized. The requested Calendar range can still materialize future occurrences in either state. Report fixtures exercise current and previous-period focus totals. They do not yet cover every recurrence exception, reopened date or timezone transition.

Each measured iteration recreates and commits the same logical fixture, then completes synchronous `VACUUM (ANALYZE)`, **outside timing and allocation accounting**. This includes calibration iterations. CalendarPerformance performs the same maintenance before each size/state fixture transaction; it cannot vacuum inside its rollback/savepoint transaction. Maintenance runs only on the guarded disposable DB, with a two-minute deadline, and errors abort the run. Repeated ANALYZE alone can interrupt autovacuum without reclaiming dead rows; the harness now finishes reclamation itself. It does not use VACUUM FULL, truncate tables, change autovacuum settings, or reset statistics.

This maintenance policy changes the benchmark environment: do not mix old ANALYZE-only samples with new samples as evidence of an application speedup. Account/task IDs and physical DB layout are not a byte-identical snapshot; task IDs are random, and delete/reseed churn within Calendar fixture transactions can still affect cache/bloat/autovacuum. Connections are reused; the actual DB cache state is not measured or flushed. Setup is deliberately more expensive; use bounded `-benchtime=3x` samples as the runner does before longer experiments. Archived legacy benchmark results must not be compared directly with these rows.

| Metric | Meaning |
| --- | --- |
| `ns/op`, `B/op`, `allocs/op` | Full service transaction lifecycle; excludes fixture reset, request diagnostic initialization and metric extraction |
| `queries/op` | Executed pgx query calls plus individual batch statements, including BEGIN/COMMIT; excludes setup/cleanup. Not network round trips or internal SQL trigger statements |
| `tx/op` | Account-lock acquisitions across committed settlement/request transactions |
| `acquire-ns/op` | Pool acquisition duration delta; not solely contention wait |
| `lock-roundtrip-ns/op` | Settings-lock SQL round trip, including DB execution and transfer; not exact PostgreSQL lock wait |
| `lock-hold-ns/op` | Sum of account-lock hold durations through commit/rollback across batches |

Scheduler wake/broadcast callbacks are absent, so commit dirty-check/NOTIFY SQL is excluded as well as worker activity. The test-only tracer retains existing diagnostics and adds context-local query accounting; its overhead is included. Metrics are averaged across **all** iterations. The benchmark reports observed query counts; the separate [regression gate](regression.md) checks reviewed main measurements as exact per-operation ceilings, with semantic workload fingerprints. Before these benchmarks the runner verifies cold-state restoration, committed cursor progress, connection release, populated analytics results and cleanup isolation. Cleanup uses FK-ordered deletes scoped to the account created by this invocation; it never truncates tables. An occupied DB is rejected. A killed process can leave committed data: use the explicit `reset --discard-fixture` command before retrying. Do not run commands concurrently against this database.

The transaction output also records `settle-queries/op`, `settle-ms/op`, `materialize-queries/op`, `materialize-ms/op`, `calendar-read-queries/op`, `calendar-read-ms/op`, `analytics-queries/op` and `analytics-ms/op`. Each is averaged across all measured iterations, including zero-work iterations. Queries belong exclusively to the innermost stage: settlement excludes materialization queries; Analytics excludes its nested materialization and shared day-read queries. `calendar-read` groups day loading, live tasks, overlapping history and warnings; shared day loading also runs inside Analytics. Transaction/control SQL remains in total `queries/op`.

**Stage durations are inclusive of nested operations. Do not add these durations to infer total latency.** The new bounded `analytics.period` stage wraps the real Period service (including the previous-period comparison); it reuses the existing diagnostics and span budgets. This is the only production instrumentation addition; report semantics are unchanged.

Metadata now identifies each family separately: the frozen #63 report fixture with the current implementation, Calendar service fixture and transactional fixture. Each family logs its effective `pool.Config().MaxConns`; the runner copies these runtime lines into `environment.txt` alongside the raw samples. There is no shared hardcoded pool limit or fixture version applied to all families. Cache policy is recorded as no flush and state as unmeasured. Earlier timing tables describe the earlier instrumentation, so rerun both baseline and candidate with the same harness for comparisons.

## CI correctness checks

The `Performance infrastructure correctness (Postgres)` CI job runs the shell runner regressions, starts the dedicated Compose database, runs `run.sh test` sequentially, and calls `run.sh down` with `if: always()` even when startup or tests fail. It has a ten-minute timeout and runs no benchmarks. This checks the deterministic generator/fingerprint, cleanup, cold restoration, populated analytics and operation accounting as well as the real Compose lifecycle. It also runs all 24 transactional [SQL/transaction regression gates](regression.md), with strict metric coverage and input/output fingerprints; `run.sh regression-record` is an explicit local reporting mode and is forbidden in CI. Timing thresholds are not PR gates; separate [scheduled suites](automation.md) collect advisory timings and bounded load results. Local execution without Docker does not establish Compose validation; check this job's result on the exact PR commit.

## Persistent fixture and EXPLAIN path

```sh
tests/performance/run.sh reset --discard-fixture
tests/performance/run.sh seed small settled
tests/performance/run.sh explain
# Save the results before reset or seeding another profile.
tests/performance/run.sh down
```

`seed [small|medium|large|heavy] [settled|unsettled]` creates a manifest and runs ANALYZE. Defaults: seed 65, clock `2030-03-20T12:00:00Z`, fixture version 1. The standalone Go command also accepts `-seed` and `-as-of`; it requires the guarded environment/URL from `run.sh`.

| Profile | Accounts | Base tasks/account | Base tasks |
| --- | ---: | ---: | ---: |
| small | 10 | 100 | 1,000 |
| medium | 100 | 100 | 10,000 |
| large | 1,000 | 100 | 100,000 |
| heavy | 10 | 10,000 | 100,000 |

Accounts rotate UTC, America/Los_Angeles and Asia/Tokyo. Tasks span 62 days before through 30 days after the fixed local date, vary priority, and include completed historical tasks. Domain services generate task events and, for settled fixtures, snapshots/cursor progression. Dates cover the spring DST transition for the default clock. Credentials cannot authenticate; there is no API, scheduler, push, email or telemetry exporter in this path.

The manifest records profile/version/seed/clock, account IDs/zones, table counts, schema version, logical fingerprint, setup duration including ANALYZE, and database bytes. Account IDs are deterministic. Domain task/event IDs remain random; the fingerprint hashes stored task/event/snapshot projections excluding those IDs and DB wall-clock defaults. It is a logical comparison for this fixture, not a complete physical dump checksum. A changed domain projection may legitimately change the fingerprint. `seedMs` and `databaseBytes` are environment-dependent, not fingerprint inputs.

`explain.json` contains `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` for the snapshot summary and scheduled-task query shapes on the first seeded account and its populated dates. The scheduled-task plan uses the production query, including the grouped focus totals for the selected tasks. It uses a read-only transaction, no arbitrary user-supplied SQL, and no production connection. Plans are examples, not full request or transfer timings. For a different range/skew, add a named bounded scenario with explicit parameters rather than drawing conclusions from this one.

### Task focus totals

`TestPerformanceTaskFocusPlans` compares the SQL from `e57cf1a` with the actual repository reads in one PostgreSQL transaction. It compares every task field and the order of the rows. The fixture includes 1,000 base tasks, 100 recurring occurrences, multiple focus durations, breaks, a paused session and a second account with focus on the same task ID. The test checks the plan for one grouped focus aggregation and logs timing and buffer counts.

One local run on PostgreSQL 18.3 produced the following results. Execution times are medians of six alternating pairs after one warm-up per query. Shared buffer hits are from the first measured pair for the whole statement. Both statements recorded zero shared reads for that pair.

| Query | Rows returned | Focus aggregate executions, before → after | Shared buffer hits, before → after | PostgreSQL execution ms, before → after |
| --- | ---: | ---: | ---: | ---: |
| Task list, first page | 100 | 200 → 1 | 13,352 → 716 | 50.627 → 2.522 |
| Scheduled tasks, 42 days | 1,099 | 2,198 → 1 | 147,595 → 8,086 | 694.105 → 35.394 |

To reproduce the comparison and save all four JSON plans from the performance suite, run from the repo root:

```sh
tests/performance/run.sh up
mkdir -p .local/performance/task-focus
TASK_FOCUS_PLAN_DIR="$PWD/.local/performance/task-focus" tests/performance/run.sh test
```

## Reporting

Archive manifest, raw benchmark samples, environment text, EXPLAIN JSON and a short Markdown assessment. Also record CPU/RAM/disk/container limits, PostgreSQL settings/indexes, commit and dirty status, topology/RTT, cache policy, telemetry mode, concurrency, exact command and parity result. The runner records available software metadata; hardware/RTT and controlled cache evidence remain operator inputs. Keep no real credentials or production data in artifacts. Do not commit large dumps/raw plans.

## Controlled comparisons and HTTP load

Use [`controlled.md`](controlled.md) for paired, alternating baseline/candidate Go benchmarks with a shared harness. Use [`load.md`](load.md) for Phase 2 k6 smoke/read/mixed profiles, authentication, guardrails, artifacts and measurement limits. Both commands share the existing cross-worktree database lock. Experiments are available through **Manual performance experiments** and the [conditional nightly/weekly workflow](automation.md); ordinary PR CI checks infrastructure correctness and deterministic SQL/transaction budgets with semantic equivalence, without timing thresholds.

## Performance review guidelines

These are review principles, not mandatory lint IDs:

- Avoid per-row SQL when set-based operations preserve behavior; reuse loaded data instead of issuing redundant queries.
- Fetch only necessary rows/columns with bounded ranges and tenant filters. Inspect query plans and indexes before assuming that a JOIN, batch or cache improves performance.
- Require equivalent business results and persisted state, plus before/after evidence on the same workload. Test multiple sizes and distributions, including small and heavy accounts.
- Record query counts and relevant stage timing for N+1-prone flows. SQL statement counts are not network round trips, and inclusive stage durations must not be added into total latency.
- Preserve transaction consistency, cancellation, authorization, idempotency, event ordering, historical snapshots and scheduler behavior. Existing recurrence, timezone, history and concurrency correctness tests remain required.
- Avoid speculative caching, parallel SQL on a single transaction and concurrency changes without measurements supporting them.

## Deferred scope

The proposal is retired with the following work explicitly deferred, not marked complete:

- Richer reusable and transaction fixtures for reopened history, recurrence exceptions, timezone switches, DST folds/gaps and additional focus cases. Existing #63 report parity fixtures remain in use; the new fixtures do not replace their correctness coverage.
- Controlled historical pre-C/post-C acceptance comparisons. The current runner and baselines do not retrospectively validate the original optimization; larger generator profiles remain unvalidated until measured.
- Stress, spike, soak, open-arrival and separate-host capacity experiments. Bounded local k6 profiles do not establish production capacity.
- Mandatory timing regression thresholds, after runner variance and an appropriate controlled environment have been established. Scheduled experiments now collect advisory evidence.
- Cross-day snapshot/event write batching, only after new measurements and ordering/idempotency proof.
- Release-specific production validation of cancellation/failures, latency, query counts, pool/lock pressure and scheduler behavior. Follow the [monitoring runbook](../../deploy/monitoring.md); repository tests do not establish live acceptance, and synthetic production load is out of scope.

A new host RAM/disk collector, dashboard or paid telemetry is outside this testing scope and deferred. The existing [resource alert audit](../../deploy/lightsail/resourceAlerts.md) is a reference for a future operational decision, not an installation requirement. CI regression gates do not monitor production memory or storage.
