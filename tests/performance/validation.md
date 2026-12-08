# Local validation — 2026-12-03

Initial Phase 1 infrastructure validation for PR #65, after merging main `99cb37772af7c1e124a51e6e5f845a7d8e375abc`. This is harness evidence and an exploratory post-C service measurement, not a controlled production before/after study. Measurements ran from the implementation worktree; later changes only corrected test cleanup/assertions and documentation.

## Environment and checks

- Linux amd64; host CPU reported AMD EPYC 9V74, Go benchmark suffix 9. Container memory visible approximately 9.7 GiB; exclusive CPU/disk allocation and RTT were not characterized.
- Go 1.26.0; PostgreSQL 18.3 compiled locally, loopback TCP, dedicated credentials/database and required marker. Docker was unavailable: the Compose startup/teardown path was syntax/review checked, not executed here. PostgreSQL was built without ICU/readline/zlib; production configuration parity is not assumed.
- Go `go test -race -count=1 ./...`: pass without DB variables, and pass with three isolated controller/services/scheduler test DBs plus the dedicated performance DB. Controllers integration package completed in approximately 67 seconds.
- `go vet ./...`, `go build ./...`, repository Go format/architecture checks and golangci-lint v2.11.4: pass.
- Existing `TestRangeReports*`: pass, including frozen legacy parity, three zones, query budgets and legacy snapshot IDs.
- New fixture test: repeated rolled-back domain seed produces the same logical fingerprint and expected table counts; populated snapshot reads succeed; seeding an occupied database is rejected.
- Explicit `reset` without `--discard-fixture`: rejected before Docker invocation. Exact URL/environment/credential allowlist tests: pass.
- Review caught missing transaction cleanup on a failing fixture assertion. Reproduced with an already-seeded DB: test timed out in pool.Close after 3 seconds. With deferred rollback, it exits with the intended nonempty-DB error in 0.018 seconds. Successful DB fixture tests and the full unit/race suite reran after the fix.

## Persistent small fixture

Command: guarded `go run ./cmd/perfseed -profile small -state settled` followed by `go run ./cmd/perfseed -explain`.

| Field | Observed value |
| --- | --- |
| Fixture version / seed | 1 / 65 |
| Clock | 2030-03-20T12:00:00Z |
| Schema revision | 22 |
| Accounts / settings | 10 / 10 |
| Tasks / events | 1,000 / 1,160 |
| Snapshots / entries | 620 / 620 |
| Series / focus sessions | 0 / 0 |
| Seed + ANALYZE | 1,390 ms (single sample) |
| Database size | 79,176,207 bytes, includes preceding benchmark churn; not clean fixture storage cost |
| Logical fingerprint | `63b5fcd9caea0204a363f181ade6dacde539624e7f721e125761960f75236323` |

Both snapshot-summary and scheduled-task EXPLAIN ANALYZE JSON plans were produced successfully on the seeded DB. No production statements were run. Medium/large/heavy seed time, clean storage cost, repeat seed across separate clean databases and additional query distributions remain unmeasured.

## Repeated benchmark smoke

Executed on an empty performance DB after parity tests:

```sh
go test ./internal/services -run '^$' \
  -bench 'Benchmark(DayReportRange|CalendarPerformance)$' \
  -benchtime=3x -count=6 -benchmem -timeout=30m
```

All 40 scenario combinations completed (240 sample lines), approximately 70 seconds total. The table gives benchstat medians for selected 42-day cases, with its displayed uncertainty. Three iterations per sample is small; other validation work was not rigorously isolated. Especially empty/small workloads show high variance. These numbers demonstrate executable measurement, not an acceptance SLO.

| Workload | Tasks | Median time/op | Query metric/op |
| --- | ---: | ---: | ---: |
| Frozen legacy report range | 150 | 46.38 ms ±11% | 200 |
| Current report range | 150 | 12.19 ms ±17% | 5 |
| Frozen legacy report range | 1,000 | 574.4 ms ±10% | 825 |
| Current report range | 1,000 | 353.5 ms ±7% | 5 |
| Calendar, pre-settled | 150 | 14.09 ms ±28% | 75 stage queries |
| Calendar + cold settlement | 150 | 61.88 ms ±10% | 363 stage queries |
| Calendar, pre-settled | 1,000 | 34.87 ms ±15% | 75 stage queries |
| Calendar + cold settlement | 1,000 | 230.9 ms ±4% | 934 stage queries |

The two benchmark families use different fixtures and must not be compared against each other. The legacy/current report pair runs on identical transaction state and has separate parity tests. New Calendar samples restore their savepoint before every iteration, include bounded recurrence materialization, and exclude per-batch commits, account locks/pool acquisition and HTTP/proxy costs. Query reductions do not imply proportional elapsed-time reductions; the existing task projection still includes correlated subplans.

## Not established

No production rollout/cancellation/correlation verification, HTTP p95/p99, throughput, capacity, concurrent load, isolated D/E optimization comparison, k6 execution, frontend/browser validation, or Docker lifecycle execution is claimed. Phase 1 richer fixtures/full request baselines and Phases 2–3 remain tracked in the proposal. Use the runbook on controlled hardware and retain raw samples/environment metadata before using timing as a regression gate.

## Continuation: committed Calendar and analytics baselines

The next Phase 1 slice was measured after merging main `7861b35` (worktree HEAD `d75c0fe` plus the transaction benchmark changes). No production code/schema changed. The original service measurements above remain a different fixture and measurement boundary.

- Go 1.26.0, local PostgreSQL 18.3, Linux amd64, reported AMD EPYC 9V74, benchmark suffix 9, approximately 9.7 GiB visible RAM. PostgreSQL was built without ICU/readline/zlib; pool maximum 4, shared_buffers 128 MB and max_connections 100 (default local configuration). Docker is still unavailable, so Compose lifecycle is not claimed.
- Transaction fixture v1, seed 65, fixed UTC clock `2030-03-20T12:00:00Z`, 150/1000 base tasks plus bounded recurrence and three completed focus sessions. Setup recreates and commits logical data and runs ANALYZE outside measurement. Physical layout/cache/autovacuum are uncontrolled; random task IDs are not a physical snapshot.
- Scheduler callbacks/workers and telemetry exporters are off. The measured `WithTx` path includes acquisition, account locking, settlement batch commits and domain assembly. Scheduler dirty-check/NOTIFY SQL, authentication, HTTP and proxy costs are excluded. Query counts include transaction/control SQL and are not comparable to the previous `stage-queries/op` metric.
- Targeted PostgreSQL tests first failed on missing recurrence/focus data, then passed with the richer fixture: repeated cold restore, persisted settlement cursor, no acquired connection after request, foreign-account cleanup isolation and exact current/comparison focus totals for week/month.
- Runner regression reproduced publishing partial output on benchmark failure. The updated runner publishes samples and environment together only after success, rejects existing labels, and rejects a successful command with no benchmark samples. `bash tests/performance/run_test.sh` passes using controlled command stubs; it does not claim Docker validation.

Executed directly against the guarded local database:

```sh
go test ./internal/services -run '^$' \
  -bench '^BenchmarkTransactionalPerformance$' \
  -benchtime=3x -count=6 -benchmem -timeout=30m
```

All 24 combinations completed: 144 sample lines, three iterations each, about 320 seconds including untimed setup. Below are selected benchstat medians and its displayed uncertainty. Other compilation/unit/lint work overlapped part of this exploratory run; the high variance (including smaller fixtures sometimes appearing slower) prohibits scaling/speedup conclusions. These are executable baseline examples, not acceptance thresholds.

| Workload | Base tasks | State | Median time/op | SQL queries/op | Transactions/op |
| --- | ---: | --- | ---: | ---: | ---: |
| Calendar 42 days | 150 | settled | 80.97 ms ±57% | 103 | 1 |
| Calendar 42 days | 150 | unsettled | 104.5 ms ±11% | 636 | 2 |
| Calendar 42 days | 1,000 | settled | 48.97 ms ±29% | 103 | 1 |
| Calendar 42 days | 1,000 | unsettled | 321.9 ms ±20% | 1,207 | 2 |
| Weekly report | 1,000 | settled | 69.74 ms ±30% | 87 | 1 |
| Monthly report | 1,000 | settled | 136.3 ms ±7% | 342 | 1 |
| Weekly report | 1,000 | unsettled | 519.7 ms ±12% | 1,191 | 2 |
| Monthly report | 1,000 | unsettled | 393.6 ms ±13% | 1,446 | 2 |

The stable query counts expose work to investigate; they do not by themselves justify a rewrite or index. A controlled pre-C/full-request comparison, richer edge cases, k6, scheduler-enabled workloads and capacity measurements remain open. Run performance packages sequentially through the runner; ordinary integration packages use separate databases.

Final verification rerun on 2026-12-04: full `go test -race -count=1 ./...` passed with separate controller/services/scheduler PostgreSQL databases (controllers ~71 seconds), followed by sequential race runs of the performance fixture package and `TestPerformanceTransaction*` against the guarded performance database. The final performance DB had zero users after cleanup. `go vet ./...`, `go build ./...`, Go format/architecture checks, golangci-lint v2.11.4 and shell artifact regressions passed. Frontend/browser and real Docker lifecycle were not run locally for this backend test-only continuation.

## Review follow-up: operation attribution, correctness CI and runner coordination

On 2026-12-04, full isolated PostgreSQL integration/race tests, sequential performance tests, Go vet/build, format/architecture, golangci-lint and shell runner regressions passed again. All 64 benchmark combinations (24 frozen report, 16 Calendar service, 24 transaction) ran with two iterations each as a smoke check (~42 seconds); this is not a new statistically controlled timing baseline.

The unsettled 1,000-task monthly transaction now reports 1,446 queries/op split into 917 settlement, 273 materialization, 165 shared Calendar/day reads, 85 direct Analytics queries, and 6 account-lock/transaction-control statements. The sample reported ~222 ms settlement, ~34 ms materialization, ~89 ms shared reads and ~127 ms Analytics. These inclusive stage durations overlap and MUST NOT be summed. `analytics.period` adds bounded instrumentation around Period; the old timing tables predate this instrumentation.

Regression checks cover nested exclusive query attribution, inclusive durations, averaging across iterations, export allowlisting, competing worktree reset rejection, release after command failure, artifact publication, and required runtime metadata for each selected family. Go parent benchmark logs require `-v`; the runner now enables it and refuses publication if any selected family's metadata is missing. A separate verbose PostgreSQL smoke verifies real family log output, rather than relying only on shell stubs.

CI now includes a dedicated `performance-correctness` job with Compose startup, sequential correctness tests, shell regressions and `if: always()` teardown, without timing benchmarks. Docker remains unavailable in the local environment; successful Compose execution must be confirmed from that job on the pushed commit. The host-local runner lock is shared per OS user across worktrees, but direct Go/SQL commands bypass it; stale locks after unhandled termination require manual verification/removal.

## Controlled v2 maintenance validation (2026-12-08)

Local PostgreSQL 18.3 in Docker, Go 1.26 and Apple M5: an investigation captured
benchmark ANALYZE waiting on autovacuum, followed by cancellation of the same
autovacuum PID on task_events and daily_plan_entries. The harness now completes
synchronous VACUUM (ANALYZE) outside timing; see controlled.md for boundaries.
The new regression failed with 368,640 bytes of reclaimable probe heap under the
old setup and passed with maintenance, with probe autovacuum disabled.
Review follow-up: the regression now also disables probe heap truncation and
requires its manual `vacuum_count` to advance, polling fresh autocommit statistics
for at most five seconds. Retained allocated pages no longer imply failure.
With this assertion, temporarily restoring ANALYZE-only maintenance fails with
`before=0 after=0`; VACUUM (ANALYZE) passes with truncation disabled.

Both sides used production SHA `eb192b9b43713075639c73129cef6e79462abee6` and
the identical updated harness: all 40 semantic preflight cases and 480 measured
samples completed, with unchanged per-case query counts. Absolute baseline vs
candidate median differences exceeded 10% in 3/40 cases (previous v1 run: 27/40);
the median-difference range was -10.00% to +13.64% (previously -48.47% to +70.39%).
Benchstat detected no significant sec/op difference for any case (six samples per
side). This is a local repeatability check, not a production speedup claim or a
portable noise threshold; the v1 and v2 runs were not randomized against each
other and background/thermal/cache conditions remain uncontrolled.

Artifacts: `.local/performance/vacuum-v2-same-sha-20261208/` contains raw samples,
the exact captured harness/checksums, semantic evidence and `comparison.txt`.
The final source additionally bounds regression-probe cleanup to 30 seconds;
that test-cleanup-only edit does not change the benchmark paths captured here.
