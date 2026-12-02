# Calendar performance and request observability proposal

Status: initial implementation in PR #63 (Stages A–C); staging verification and later performance stages remain pending. No production deployment or monitoring-rule changes are included.
Baseline: main at `272a8e55fb4da1c184ea4c1c2adf5291498f6742` (2026-12-01). Historical incident: 2026-11-13, release `bb82a175ce0dae95bb3325fdca05591eb07c3249`.

## 1. Motivation and evidence

[Incident 1051757389](https://incidents.betterstack.com/team/t622845/incidents/1051757389) / [error event](https://errors.betterstack.com/team/t622845/errors/a9d2735254d902f537f5a25a?s=2811083) recorded a Calendar GET classified as request_cancelled at DB stage query. Correlated historical logs: HTTP status 500, duration 757.84 ms, 291 queries totaling 750.953 ms, two pool acquisitions totaling 2.921 ms. The sampled server trace exposed two pool acquisitions and six queries; the per-request DB span cap was eight. There was no pool exhaustion in the observed summary, but the precise abort initiator and attribution of all 291 queries to functions were not recorded. These are incident-specific observations, not a current performance benchmark or evidence of a database outage.

The old release predates the current Lightsail/Cloudflare topology and timezone/settlement changes. Current main still has the generic internal-error path and per-day/per-task reads. Use current main and representative data to establish a new baseline, not the old incident count as a guaranteed reproduction.

Goals:
- Treat expected transport/request cancellation distinctly from server failure, without masking real errors or ambiguous mutations.
- Make a request diagnosable using logs, error events and bounded operation-level spans.
- Reduce database round trips and account-lock occupancy; preserve all existing Calendar, history, timezone, focus, recurrence and notification behavior.
- Keep implementation, migration and rollout risk small; do not make production changes in this proposal.

## 2. Operator runbook (Better Stack)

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

## 3. Stage A — Correct request cancellation handling (P1)

Current path: controllers/commands.go calls domainError; server.go internal calls ReportError and writes 500. diagnostics/errors.go recognizes context.Canceled, but classification alone does not change HTTP behavior. diagnostics/http.go also infers 200 for a completed handler without a status. diagnostics/postgres.go can record the first DB error independently. FE useOwnedQuery supplies AbortSignal; replacing an obsolete range query, logout, navigation or closing a tab can cancel work if cancellation propagates through the proxy. Do not remove FE cancellation to suppress alerts.

Design:
- Centralize context-aware HTTP error handling across handlers, including auth, reads and writes. Distinguish errors.Is(err, context.Canceled) with canceled incoming request context from a still-live incoming request, deadline exceeded, explicit server shutdown, PostgreSQL cancellation/statement timeout, connection failure and actual internal errors. Incoming transport cancellation alone does not prove a browser action; use a neutral request_cancelled outcome unless the source is evidenced. Never suppress an earlier independent real failure merely because context was canceled later.
- For expected incoming-request cancellation before response headers, stop work and avoid emitting an artificial 500 or exception event. Record explicit outcome=canceled and a canceled category, with actual wire status absent if none was written. Optionally expose a synthetic 499 as a separate monitoring status (never misrepresent it as a delivered HTTP response). Preserve a status already written, track completion/write failure separately, and prevent implicit success in completion middleware. If a real failure occurs with a live request, return appropriate error and retain alerting.
- Align controller, diagnostics state, log severity, span status, error tracking budget and alert/error-rate queries. Expected cancellations are observable separately, excluded from server-failure counts; genuine timeout, DB errors, panic and server-side failure remain actionable. Avoid labeling canceled requests as successful; use explicit cancellation attributes rather than a server-error span for expected aborts.
- Keep request-scoped contexts for DB work. Ensure rollback releases locks/connections using bounded cleanup that can run after cancellation. Do not use context.WithoutCancel for the normal query path. Preserve already committed settlement batches and transaction boundaries. Mutations can commit before the response is lost; keep idempotency receipts, revision checks, retry semantics and scheduler wake-after-commit behavior. Never assume a canceled mutation was rolled back or auto-replay it with a different idempotency key.
- Validate cancellation propagation across Browser/PWA -> Worker -> tunnel -> Nginx -> API with a staging request; distinguish deployment draining from incoming cancellation where evidence permits. Do not change proxy behavior without measuring it.

Acceptance: tests cover wrapped cancellation, cancellation before query / during query / lock wait / response write, already-written response, concurrent genuine DB failure plus cancellation, server deadline, actual PG error, panic, mutation before/after commit, rollback and connection reuse. Assert expected cancellation produces no error-tracking event or artificial 500/200, but retains request correlation and canceled counters. Genuine failures still generate alerts and correct status. Verify end-to-end alert rules and no loss of actionable errors.

## 4. Stage B — Correlation and bounded operation spans (P1/P2)

Current diagnostics/http.go uses top-level trace_id/span_id in logs, while OTLP spans are nested as span.trace_id/span.span_id after ingestion. diagnostics/export.go has a safe-log allowlist, and tracing.go currently uses 5% root sampling with a 1000-root daily cap, finite batch queue and 12 attributes/span. DB tracing caps child spans at eight. Unsampled trace IDs can exist in logs. Existing tracing creates a local root with a link to valid incoming trace context, not a remotely controlled sampler.

- Verify same telemetry source, timestamp mapping and exact ingested schema in Better Stack. Prefer adding safe nested span.trace_id/span.span_id to exported logs (or an explicitly tested source VRL transformation); retain flat IDs and request_id for old filters. Verify safeLog serialization/allowlist and avoid sending malformed or untrusted IDs. Check the event timestamp falls inside the target span; correlate to the root when appropriate. Do not change source settings or tokens in this PR. Document that transforms only apply to newly ingested data.
- Add bounded, static operation names to traces: planning.settle, planning.materialize, calendar.load_days, calendar.load_live_tasks, calendar.load_overlapping_history, calendar.load_warnings; add analytics.aggregate in a follow-up. Propagate child context to repository calls, not just create detached spans. Reserve a separate small stage span budget so early DB calls cannot consume the whole useful trace. Keep caps on repeated settlement iterations and avoid a span per date/task.
- Count queries, query duration, acquire duration and lock wait/hold per fixed stage, even when unsampled if exported via bounded completion summaries. Use exclusive or clearly documented inclusive stage accounting to avoid double counting nested materialization/settlement. Distinguish query elapsed time from actual lock wait and SQL execution; measure settings-row lock acquisition separately; no high-cardinality metric labels. Add safe counters for cancel outcomes, dropped/export failures and sampling coverage.
- Make log/event/trace linkage easy: expose safe stable error categories and route, operation, release, request ID and IDs for actual spans. Consider Better Stack UI message formatting for event/route/status/duration, without secrets. Keep no SQL text, parameters, task titles, user IDs, cookies, raw URLs or arbitrary errors. Do not switch to always-on tracing; evaluate bounded failure capture separately if needed (head sampling cannot retroactively guarantee failed traces). Use allowlisted attributes, capped queues and budgets.
- Document the operator procedure above and verify it with a fresh staged request. If a trace was not sampled, logs and error events must remain useful. Validate drop counters and exporters fail independently of request success.

Acceptance: on staging sampled Calendar GET, start from error/log request ID, find the root trace, see materialization/settlement/day-load stages with meaningful counts, and pivot back to associated logs. Confirm redaction, caps, compatibility of old filters, and log/trace release alignment. Measure telemetry overhead.

## 5. Stage C — Set-based Calendar reads (P2)

Current main paths:
- services/commands.go View -> services/planningSettlement.go WithTx -> Settle before CalendarCommand.
- services/planningCommands.go CalendarCommand materializes the range, calls DayReport for each date, calls ListCalendarTasks for live overlapping tasks, finds earlier overlapping historical dates then calls DayReport again for those dates, and loads warnings.
- services/planningReport.go DayReport queries a snapshot summary per day, snapshot entries per finalized day and GetTask for each historical task; for live days (including reopened snapshot dates), liveEntries loads scheduled tasks and enrich queries group presentation per task. The same group/task can be read repeatedly.
- repository/planningRepository.go contains existing single-date and history readers. Inspect task projection/enrichment and SQL schema before designing their bulk equivalents.
- database/transaction.go holds the account settings row FOR UPDATE for each account transaction. It must remain correct when concurrent reads/mutations, settlement and scheduler activity overlap.

N+1 is repeated DB access per row after loading a collection. For D dates and T grouped tasks, per-date task fetches plus group lookups cost D+T queries (in addition to other work). A range query plus a bulk group lookup costs two queries, or one using an appropriate LEFT JOIN. In-memory loops are fine; the goal is eliminating repeated SQL execution / network round trips. Set-based SQL is preferred over merely bundling N individual statements using pgx.Batch. Do not force all independent one-to-many datasets into one large join: snapshots x tasks x focus intervals can multiply rows, increase memory and complicate correctness. Several narrow, indexed bulk queries in the same transaction are a better default; use EXPLAIN (ANALYZE, BUFFERS) on representative test data to decide.

### Proposed range loader

Add a shared range/date-set report loader (name tentative: LoadDayReports/RangeReport), leaving the existing single-day API behavior intact. Ideally both single-day and range paths share pure report assembly rather than drifting implementations. Repository functions remain in repository layer and service owns domain rules.

1. Build requested date list with current end-exclusive bounds and union with distinct earlier overlapping historical dates (preserve response ordering and separate overlappingHistory). Avoid an unbounded historical range scan; use explicit date set/IDs where needed.
2. Fetch snapshot summaries for the requested dates in one set-based query, snapshot entries for those dates in another, with deterministic order. Index existing access patterns where benchmark proves need.
3. Fetch the live scheduled tasks needed for non-finalized and reopened dates using existing local-date semantics. Keep separate ListCalendarTasks overlap query unless proven equivalent: it includes multi-day/timezone-overlapping tasks that need not belong to the same reporting date. Load group presentation with a tenant-scoped LEFT JOIN or distinct group ID lookup. Preserve null/missing-group handling and historical stored group data.
4. Gather distinct historical task IDs; load current task projections in bulk. Reuse exact GetTask semantics including deleted/missing rows, completedAt rules, focus seconds/progress, recurrence cadence/interval and revision. Preaggregate one-to-many focus rows if needed rather than multiplying rows. Use typed parameters (e.g. ANY(uuid[])), never interpolate IDs. Bound/chunk large ID sets; preserve per-user authorization in every join and subquery.
5. Assemble date -> Day and task ID -> projection maps in Go. Preserve snapshot precedence, reopened-day supplemental entries, immutable accepted snapshot fields and historical timezone, current-zone projection, empty-day behavior, percentages, ordering, deduplication, warnings, overlappingHistory and live tasks response contract. Preserve current task snapshot semantics rather than replace with latest values wholesale.
6. Keep materialization, settlement and existing account lock within their original transaction/commit boundaries. Do not change GET into a read-only transaction: it currently performs legitimate writes. Do not parallelize queries on the same pgx transaction. Measure lock contention before considering any transaction redesign.

Example SQL shapes (illustrative, not schema-ready):
```sql
-- One set read for summaries instead of one per date
SELECT ... FROM daily_plan_snapshots
WHERE user_id = $1 AND snapshot_date = ANY($2::date[]);

-- One set read for current tasks instead of one per entry
SELECT ... FROM tasks
WHERE user_id = $1 AND id = ANY($2::uuid[]);
```
Use actual table and column definitions from migrations when implementing; the snapshot table name/date column above is schematic. For live tasks, preserve existing local-date/timezone predicates and actual instant overlap behavior rather than filtering naively on scheduled_date.

Target: the read/enrichment query count should be bounded by a small fixed set of queries plus necessary chunking, not number of days/tasks. A proposed budget of <= 12 SQL calls for the day-report read stage on a settled 42-day, 150-task fixture (excluding settlement, materialization, other Calendar stages, auth/transaction overhead) is a starting acceptance target, to be revised with measured evidence before implementation review. It is not a promise that the entire Calendar request uses 12 queries.

## 6. Stage D — Recurrence materialization and settlement (P2)

Measure first, separate PR. Current materializeSelected loops over eligible series and aligned occurrence dates, querying OccurrenceIsMaterialized and inserting exceptions/occurrences/events. Settle loops over bounded 31-day batches, materializes and finalizes dates, advances the cursor and settles reopened days. These are write paths, not merely reads.

- Profile existing cost of occurrence checks, event/snapshot writes and reopened-day queries. Batch existence lookups by series/original date and relevant report date/cutoff/exception state if equivalence proven. Keep DST gap handling, series zones, offsets, end-date/stopped-after inclusivity, explicit-series finalized-date permission, split/skip/delete/undo rules, deterministic effective times and unique constraints. Prefer set-based reads first. Batch writes only with proven event ordering, attribution and idempotency equivalence.
- Preserve bounded catch-up batches, cursor monotonicity, snapshot immutability, historical attribution, supplemental entries and scheduler transactional wake/broadcast after commit. Keep cancellation and partial committed batches safe; do not materialize unbounded future occurrences.
- Review snapshot/finalize and reopened-day reads for similar batching. Avoid architectural rewrite or asynchronous settlement in this proposal.

## 7. Stage E — Analytics weekly/monthly (P2)

After Calendar parity, inspect analyticsService.go aggregate/day/DayAt. Reuse the range loader only where semantics match. Batch completed-task and focus interval reads with correct per-day boundaries, DST, focus session start-day attribution, as-of cutoffs and previous-period comparison. Preserve report counts and unique completed IDs; historical comparison must not silently use current task state. Evaluate separately.

## 8. Tests, benchmarks and rollout

Before and after each stage, use the same deterministic seed, date ranges (1/7/35–42/93 days), task counts (0/150/1000), shared and missing groups, multiple recurring series, long-idle catch-up and large histories. Include multiple accounts and concurrent read/write/scheduler activity. Run both fully settled warm reads and cold materialization/settlement; measure separately. Use a realistic DB RTT and production-like topology in staging, not production synthetic load. Measure count by stage, p50/p95/p99 latency with repeated runs, lock wait/hold, DB pool time, rows scanned, allocations/CPU, telemetry overhead and query plans; record sample size and environment. Do not equate fewer statements with faster execution without measuring. Target a substantial read query reduction and no latency regressions on small ranges, with numeric latency goals based on baseline.

- Unit tests: pure assembly equivalence, ordering, null and missing data, percentage, grouping and projection.
- Integration: compare old vs new results on identical seeded DB state/clock; include finalized/past empty/current/future, reopened dates, historical overlaps, cross-midnight, forward/backward timezone switches, DST folds/gaps, missing/deleted tasks/groups, recurrence split/stop/undo, focus and revision enrichment, account isolation. Use existing integration tests and add query-count regression checks based on tracer counts, not brittle total transaction counts.
- Concurrent cancellation and writes: no lost tasks/events, partial rollbacks, leaked locks, deadlocks, duplicate occurrences or unintended scheduler wakes. Confirm API contract and run full Chromium/Firefox/WebKit E2E plus Go tests/lint/architecture checks.
- Review safe plans and indexes before any migration; avoid speculative indexes. Prefer additive/backward-compatible changes with existing blue/green deployment. Keep each stage separately revertible; no schema migration assumed for initial read batching.
- Roll out cancellation/correlation independently, then Calendar read batch, then recurrence/settlement, then analytics. Compare current production telemetry before/after by release; watch genuine 5xx, cancellation rates, query counts, latency, pool/lock pressure and scheduler behavior. Roll back if parity or stability regresses. No monitoring rule changes, code implementation, production deployment or incident resolution included in this document PR.

## 9. Implementation status and verification

PR #63 starts implementation on current main (`dcc2b3e`). Stages D and E remain separate follow-ups as specified above; optimize them only after measuring the new stage summaries. The performance/load-test infrastructure proposal is separate from this request-local benchmark.

Implemented:
- Central internal-error handling distinguishes incoming cancellation from live-context cancellation, deadlines, PostgreSQL errors, joined independent failures and panic. Unfinished canceled responses abort with `http.ErrAbortHandler`, preventing the HTTP server from generating an implicit 200. Written status is preserved; response write/flush failures remain explicit. Expected cancellation does not reserve an exception event or consume the critical-log budget.
- Account and authentication transaction rollback uses a detached five-second cleanup deadline. This changes cleanup only; query and commit contexts, idempotency receipts and scheduler commit behavior are unchanged.
- Fixed operation summaries are emitted even for unsampled requests. DB query/acquire counts and timings belong exclusively to the innermost operation; operation elapsed duration is inclusive of nested work. `account.lock_acquire` includes the entire settings-lock SQL round trip, not a claim of exact PostgreSQL lock-wait time. `account.lock_hold` covers callback, commit or rollback after lock acquisition.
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

Local validation: affected Go packages pass race tests, vet and architecture/format checks. Full unit execution is blocked by the sandbox at the existing monitoring TLS-listener test; Docker and local Postgres connections are also denied. DB parity, query-budget assertions, benchmark timings, full browser CI and end-to-end Better Stack correlation are not claimed as locally verified. Keep staging/production verification below unchecked until measured.

### Request outcomes and aggregate rollout measurements

A database observation is not itself an unhandled HTTP failure. For example, a unique constraint translated to a registration 409 completes normally: retain the DB diagnostic category/child span for investigation, but do not mark the root span as failed or spend critical-log budget. Explicit boundary errors, 5xx, panic and incomplete/failed response writes remain failures.

When log export is enabled, `request_telemetry_summary` is emitted approximately once per minute and once on clean shutdown (bounded to two seconds). This cumulative snapshot bypasses individual-log sampling, queue capacity and daily log budgets, adding about 1,440 small records per day per process. It contains no user/route labels or request payloads. Ordinary cancellation logs remain sampled 1/100.

- `requests_total`, `requests_completed_total`, `requests_canceled_total`, `requests_failed_total` count HTTP completions before sampling and probe-log suppression. The denominator includes health/readiness and monitoring requests; these are process-wide rates, not Calendar-only rates.
- For matching time intervals, calculate cancellation rate as `sum(delta(requests_canceled_total)) / sum(delta(requests_total))`, taking deltas within each `instance_id` first. Never sum cumulative snapshots or average instance percentages. A fresh UUID and `process_started_at` identify each process lifetime; counters begin at zero there.
- `traces_started_total` and `traces_sampled_total` measure head-sampling coverage using the same delta calculation. A zero trace denominator means unavailable, not zero coverage; sampled does not mean successfully exported.
- `log_records_seen_total`, `log_sampled_out_total`, `log_budget_dropped_total`, `log_queue_dropped_total` and `log_exported_total` expose individual-log coverage and policy drops. The budget-drop field includes rejected oversized payloads. `telemetry_export_failures_total` includes failed log and summary sends; `trace_export_errors_total` records trace-export errors separately. Export counters are individual atomic observations, not a transactional queue balance.

Failed summary sends are not retried; the next successful cumulative snapshot recovers totals over the gap. Counters are process-local, not durable: a hard crash or permanent export outage can lose the unexported tail. Check summary freshness and instance continuity before rollout decisions; missing summaries mean unknown coverage, not zero cancellations. Exact arbitrary time-window boundaries require corresponding snapshots. The final shutdown send is best effort. No production source settings or alert rules are changed by this implementation.

## 10. Implementation checklist

- [x] A code: context-aware cancellation handling, outcome distinction and regression tests.
- [x] B code: correlation mapping and bounded business spans/query summaries.
- [x] Baseline tooling: paired deterministic report-read benchmark and stage attribution.
- [x] C code: batch day-report reads, shared assembly, legacy parity and query-budget tests.
- [ ] A/B staging: proxy cancellation propagation, alert queries, exporter budgets and verified Better Stack runbook.
- [ ] Baseline/C measurement: run paired benchmarks and query plans with representative DB RTT; record full Calendar performance separately from report reads.
- [ ] D: optimize measured recurrence/settlement bottlenecks without weakening invariants.
- [ ] E: batch analytics safely, benchmark and regression-test.
- [ ] Production verification, separately reviewed rollout and cleanup of superseded proposal once implemented.
