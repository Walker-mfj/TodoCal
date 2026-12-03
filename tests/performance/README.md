# Local performance measurements

This is the first implementation slice of [the performance plan](../../docs/architecture/performanceTestingProposal.md): isolated PostgreSQL, deterministic domain fixtures, report parity/query budgets, Calendar service benchmarks and representative SQL plans. It does not change production behavior. HTTP/k6, capacity claims, a manual CI workflow and Stage D/E optimizations remain follow-ups.

## Requirements and safety

Use Docker Compose v2, Go from `apps/api/go.mod`, Bash and an unused local port 55439. PostgreSQL is pinned to 18.3 (matching the development/deployment major); benchstat is pinned in `benchstat.version`. Run from the repository root. No Better Stack credentials are needed.

The runner ignores application database URLs and Compose overrides. Its dedicated `todocal-performance` project owns its volume, local-only credentials and loopback port. The Go entrypoint checks the exact target, `PERF_ENV=performance`, and a database comment installed by `init.sql` **before migration**. This guards accidental targeting; it is not a defense against a privileged operator deliberately impersonating that database. Never port-forward production onto the performance port. No general-purpose SQL reset command exists. Seed refuses nonempty account data. All seed changes are committed together; on failure they roll back. A failed post-commit ANALYZE/output operation requires explicit reset before retry.

Do not run two performance commands concurrently, or the existing services integration suite against this DB: that suite resets schemas. The fixed project/port intentionally allows one local run at a time. Stop the runner before reset. `down` preserves data; only `reset --discard-fixture` removes the dedicated volume. Large/heavy setup can be slow because it uses domain mutations; the seeder has a 30-minute cap. Start with small and record setup cost first.

## Benchmark path: empty database, rollback fixtures

```sh
tests/performance/run.sh up
tests/performance/run.sh test
tests/performance/run.sh bench baseline
# Check out/build the candidate with the same harness and conditions, then:
tests/performance/run.sh bench candidate
tests/performance/run.sh compare .local/performance/baseline.txt .local/performance/candidate.txt
```

The runner executes six independent samples of three measured iterations, fails if tests/benchmarks fail or none run, and keeps raw output and environment metadata under `.local/performance/`. These small samples are a reproducibility starting point, not a timing gate. Increase iterations/duration on controlled hardware before drawing optimization conclusions. Keep the exact command with each report. The benchmark path requires no persistent users; if previously seeded, explicitly reset first.

- `BenchmarkDayReportRange`: reuse the unchanged #63 frozen legacy/current pair: 0/150/1000 tasks and 1/7/42/93 days, stored snapshots, reopened dates, deletion, focus enrichment and foreign-account IDs. Its parity tests also check UTC/Tokyo/Los Angeles and a bounded read-query budget. `queries/op` counts SQL executions attributed to the report stage, not network round trips.
- `BenchmarkCalendarPerformance`: 150/1000 base tasks plus one bounded daily series, 1/7/42/93 days. `settled` measures CalendarCommand on pre-settled history; `unsettled` includes all bounded Settle batches followed by CalendarCommand. Every iteration restores a savepoint outside the timer, so cold work does not silently become a warm settled read. SQL result decoding and domain assembly are timed. `stage-queries/op` sums disjoint innermost operation counts; transaction/control SQL and uninstrumented work are excluded.
- The new Calendar workload has a warm DB/cache/connection and an existing transaction. It excludes pool acquisition, account lock acquisition, per-batch commits, HTTP serialization and proxy RTT. It does **not** measure the full `WithTx` request lifecycle. It has fixed UTC request semantics; the seed/parity tests cover other zones. ANALYZE runs outside the timer. Tracer overhead is included, exporters are off.

Compare matching benchmark names between revisions. Legacy/current appear as separate rows in the same file. For a statistical paired comparison, split those samples into two files and normalize the `legacy_true`/`legacy_false` name segment to the same label; keep every other dimension fixed. Do not compare the new Calendar fixture with the different frozen report fixture. Do not extrapolate nanoseconds/op to HTTP p95/p99 or concurrent user capacity.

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

`explain.json` contains `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` for the snapshot summary and scheduled-task query shapes on the first seeded account and its populated dates. The task plan includes real `TaskColumns`, including correlated enrichment. It uses a read-only transaction, no arbitrary user-supplied SQL, and no production connection. Keep these shapes synchronized with `planningRangeRepository.go`. Plans are examples, not full request or transfer timings. For a different range/skew, add a named bounded scenario with explicit parameters rather than drawing conclusions from this one.

## Reporting and remaining work

Archive manifest, raw benchmark samples, environment text, EXPLAIN JSON and a short Markdown assessment. Also record CPU/RAM/disk/container limits, PostgreSQL settings/indexes, commit and dirty status, topology/RTT, cache policy, telemetry mode, concurrency, exact command and parity result. The runner records available software metadata; hardware/RTT and controlled cache evidence remain operator inputs. Keep no real credentials or production data in artifacts. Do not commit large dumps/raw plans.

Remaining Phase 1 work: richer reusable fixtures for focus, reopened history, recurrence exceptions, timezone switches and DST folds/gaps; full transactional Calendar/settlement and analytics measurements; controlled pre-C/post-C reporting. Existing #63 fixtures remain the source of report correctness coverage and are not replaced. Larger profiles are available but unvalidated until measured. Phase 2 adds isolated authenticated k6 workloads; Phase 3 may automate stable query regressions and manual runs after local validation. No normal PR timing threshold or production load is introduced.
