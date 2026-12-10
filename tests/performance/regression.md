# Deterministic performance regression gates

`tests/performance/run.sh test` runs the gates in CI through the existing
`TestPerformance` selection. To run just the gates locally:

```sh
tests/performance/run.sh up
tests/performance/run.sh regression
```

Use the disposable, marked performance database described in [README.md](README.md).
The fixture goes through `perftest.Open`, so an arbitrary application or production
connection is rejected. The runner fixes the local DSN and uses the existing
exclusive performance lock. No additional database or service is needed.

The checked-in baseline is
`apps/api/internal/services/testdata/performance_regression_v1.json`.
Its 24 cases cover 150/1000 base tasks, settled/unsettled state, Calendar ranges
of 1/7/42/93 days, and week/month reports. Each includes the bounded daily
recurrence and three completed focus sessions from `transaction-v1`.

## Measurement and budgets

Each case starts from a fresh committed fixture, using seed 65 and the frozen
clock `2030-03-20T12:00:00Z`. The measured context encloses exactly one call to
the same `f.calendar` or `f.period` helper as
`BenchmarkTransactionalPerformance`. This includes `WithTx`, connection
acquisition, account locking, settlement batches, materialization, reads and
commits. Reset, ANALYZE, semantic evidence reads and cleanup are outside that
context.

| Metric | Scope |
| --- | --- |
| `queries/op` | All SQL statements, including transaction/control SQL and batch queries |
| `tx/op` | Account-lock acquisitions, checked against lock holds and settlement calls |
| `settle-queries/op` | Queries exclusively attributed to `planning.settle` |
| `materialize-queries/op` | Queries exclusively attributed to `planning.materialize` |
| `calendar-read-queries/op` | Sum of the four Calendar read stages; Period also uses `calendar.load_days` |
| `analytics-queries/op` | Queries exclusively attributed to `analytics.period`; zero for Calendar |

Every ceiling equals the measured main value; there is no percentage allowance
or guessed headroom. All six keys are mandatory, including intentional zeroes.
Diagnostic stages must be present for the actual operation, and total query
instrumentation must cover stage queries plus transaction control statements.
Missing cases, fields or instrumentation fail. The baseline records its source
commit, fixture version and baseline format version.

The gate also compares input and resulting database row counts and normalized
SHA-256 fingerprints, plus the business response fingerprint. It reuses the
controlled-equivalence normalization: random UUIDs become semantic identities,
references remain connected, only UUID sort ties are normalized, and the global
focus sequence offset is removed while preserving order. Task/event/snapshot,
recurrence and focus contents remain part of the comparison. Lower query counts
cannot pass by losing fixture data, output or persisted work. Independent
assertions also require task/recurrence/focus inputs, Calendar day coverage,
report planned work, and exact current/comparison focus totals.

The initial baseline was measured from main
`36c68ed66bc7a305d8eec04b1c9ac291d64837a2` on guarded local PostgreSQL 18.3.
Both task sizes produced these same counts. Settled requests use one transaction
and four settlement queries; unsettled requests use two transactions and 255
settlement queries. The JSON retains independent records and semantic evidence
for both sizes.

| Scenario | Settled SQL | Unsettled SQL | Settled materialize | Unsettled materialize | Calendar read | Analytics |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Calendar 1 | 17 | 399 | 4 | 132 | 6 | 0 |
| Calendar 7 | 17 | 399 | 4 | 132 | 6 | 0 |
| Calendar 42 | 62 | 444 | 48 | 176 | 7 | 0 |
| Calendar 93 | 70 | 452 | 56 | 184 | 7 | 0 |
| Week | 37 | 419 | 14 | 142 | 7 | 9 |
| Month | 51 | 433 | 28 | 156 | 7 | 9 |

The task-list visibility migrations added three columns to `tasks` and one to
`settings`. The input and post-operation row fingerprints were remeasured at
`5ec8b00dc31c402fc991ad1f691192753b674d2f` to cover those columns. The
`sourceRevision` above the cases identifies the original query budgets.
All 24 cases reproduced the original row counts and business response hashes.

The negative tests exceed every budget, remove every case and metric, substitute
an unknown case, remove required diagnostic stages and mutate semantic evidence.
They run without PostgreSQL. Baseline validation also runs without PostgreSQL;
actual measured cases skip only when the dedicated test DSN is absent.

There are no wall-clock, allocation, RAM, disk, acquisition-time or lock-time
thresholds on shared CI runners. These remain controlled measurement/reporting
concerns, separate from deterministic SQL and transaction gates. The separate
[scheduled suites](automation.md) collect advisory timing/load evidence; they do
not automatically update this baseline or impose PR timing gates.

## Reviewing an intentional change

First run the normal gate. Investigate increased counts or changed evidence;
do not increase a budget to conceal an unintended regression. To obtain a
candidate report without modifying the baseline:

```sh
tests/performance/run.sh regression-record candidate
```

This writes `.local/performance/regression-candidate.json`, refuses an existing
output path and refuses record mode when `CI` is set. It never updates testdata.
Review the six counts and semantic fingerprints for all 24 cases against the
checked-in baseline. Explain changed workload or unavoidable added queries in
the PR, obtain review, then explicitly copy the approved report into the
baseline and rerun `regression`. Record from the intended source revision;
the runner records `git rev-parse HEAD`, so document any uncommitted changes
in the review. When fixture meaning or gate format changes, increment the
version and update the test contract deliberately.

For a guarded non-Docker test environment, the equivalent recorder command is:

```sh
cd apps/api
PERF_REGRESSION_SOURCE="$(git rev-parse HEAD)" \
PERF_REGRESSION_RECORD=/absolute/new-report.json \
go test ./internal/services -run '^TestPerformanceRegression$' -count=1 -v -timeout=15m
```

It still requires the existing `PERF_ENV=performance`, dedicated
`PERF_TEST_DATABASE_URL`, local database guard and marker. No recording path
bypasses those safeguards. Do not use record mode in CI or automatic baseline
update jobs.
