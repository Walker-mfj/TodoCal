# Performance testing infrastructure proposal

Status: proposed (documentation only). Companion: [Calendar performance and request observability proposal (PR #63)](https://github.com/Walker-mfj/TodoCal/pull/63). Both proposals can merge independently. This document owns reusable measurement infrastructure; #63 owns cancellation, observability, Calendar/DayReport batching, recurrence/settlement and analytics optimization. Preserve its semantic parity and rollout requirements. No measured speedup is claimed.

## 1. Goals and technology choices

Establish reproducible before/after measurements at SQL, repository/service and HTTP levels; detect N+1 and scaling regressions; identify capacity limits without synthetic traffic on production. Fewer queries alone are not success: compare total elapsed time, transferred rows, allocations, DB resource use and correctness. Prefer set-based reads and bounded batches, not merely pipelining N separate statements. Do not force a large join across independent one-to-many relationships; compare pre-aggregation, joins and narrow batches.

Use Go testing.B, benchstat (pinned development tool), PostgreSQL EXPLAIN (ANALYZE, BUFFERS), Docker PostgreSQL and Grafana k6 with TypeScript. No new Python runtime, production dependencies, Grafana server or Prometheus. Better Stack remains the production observability system. Reuse existing integration fixtures, migration runner, DB driver, authentication and benchmark helpers where practical; inspect existing repo conventions before introducing paths or libraries.

## 2. Proposed layout and workflow

Paths are tentative, not claims about existing files:
- apps/api/cmd/perfseed: Go command for synthetic fixture generation; share helpers with integration benchmarks under an internal test-support package.
- Benchmarks in *_test.go beside relevant repository/service code, following existing integration build tags.
- tests/performance/: profiles, k6 TypeScript scenarios, isolated Docker Compose configuration, README and result schema. Keep k6 tooling outside web production dependencies.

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

k6 is a standalone load generator with a Go engine and TypeScript scripts, not a Next.js or Go application library. Pin a tested k6 version with native TypeScript support; run via CLI or Docker. Use real API contracts and authentication after inspecting current routes; do not add a production auth bypass. Use distinct virtual-user accounts and test credentials from the fixture manifest, safe setup and cleanup. Use supported API mutations and unique IDs/idempotency semantics. Validate responses beyond status where useful, and report business-check failures independently of HTTP errors.

Initial scenarios: smoke (1–2 VUs), average load, stress/ramp, spike, soak (optional), capacity/breakpoint (optional and explicitly capped). Read-only Calendar/Reports first; then mixed workloads (illustrative: Calendar 40%, tasks 25%, reports 15%, task mutations 10%, focus 5%, other 5%). Add realistic think time, date-range mix and account skew; do not mistake configured VUs for requests/sec or unique real users. Use arrival-rate executor when measuring target throughput and report dropped iterations; closed-loop VUs for interactive user behavior. Set rate/VU/time ceilings, failure abort thresholds and request timeouts. Reset fixture between comparisons involving writes; record whether scheduler enabled. Measure direct API separately from full Cloudflare/proxy path when relevant. Run load generator on a separate host for capacity claims and monitor its own resource saturation.

Collect p50/p95/p99 HTTP latency by endpoint/scenario, throughput, failed requests/checks, dropped iterations, CPU/RAM/disk I/O, DB connections/pool wait, lock wait/hold, query counts and stage durations. Verify no duplicate events, data corruption or cross-account access after mixed tests. Define thresholds from measured baseline and product goals; use generous smoke safety ceilings initially. Compare same workload, duration, hardware, DB snapshot and software revision. No synthetic traffic against production.

## 9. Baseline and reporting

Store lightweight Markdown/JSON summaries or CI artifacts, not large DB dumps or raw sensitive logs. Include commit SHA, baseline/candidate identifiers, fixture manifest, clock, hardware (CPU/RAM/disk), deployment topology and RTT, OS, PostgreSQL/Go/k6 versions, pool/index settings, telemetry config, cache state, warm-up, repetitions, concurrency/rate and duration. Report per-scenario metrics with sample counts, uncertainty, parity checks and known limits. Keep query plans redacted. Compare latency and resource changes with query counts; justify chosen implementation by evidence. The historical #63 incident is motivation, not a current baseline. Reuse bounded query counters/operation spans from #63 when available; basic benchmark can run without Better Stack.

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

- [ ] Phase 1a: audit existing fixtures, migrations, benchmark helpers and repo conventions; agree final layout and safety guards. Dedicated performance DB cannot point to production; seed/reset commands documented.
- [ ] Phase 1b: deterministic profiles generate valid data and reproduce logical fingerprint; verify settled/unsettled, DST, snapshot and tenant invariants; record seed time and storage.
- [ ] Phase 1c: current-main CalendarCommand/DayReport baseline using agreed #63 scenarios, repeated Go benchmarks and query counts, representative EXPLAIN plans, parity tests. Record environment and limitations. Capture before Stage C/D/E optimizations; Stage A/B of #63 can proceed independently. Compare each optimization separately; do not block fixes on k6.
- [ ] Phase 2: k6 smoke, read and mixed workloads in isolated environment; authentication, bounded load, response validation, repeatable reports and reliable cleanup. Document capacity limitations and resource metrics.
- [ ] Phase 3: optional CI automation after local validation, query-count regressions and measured timing thresholds only on suitable runners.
- [ ] Review and consolidate documentation after implementation; retain reusable runbook and guidelines rather than stale proposal.

Non-goals: runtime implementation, production schema changes, cloud deployment, production load, new monitoring stack, immediate optimization of every endpoint, guaranteed latency or user capacity. All numeric examples, file paths and tool choices are proposed defaults pending implementation review.

## References

- https://pkg.go.dev/testing
- https://pkg.go.dev/golang.org/x/perf/cmd/benchstat
- https://www.postgresql.org/docs/current/using-explain.html
- https://grafana.com/docs/k6/latest/
