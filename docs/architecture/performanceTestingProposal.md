# Performance testing infrastructure proposal

Status: initial Phase 1 implementation in PR #65. PR #63 is merged into the base. See [the executable local runbook](../../tests/performance/README.md) for implemented commands, safety guards, fixtures and measurement limits. This document retains the broader acceptance plan and A–C rollout checklist. Full transaction Calendar/settlement and weekly/monthly analytics benchmarks are now executable, with recurring and focus fixtures restored per iteration. Controlled Go comparisons, isolated HTTP/k6 and manual CI experiments are available, and [deterministic regression gates](../../tests/performance/regression.md) protect 24 full-transaction cases in ordinary CI. Richer edge-case fixtures and controlled timing thresholds remain outstanding; Stage D/E read batching is implemented on top of #65; see [measurement and scope](../../tests/performance/stageDE.md). Per-day settlement entry writes and group enrichment are now batched; see [scope and measurements](../../tests/performance/settlementBatches.md). Cross-day snapshot/event batching remains deferred. No production speedup or capacity is claimed.

## 1. Goals and technology choices

Establish reproducible before/after measurements at SQL, repository/service and HTTP levels; detect N+1 and scaling regressions; identify capacity limits without synthetic traffic on production. Fewer queries alone are not success: compare total elapsed time, transferred rows, allocations, DB resource use and correctness. Prefer set-based reads and bounded batches, not merely pipelining N separate statements. Do not force a large join across independent one-to-many relationships; compare pre-aggregation, joins and narrow batches.

Use Go testing.B, benchstat (pinned development tool), PostgreSQL EXPLAIN (ANALYZE, BUFFERS), Docker PostgreSQL and Grafana k6 with TypeScript. No new Python runtime, production dependencies, Grafana server or Prometheus. Better Stack remains the production observability system. Reuse existing integration fixtures, migration runner, DB driver, authentication and benchmark helpers where practical; inspect existing repo conventions before introducing paths or libraries.

## 2. Proposed layout and workflow

Initial implemented layout (see the runbook for the narrower current scope):
- apps/api/cmd/perfseed: Go command backed by apps/api/internal/perftest; guarded local seeding and read-only EXPLAIN.
- Benchmarks in *_test.go beside relevant repository/service code, following existing integration build tags.
- tests/performance/: isolated Docker Compose configuration, command runner, pinned benchstat and README. k6 scenarios are not implemented yet.

Workflow: start isolated DB -> apply current migrations -> generate fixture -> validate invariants and ANALYZE -> capture fixture manifest -> run baseline -> restore identical fixture for candidate -> compare results -> archive report. Seed and setup time are excluded from request measurements. Offer repeatable commands for local users and a manual CI workflow later. Pin PostgreSQL major version to target deployment and record tool versions.

## 3. Isolation and safety

Use a disposable local Docker PostgreSQL instance/volume (e.g. todocal_perf), dedicated credentials and ports, with no production connectivity or secrets. Do not reuse dev/E2E databases by default. Fail closed before any destructive operation: explicitly require performance environment, allowlisted target and dedicated marker/credentials; never rely solely on database name. Require explicit reset for destructive operations; teardown only owned resources. Bind local services to loopback or private network; stage load tests only on authorized isolated hosts with capped VUs, duration and rate, timeout and abort conditions. Disable real email, push and external integrations; use test sinks when testing scheduler. No copied production user data, tokens, task titles or PII. Never run EXPLAIN ANALYZE on production writes; use disposable test DB for mutating plans.

## 4. Data generator

Generate synthetic data in Go with a fixed seed, fixed as-of clock, stable ordering/IDs where feasible and versioned profile. Reuse domain construction/validation and existing fixtures for complex recurrence, settlement and history; bulk insert/COPY for high-volume simple records only after enforcing equivalent invariants. Avoid a second independent domain implementation. Create accounts, settings/timezones, groups, tasks, task events, focus sessions, recurrence series/exceptions, historical snapshots and reopened days as needed for the scenario. Ensure tenant boundaries, foreign keys, revision consistency, snapshot immutability and historical attribution, valid intervals and deterministic ordering. Cover missing/deleted groups/tasks only where allowed by real domain behavior. Use a mix of completed/pending/missed tasks, historical/current/future dates, skewed per-user counts, multiple timezones and DST transitions. Do not pre-materialize unbounded recurring series. Generate settled and unsettled fixtures separately; include long-idle catch-up. Validate via existing domain/API integration checks and row-count/invariant checks. Record seed, profile version, as-of time, schema revision, per-table counts and logical fixture fingerprint. Run ANALYZE after seeding. Use isolated accounts and test-only credentials for load tests; authenticate through supported flow before measured scenarios unless measuring auth itself; keep secrets out of logs and artifacts.

## 5. Dataset profiles (initial illustrative targets)

| Profile | Accounts | Tasks/account | Total tasks |
| --- | ---: | ---: | ---: |
| Small | 10 | 100 | 1,000 |
| Medium | 100 | 100 | 10,000 |
| Large | 1,000 | 100 | 100,000 |
| Heavy user | 10 | 10,000 | 100,000 |
| Extra large (optional) | 10,000 | 100 | 1,000,000 |

Counts describe persisted tasks, not all related rows or virtual users; configure recurrence density, history depth, sessions/events per task and hot-account skew independently. Start with small/medium; measure seed time and storage before enabling larger profiles. Calendar baseline must include #63's date ranges (1/7/35–42/93 days), relevant task counts (0/150/1000), settled reads, reopened dates, overlapping history and cold materialization/settlement. Distinguish total DB cardinality from selected rows per request. Add multi-account concurrent reads/writes and scheduler interference as separate scenarios. Profile sizes and workload weights are hypotheses until validated with safe aggregate telemetry.

## 6. Go benchmark and query regression

Start with CalendarCommand and DayReport; later recurrence, settlement, analytics and scheduler based on measured bottlenecks. Benchmark actual DB-backed service/repository paths, not mocks; keep pure assembly microbenchmarks separate. Compare implementations using identical inputs and equivalent outputs; run parity tests before performance comparisons. For stateful workloads restore equivalent initial state outside timed section, or use disjoint pre-seeded accounts with equivalent data; do not accidentally benchmark warm settled reads after first iteration. Separate setup, connection warm-up and cleanup; document cache state (warm versus deliberately cold in disposable environment). Run repeated samples with same hardware, Go version, DB settings, indexes, pool configuration, topology and telemetry settings. Avoid unrelated background processes. Measure wall time including connection acquisition, SQL, row scanning and domain assembly. Keep concurrent benchmarks separate from single-operation benchmarks.

Illustrative invocation (adapt paths/build tags to existing conventions):

    go test ./internal/... -run '^$' -bench 'Benchmark(Calendar|DayReport)' -benchmem -benchtime=3s -count=10

Capture baseline and candidate output, compare with benchstat using matching benchmark names, dataset and settings. Report ns/op, B/op, allocs/op, queries/op and optionally rows/op, pool wait and lock timing where available. Count actual SQL executions via existing tracer/test instrumentation, including repeated statements in a batch; document treatment of transaction/control statements and distinguish round trips from SQL statement count. Track operation-stage counts without global races or high-cardinality labels. Query-count assertions should target bounded scaling and exclude unrelated stages only explicitly. Keep telemetry overhead measured separately. Go benchmark averages are not HTTP p95/p99. A latency threshold requires baseline evidence; do not enforce arbitrary numbers on noisy shared CI. Record uncertainty and meaningful effect sizes; do not infer a speedup from one run.

## 7. SQL analysis

Use EXPLAIN (ANALYZE, BUFFERS) for representative query parameters on the seeded test DB. Inspect actual vs estimated rows, loops, scans, joins, sort/hash spill, shared hits/reads, planning and execution time. A sequential scan may be optimal. Explain mutating queries only on disposable state, with rollback where appropriate (not all side effects are reversible). EXPLAIN executes the statement and adds overhead; it does not measure full client transfer/decoding or HTTP latency. Compare total statement cost, result cardinality, indexes and application timing; check pg_stat_statements if available in the isolated environment without requiring new production extensions. Avoid speculative indexes and verify write cost.

## 8. k6 HTTP load testing

k6 is a standalone load generator with a Go engine and JavaScript/TypeScript scripts, not a Next.js or Go application library. Pin a tested k6 version with native TypeScript support; run via CLI or Docker. Use real API contracts and authentication after inspecting current routes; do not add a production auth bypass. Use distinct virtual-user accounts and test credentials from the fixture manifest, safe setup and cleanup. Use supported API mutations and unique IDs/idempotency semantics. Validate responses beyond status where useful, and report business-check failures independently of HTTP errors.

Initial scenarios: smoke (1–2 VUs), average load, stress/ramp, spike, soak (optional), capacity/breakpoint (optional and explicitly capped). Read-only Calendar/Reports first; then mixed workloads (illustrative: Calendar 40%, tasks 25%, reports 15%, task mutations 10%, focus 5%, other 5%). Add realistic think time, date-range mix and account skew; do not mistake configured VUs for requests/sec or unique real users. Use arrival-rate executor when measuring target throughput and report dropped iterations; closed-loop VUs for interactive user behavior. Set rate/VU/time ceilings, failure abort thresholds and request timeouts. Reset fixture between comparisons involving writes; record whether scheduler enabled. Measure direct API separately from full Cloudflare/proxy path when relevant. Run load generator on a separate host for capacity claims and monitor its own resource saturation.

Collect p50/p95/p99 HTTP latency by endpoint/scenario, throughput, failed requests/checks, dropped iterations, CPU/RAM/disk I/O, DB connections/pool wait, lock wait/hold, query counts and stage durations. Verify no duplicate events, data corruption or cross-account access after mixed tests. Define thresholds from measured baseline and product goals; use generous smoke safety ceilings initially. Compare same workload, duration, hardware, DB snapshot and software revision. No synthetic traffic against production.

Implementation scope: the current [load runner](../../tests/performance/load.md) provides bounded smoke/read/mixed closed-VU profiles, native JavaScript modules, per-endpoint latency/error/business metrics, API CPU/RSS samples and SQL correctness checks. Stress/spike/soak, skewed heavy-account profiles, arrival-rate saturation, full DB/pool/disk telemetry and separate-host capacity testing remain follow-up experiments.

## 9. Baseline and reporting

Store lightweight Markdown/JSON summaries or CI artifacts, not large DB dumps or raw sensitive logs. Include commit SHA, baseline/candidate identifiers, fixture manifest, clock, hardware (CPU/RAM/disk), deployment topology and RTT, OS, PostgreSQL/Go/k6 versions, pool/index settings, telemetry config, cache state, warm-up, repetitions, concurrency/rate and duration. Report per-scenario metrics with sample counts, uncertainty, parity checks and known limits. Keep query plans redacted. Compare latency and resource changes with query counts; justify chosen implementation by evidence. The historical #63 incident is motivation, not a current baseline. Reuse bounded query counters/operation spans and BenchmarkDayReportRange from #63; do not duplicate the legacy parity fixture. Basic benchmarks can run without Better Stack.

## 10. CI and developer workflow

Phase 1: local documented commands and reproducible fixtures, DB-backed Go benchmarks, SQL analysis. Reuse existing CI integration harness only where isolation and resource limits are assured.
Phase 2: isolated API + k6 scripts and manual workflow_dispatch with validated profiles, fixed runner limits, cancellation/timeouts and artifact upload; pin images/tools and never expose production credentials. No automatic provisioning of a new cloud server initially.
Phase 3: stable deterministic query-count regression checks in relevant integration tests; optional scheduled or manual heavier comparisons on controlled hardware. Do not gate normal PRs on noisy timing until variance and baseline are understood. No stress/soak on every CI run. Record and review baseline updates; clean resources on failure.

## 11. Performance guidelines (proposed review rules, not mandatory lint IDs)

- PERF001: avoid per-row SQL in loops when a set-based operation preserves behavior.
- PERF002: reuse loaded data; avoid redundant queries.
- PERF003: fetch only necessary rows/columns; use bounded ranges and tenant filters.
- PERF004: inspect plans/indexes for critical queries; do not assume JOIN, batch or cache wins.
- PERF005: performance changes require equivalent results and before/after evidence.
- PERF006: test multiple data sizes/distributions, including small and heavy accounts.
- PERF007: record query counts and relevant stage timing for N+1-prone flows.
- PERF008: preserve transaction consistency, cancellation, authorization, idempotency and domain invariants.
- PERF009: no speculative cache, parallel SQL on a single transaction, or concurrency changes without evidence.

Apply as developer/AI review guidance first; integrate with existing repo guidelines after review. Exceptions should be justified (bounded loops, write semantics, etc.).

## 12. Implementation sequence and acceptance

- [x] Phase 1a: audit existing fixtures, migrations, benchmark helpers and repo conventions; agree final layout and safety guards. Dedicated performance DB cannot point to production; seed/reset commands documented.
- [ ] Phase 1b: deterministic profiles generate valid data and reproduce logical fingerprint; verify settled/unsettled, DST, snapshot and tenant invariants; record seed time and storage.
- [x] Phase 1c implementation slice: full `WithTx` Calendar/settlement and weekly/monthly analytics benchmarks, per-iteration committed fixture restoration, total SQL/transaction/pool/lock metrics, and isolation/content checks. See the runbook for scope and measurement limits.
- [ ] Phase 1c acceptance: current-main CalendarCommand/DayReport baseline using agreed #63 scenarios, repeated Go benchmarks and query counts, representative EXPLAIN plans, parity tests. Record environment and limitations. Stage C code already exists in #63: capture the pre-C comparison with its frozen legacy benchmark and, for end-to-end measurements, the pinned pre-C revision using the same fixture. Reuse the post-C baseline for D/E; capture each before/after separately. Do not block #63 fixes on k6.
- [x] Phase 2 initial implementation: k6 smoke, read and mixed workloads in isolated environment; authentication, bounded load, response validation, repeatable reports and reliable cleanup. Document capacity limitations and resource metrics.
- [x] Phase 3 deterministic gates: reviewed total/stage SQL and transaction ceilings for all 24 committed transaction cases, with normalized input/output/persisted-state evidence and explicit baseline review. These run alongside isolated fixture correctness checks in ordinary CI. See [regression runbook](../../tests/performance/regression.md).
- [ ] Phase 3 optional extension: scheduled heavier comparisons and measured timing thresholds on suitable runners after variance is understood. Manual experiments already exist; no noisy timing gate is added to ordinary CI.
- [ ] Review and consolidate documentation after implementation; retain reusable runbook and guidelines rather than stale proposal.

Non-goals for this initial infrastructure implementation: production behavior changes beyond bounded diagnostic stage instrumentation, production schema changes, cloud deployment, production load, new monitoring stack, immediate optimization of every endpoint, guaranteed latency or user capacity. All numeric examples, file paths and tool choices are proposed defaults pending implementation review.

## 13. Carry-forward from PR #63

The historical incident (2026-11-13, release bb82a175ce0dae95bb3325fdca05591eb07c3249) is evidence from an older topology, not a current baseline. [Incident 1051757389](https://incidents.betterstack.com/team/t622845/incidents/1051757389) recorded 757.84 ms HTTP duration and 291 DB queries totaling 750.953 ms; the abort initiator was not established. The pre-optimization proposal used main at 272a8e55fb4da1c184ea4c1c2adf5291498f6742. Do not use incident timings as before/after measurements.

### Stage A–C code and verification status

Code in #63 (review and CI acceptance remain separate):
- Central internal-error handling distinguishes incoming cancellation from live-context cancellation, deadlines, PostgreSQL errors, joined independent failures and panic. Unfinished canceled responses abort with `http.ErrAbortHandler`, preventing the HTTP server from generating an implicit 200. Written status is preserved; response write/flush failures remain explicit. Expected cancellation does not reserve an exception event or consume the critical-log budget.
- Account and authentication transaction rollback uses a detached five-second cleanup deadline. This changes cleanup only; query and commit contexts, idempotency receipts and scheduler commit behavior are unchanged.
- Fixed operation summaries are constructed even for unsampled requests; individual exported logs are still sampled/budgeted. DB query/acquire counts and timings belong exclusively to the innermost operation; operation elapsed duration is inclusive of nested work. `account.lock_acquire` includes the entire settings-lock SQL round trip, not a claim of exact PostgreSQL lock-wait time. `account.lock_hold` covers callback, commit or rollback after lock acquisition.
- Stage spans have a separate limit of 16 per request; the existing eight DB-span limit remains. Repeated settlement batches aggregate into the fixed stage summaries. Exported logs retain flat IDs and additionally derive nested `span.trace_id`/`span.span_id` only from validated IDs. No ingestion transforms or provider settings changed.
- `LoadDayReports` reads explicit date sets and uses bounded chunks of 500 dates/task IDs/group IDs. Single-day and Calendar paths share pure assembly. Calendar unions requested and overlapping-history dates once, and keeps the live overlap query separate. Snapshot projections preserve missing/deleted-task behavior and enrich only the fields previously enriched by `DayReport`. Existing `TaskColumns` projections are retained; this removes application round trips, not every correlated SQL subplan. No index or schema changes.

Verification commands:
```sh
make format-go-check check-go-architecture
cd apps/api
go vet ./...
go test -race -count=1 ./...
# With the dedicated test databases provisioned:
make -C ../.. test-integration
# Reuse the services test DB; fixture changes roll back, but do not run concurrently with its integration suite:
NOTIFICATIONS_TEST_DATABASE_URL='<dedicated _test DB>' go test ./internal/services -run '^TestRangeReportsMatchLegacyAndBoundQueries$' -v -count=1
NOTIFICATIONS_TEST_DATABASE_URL='<dedicated _test DB>' go test ./internal/services -run '^$' -bench '^BenchmarkDayReportRange$' -benchtime=10x -count=3 -benchmem
```

The parity test compares the frozen pre-batching implementation with the shared loader on identical transaction state, with 150 tasks, shared/null groups, completed/deleted tasks, stored snapshot presentation, focus enrichment, reopened dates and tenant isolation. It covers 1/7/42/93-day ranges and three account zones and asserts the proposed <=12-query read budget. The paired benchmark adds 0/150/1000-task fixtures. These fixtures measure report reads, not full Calendar settlement/materialization, realistic network RTT or production p95/p99. Existing timezone/recurrence/history integration and browser suites remain required.

Historical #63 local validation limitations are not current evidence. PR #65 validation is recorded in [the local measurement report](../../tests/performance/validation.md). Staging/production correlation and rollout checks below remain unchecked; local code and DB tests do not establish production rollout acceptance.

### Better Stack runbook and aggregate rollout measurements


Open [Telemetry](https://telemetry.betterstack.com/) > Live tail. The source selector has LOGS and SPANS entries for todocal-api-production, plus TodoCal EXCEPTIONS. The main Search field is separate from the source-picker search. For a historical incident choose an absolute interval around the occurrence, not a rolling Last 2 days. The incident was at 2026-11-13 13:23:47 UTC (22:23:47 JST, 20:23:47 ICT); use 13:20–13:30 UTC in a UTC UI. Read the occurrence time rather than the later alert time.

1. Select only LOGS, paste `request_id="2d66762021e4104bb5bc35e4"` into main Search and submit. Open the matching row to inspect its JSON fields. Alternative: search the literal ID or use `trace_id="4a4ca06aa7060b220879dc49ac6e061b"`.
2. Select only SPANS, keep the same time window and replace the search with `span.trace_id="4a4ca06aa7060b220879dc49ac6e061b"`. Open the matching server trace to inspect waterfall and attributes. Root duration is elapsed HTTP processing time; child timings are not a complete query accounting.
3. In trace details, use Logs & events for automatic correlation when available. If absent, return to LOGS and search the top-level trace ID manually. Inspect actual JSON field names if ingestion transforms have changed.
4. If no result, check the time zone, source, retention, sampling and export configuration/budgets/dropped counters. An error event may outlive its logs or trace. For a fresh check open Calendar, select a recent interval and search SPANS with `span.name="GET /api/v1/calendar"`. Sampled traces are not guaranteed for every request. Use staging with controlled sampling for deterministic validation, not unbounded production export.

Useful LOGS filters:
- `status_code>=500`
- `error_category="request_cancelled"`
- `route="GET /api/v1/calendar" AND duration_ms>500`
- `db_query_count>100`

Vendor references: [Live tail query language](https://betterstack.com/docs/logs/using-logtail/live-tail-query-language/), [Distributed tracing](https://betterstack.com/docs/logs/tracing/). These are UI search expressions, not SQL.

A database observation is not itself an unhandled HTTP failure. For example, a unique constraint translated to a registration 409 completes normally: retain the DB diagnostic category/child span for investigation, but do not mark the root span as failed or spend critical-log budget. Explicit boundary errors, 5xx, panic and incomplete/failed response writes remain failures.

When log export is enabled, `request_telemetry_summary` is emitted approximately once per minute and once on clean shutdown (bounded to two seconds). This cumulative snapshot bypasses individual-log sampling, queue capacity and daily log budgets, adding about 1,440 small records per day per process. It contains no user/route labels or request payloads. Ordinary cancellation logs remain sampled 1/100.

- `requests_total`, `requests_completed_total`, `requests_canceled_total`, `requests_failed_total` count HTTP completions before sampling and probe-log suppression. The denominator includes health/readiness and monitoring requests; these are process-wide rates, not Calendar-only rates.
- For matching time intervals, calculate cancellation rate as `sum(delta(requests_canceled_total)) / sum(delta(requests_total))`, taking deltas within each `instance_id` first. Never sum cumulative snapshots or average instance percentages. A fresh UUID and `process_started_at` identify each process lifetime; counters begin at zero there.
- `traces_started_total` and `traces_sampled_total` measure head-sampling coverage using the same delta calculation. A zero trace denominator means unavailable, not zero coverage; sampled does not mean successfully exported.
- `log_records_seen_total`, `log_sampled_out_total`, `log_budget_dropped_total`, `log_queue_dropped_total` and `log_exported_total` expose individual-log coverage and policy drops. The budget-drop field includes rejected oversized payloads. `telemetry_export_failures_total` includes failed log and summary sends; `trace_export_errors_total` records trace-export errors separately. Export counters are individual atomic observations, not a transactional queue balance.

Failed summary sends are not retried; the next successful cumulative snapshot recovers totals over the gap. Counters are process-local, not durable: a hard crash or permanent export outage can lose the unexported tail. Check summary freshness and instance continuity before rollout decisions; missing summaries mean unknown coverage, not zero cancellations. Exact arbitrary time-window boundaries require corresponding snapshots. The final shutdown send is best effort. No production source settings or alert rules are changed by this implementation.

For verification, check proxy cancellation propagation (Browser/PWA -> Worker -> tunnel -> Nginx -> API), cancellation versus actual server failures, alert queries, nested trace/log linkage, fixed stage budgets (16 operation spans and eight DB spans), exporter overhead/quotas and redaction. Keep provider changes separate. A sampled trace is not guaranteed to have an exported log and vice versa.

### Stage D — Recurrence materialization and settlement

The first read optimization checks up to 500 resolved occurrence slots in one SQL statement per series, then preserves sequential exception/occurrence/event writes. Each series finishes before the next is checked, because explicit historical creation can introduce snapshots. The existing per-slot predicate is retained for integration parity tests. Settle loops over bounded 31-day batches, materializes and finalizes dates, advances the cursor and settles reopened days. These are write paths, not merely reads.

- Profile existing cost of occurrence checks, event/snapshot writes and reopened-day queries. Batch existence lookups by series/original date and relevant report date/cutoff/exception state if equivalence proven. Keep DST gap handling, series zones, offsets, end-date/stopped-after inclusivity, explicit-series finalized-date permission, split/skip/delete/undo rules, deterministic effective times and unique constraints. Prefer set-based reads first. Batch writes only with proven event ordering, attribution and idempotency equivalence.
- Preserve bounded catch-up batches, cursor monotonicity, snapshot immutability, historical attribution, supplemental entries and scheduler transactional wake/broadcast after commit. Keep cancellation and partial committed batches safe; do not materialize unbounded future occurrences.
- Review snapshot/finalize and reopened-day reads for similar batching. Avoid architectural rewrite or asynchronous settlement in this proposal.


### Stage E — Analytics weekly/monthly

The first read optimization reuses LoadDayReports for the entire period, groups completed IDs in one range query and fetches focus intervals once before applying the original per-day predicate. Partial historical comparisons still use DayAt. Further optimization requires new measurements. Batch completed-task and focus interval reads with correct per-day boundaries, DST, focus session start-day attribution, as-of cutoffs and previous-period comparison. Preserve report counts and unique completed IDs; historical comparison must not silently use current task state. Evaluate separately.


### Remaining validation and rollout checklist

- [ ] PR #63: fix remaining review findings and verify full Go, Postgres parity/query-budget, architecture and browser CI before acceptance; run existing paired report-read benchmark on dedicated DB, without waiting for the full performance infrastructure.
- [ ] PR #63 staging: verify cancellation through proxy, genuine failure alerts, correlation, summaries and provider quotas. Track these checks here without treating code completion as rollout completion.
- [ ] Performance infrastructure Phase 1: reuse existing fixtures/diagnostics, establish realistic post-C Calendar and full settlement/materialization baselines, run EXPLAIN plans and add recurrence/settlement and analytics benchmark scenarios. Reproduce pre-C measurements on identical data, not the historical incident.
- [ ] Preserve parity for historical snapshots, reopened dates, historical overlaps, cross-midnight, timezone switches, DST folds/gaps, missing/deleted tasks/groups, recurrence split/stop/undo, focus/revision enrichment and account isolation. Concurrent mutation/cancellation tests must protect event ordering, lock/connection cleanup, idempotency and scheduler wake behavior.
- [x] Phase 2: isolated HTTP load test (k6), bounded smoke/read/mixed profiles and manual CI workflow; see [load runbook](../../tests/performance/load.md). Capacity and saturation testing remain follow-up work.
- [x] Controlled Go comparison protocol: identical harness/schema, alternating paired samples and auditable artifacts; see [controlled runbook](../../tests/performance/controlled.md).
- [x] Phase 3: stable SQL/transaction regression gates beyond existing integration assertions; see [regression runbook](../../tests/performance/regression.md). Optional scheduled experiments and controlled timing thresholds remain deferred.
- [x] Stage D/E initial read batching: independently revertible commits, scalar/frozen parity tests and measured query reductions. See the Stage D/E report for limits.
- [x] Stage D follow-up: per-day entry inserts use bounded batches, with scalar persisted-state parity, conflict/retry and later-chunk rollback tests. Group enrichment is loaded in bounded sets. No transaction-boundary changes or speculative indexes.
- [ ] Further cross-day snapshot/event batching requires separate measurements and ordering/idempotency proof.
- [ ] Verify production by release with aggregate failure/cancellation rates, latency, query counts, pool/lock pressure and scheduler behavior; rollback on correctness or stability regression. No synthetic production load. Consolidate proposal into maintained runbook after implementation.

## References

- https://pkg.go.dev/testing
- https://pkg.go.dev/golang.org/x/perf/cmd/benchstat
- https://www.postgresql.org/docs/current/using-explain.html
- https://grafana.com/docs/k6/latest/
