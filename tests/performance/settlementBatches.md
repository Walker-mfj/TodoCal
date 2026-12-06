# Settlement entry batching

Follow-up to [Stage D/E](stageDE.md), based on merged PR #80 (`8d4bc75`).

## Scope and invariants

- Enrich historical and supplemental task entries with one group lookup per 500 distinct IDs instead of one lookup per task. Retain the requested UUID spelling as the result key, so historical JSON with uppercase UUIDs still resolves like the scalar PostgreSQL lookup. Missing groups remain nil; tenant predicates are retained.
- Insert up to 500 serialized `daily_plan_entries` per statement. New snapshots keep strict conflict errors; supplemental entries use `ON CONFLICT DO NOTHING`, and recount once only when at least one row was inserted.
- Preserve snapshot payloads, finalized timestamp/timezone, task projection, existing entry immutability and entry order during assembly. The database does not define insertion order as report ordering.
- Keep the snapshot header before its entries and keep all chunks in the same caller transaction. A later chunk error rolls back the transaction's header and earlier chunks. No partial commits inside a day.
- Settlement still visits days in order, retains the 31-day catch-up limit and cursor advancement, and uses the existing account lock, cancellation cleanup and after-commit scheduler callbacks. Recurrence/task event writes and cross-day snapshot header batching are unchanged. No schema, indexes, dependencies or background jobs added.

## Verification

`settlementLegacy_test.go` freezes the old scalar path. Integration parity compares complete persisted snapshot/entry JSON for 1,001 tasks, mixed completed/incomplete state and shared/null groups, both for a new snapshot and supplementation of an existing snapshot with an accepted entry. Repeating finalization must not alter accepted data. Both scalar and candidate are measured with separate diagnostics contexts on the same fixture, around finalization only; setup, savepoints, parity reads and retries are excluded. The scalar counts are asserted, and the candidate retains a <=8-query budget.

| Same-fixture case | Scalar queries | Candidate queries |
| --- | ---: | ---: |
| New snapshot: 1,001 tasks, 501 grouped | 1,505 | 7 |
| Supplement: one grouped entry already accepted; 1,000 tasks remain, 500 grouped | 1,503 | 6 |

The supplemental fixture deliberately selects an already accepted **grouped** task, rather than a random UUID whose group membership could vary. New-snapshot scalar cost is 1 existence read + 1 history read + 501 group reads + 1 header insert + 1,001 entry inserts. Supplemental scalar cost is 1 existence read + 1 unattributed-task read + 500 group reads + 1,000 inserts + 1 recount.

Correction: the previously reported 2,005 queries came from an earlier fixture where every task had a group; it does not describe the current mixed shared/null-group fixture.

Separate tests verify a duplicate in the third strict-write chunk fails and rolling back its savepoint removes earlier chunks; supplemental conflicts retain 1,000 accepted entries and a retry reports no changes. A 501-distinct-group fixture verifies the second lookup chunk and uppercase historical UUID spelling. Its initial failure exposed a real lookup-key mismatch before the query was corrected.

Full Go/PostgreSQL race, guarded performance fixture/transaction tests, vet/build, format, architecture and golangci-lint are required. Existing controller tests cover settlement catch-up, timezone/DST, explicit historical mutations, recurrence, undo, account isolation and scheduler behavior.

## Measurement method

Same `BenchmarkTransactionalPerformance` harness and transaction-v1 fixture on baseline `8d4bc75` and candidate. Each of 24 scenarios uses three samples of two iterations; committed fixtures are restored and ANALYZE runs outside timing. Linux amd64 / AMD EPYC 9V74, Go 1.26, PostgreSQL 18.3, loopback, MaxConns=4. No parallel load, cache flush, scheduler, exporters, auth or HTTP. Cache state is unmeasured. Timings from three samples are exploratory, not production p95 or a capacity claim. Query attribution is exclusive; nested stage durations are inclusive and must not be summed.

Reproduce with distinct labels after selecting each revision:

```sh
tests/performance/run.sh up
tests/performance/run.sh test
tests/performance/run.sh bench-transaction before-settlement
tests/performance/run.sh bench-transaction after-settlement
tests/performance/run.sh compare .local/performance/before-settlement/benchmarks.txt .local/performance/after-settlement/benchmarks.txt
tests/performance/run.sh down
```

The runner defaults may collect more samples than this local comparison, which uses `-benchtime=2x -count=3`.

## Results

All 24 scenarios completed on each revision (72 samples each); post-run cleanup left zero fixture users. Query counts were identical across the three samples for each scenario.

| Scenario (1,000 tasks) | Queries/op before → after | Settlement queries/op before → after | Median ms/op before → after |
| --- | --- | --- | --- |
| settled, month | 51 → 51 | 4 → 4 | 66.1 → 58.5 |
| unsettled, calendar_1 | 1,061 → 399 | 917 → 255 | 247.7 → 390.8 |
| unsettled, calendar_42 | 1,106 → 444 | 917 → 255 | 286.8 → 245.7 |
| unsettled, calendar_93 | 1,114 → 452 | 917 → 255 | 288.7 → 243.6 |
| unsettled, week | 1,081 → 419 | 917 → 255 | 259.0 → 196.4 |
| unsettled, month | 1,095 → 433 | 917 → 255 | 312.9 → 217.4 |

| Allocation metric, 1,000-task unsettled month | Before | After |
| --- | ---: | ---: |
| B/op | 9,691,992 | 11,069,392 |
| allocs/op | 86,392 | 77,342 |

Full Go/PostgreSQL race and guarded performance correctness tests passed, as did vet/build, format, architecture and golangci-lint (zero issues). Same-fixture measurements in the 1,001-task parity test are 1,505 → 7 queries for new snapshots and 1,503 → 6 for supplementation (one grouped entry already accepted). A read-only review found no P1/P2; the suggested multi-chunk group coverage was added and also exposed the UUID lookup spelling issue now covered by regression tests.

Tradeoff: the unsettled monthly sample allocates about 14% more bytes per operation, despite fewer allocations, because batched serialization retains multiple payloads. Each write batch is capped at 500 entries. The one-day Calendar median increased in this run, so the data does not establish a universal latency improvement.

These measurements support the SQL reduction on this fixture. Timing remains exploratory; compare controlled repeated runs before attributing a production latency change. Cross-day snapshot/header batching and task-event batching remain separate follow-ups.
