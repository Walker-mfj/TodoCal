# Stage D/E read batching

## Scope

Two independently revertible changes on top of PR #65:

- **Stage D:** bounded occurrence suppression reads (500 slots per statement, per series). Candidate dates, original dates and resolved starts retain the scalar cutoff/task/exception/snapshot predicate. Occurrence and event writes remain sequential. Each series finishes before reading the next series' guards, preserving snapshots introduced by explicit historical series creation. The account lock, 31-day catch-up commits, scheduler wake behavior and write boundaries are unchanged.
- **Stage E:** one shared day-plan load, one completed-ID range query and one focus-interval range query per period. The original daily focus predicate, ordering, session start-day credit, cutoff math and historical `DayAt` reconstruction remain. Current and previous periods are loaded separately. No business rules, schema, indexes or dependencies change.

Settlement write batching is explicitly deferred. Fewer SQL statements are not a proof of production speedup; these changes reduce repeated reads and client round trips, not every correlated PostgreSQL subplan.

## Correctness verification

- `TestRecurrenceBatchBoundsRepeatedMaterialization`: repeated 93-day materialization previously executed 94 queries; now at most 2, with exactly 93 tasks and 93 events.
- `TestRecurrenceBatchGuardMatchesScalar`: compare 501 slots against the original scalar guard, including deleted occurrences, durable exceptions, inclusive original cutoff, snapshot suppression, explicit-series bypass, cross-zone late-start exception, nil start, empty input and cancellation. Two statements for 501 slots.
- `TestAnalyticsRangeMatchesLegacyAndBoundsQueries`: compare full day results and metrics against the frozen pre-E day/aggregate path for weekly/monthly, future, historical and partial comparison ranges in UTC, America/New_York and Asia/Tokyo. Includes sessions spanning a month boundary and spring DST; the ordinary-period fixture drops from up to 130 queries to <=16.
- Full Go/PostgreSQL race suite, separately guarded performance fixture/transaction tests, Go vet/build, format, architecture and golangci-lint passed. Existing controller coverage exercises recurrence split/stop/undo, historical attribution, cross-midnight focus, exact-midnight pomodoros, timezone changes and tenant isolation.
- Stage D alone also passed its recurrence/timezone/snapshot/undo tests before the combined benchmark.

The local PostgreSQL installation defaults to Asia/Tokyo. An initial unrelated monitoring test assumes UTC for `CURRENT_DATE`; rerunning integration test sessions with `timezone=UTC`, matching CI, passed. No monitoring code was changed.

## Measurement method

Baseline: `995937a` (merged #65). Stage-D-only and combined candidates use the same transaction-v1 fixture and unchanged `BenchmarkTransactionalPerformance` harness. Linux amd64, AMD EPYC 9V74, Go 1.26, PostgreSQL 18.3 on loopback, runtime pool MaxConns=4, one operation at a time. Restore and ANALYZE committed fixtures outside timing. Each of the 24 scenarios uses three samples of three iterations. No cache flush; cache state is unmeasured. No scheduler, exporters, auth, HTTP/proxy or contention cost.

Timing medians below are exploratory: three samples are insufficient for a reliable confidence interval, and runs are sequential in a shared execution environment. Query counts are deterministic for these fixtures. Stage durations include nested operations and must not be added together.

## Results

Queries per operation (all three samples agree):

| Scenario (1,000 tasks) | Baseline | Stage D | Stage D + E |
| --- | ---: | ---: | ---: |
| settled, week | 87 | 75 | 37 |
| settled, month | 342 | 285 | 51 |
| unsettled, week | 1,191 | 1,119 | 1,081 |
| unsettled, month | 1,446 | 1,329 | 1,095 |
| unsettled, calendar_93 | 1,219 | 1,114 | 1,114 |

Unsettled monthly query attribution (1,000 tasks):

| Operation | Baseline | Stage D | Stage D + E |
| --- | ---: | ---: | ---: |
| `settle-queries/op` | 917 | 917 | 917 |
| `materialize-queries/op` | 273 | 156 | 156 |
| `calendar-read-queries/op` | 165 | 165 | 7 |
| `analytics-queries/op` | 85 | 85 | 9 |

Six additional queries belong to transaction/lock control. Query attribution is exclusive; elapsed stage durations are inclusive. Settlement remains the dominant SQL count and its writes are not batched by this change.

Exploratory medians (1,000 tasks, baseline → D → D+E):

| Scenario | ms/op | B/op | allocs/op |
| --- | --- | --- | --- |
| settled, month | 144.3 → 142.4 → 43.8 | 4,469,688 → 4,447,370 → 4,130,754 | 42,349 → 41,503 → 34,782 |
| unsettled, month | 357.1 → 378.1 → 280.4 | 10,051,640 → 10,003,304 → 9,691,488 | 94,827 → 93,057 → 86,347 |
| unsettled, calendar_93 | 285.2 → 275.0 → 439.4 | 9,036,154 → 8,996,088 → 8,997,426 | 80,202 → 78,595 → 78,595 |

The Calendar path is identical between D and D+E, yet its 93-day median varied from 275.0 to 439.4 ms; this run cannot establish a latency regression or improvement for that unchanged path. Stage D reduces queries but does not show a consistent local latency improvement across these small samples. Stage E lowers the measured monthly report time substantially in this run; repeat on controlled hardware before making rollout or capacity claims. All 24 scenarios completed for each revision; fixture cleanup left zero users.

Reproduce on each revision with the same local harness and fixture:

```sh
tests/performance/run.sh up
tests/performance/run.sh test
# Select the matching revision before each unique label:
tests/performance/run.sh bench-transaction baseline
tests/performance/run.sh bench-transaction stage-d
tests/performance/run.sh bench-transaction stage-de
tests/performance/run.sh compare .local/performance/baseline/benchmarks.txt .local/performance/stage-de/benchmarks.txt
tests/performance/run.sh down
```

The runner defaults may use more samples than this exploratory run. This run used `go test ./internal/services -run '^$' -bench '^BenchmarkTransactionalPerformance$' -benchtime=3x -count=3 -benchmem` against the guarded local database, with teardown on exit.

## Remaining limits

- Settlement still performs sequential snapshot/event writes; its query volume remains visible separately.
- Recurrence batching preserves the original SQL predicates, including correlated existence checks; it is not a claim of constant database CPU cost.
- Focus assembly checks fetched intervals against each day (up to 31 days for a month), preserving the previous predicate. The full period's intervals are held in memory.
- Minor deferred optimization: a wholly future period still issues one completed-ID query even though the cutoff precedes the first day. Results remain empty and parity-tested.
- No production capacity claim or rollout validation. Browser/Compose lifecycle validation is delegated to the existing CI jobs.
