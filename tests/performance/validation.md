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
