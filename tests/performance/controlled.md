# Controlled revision comparisons

Run the same current service benchmark harness against two immutable revisions:

```sh
tests/performance/run.sh up
tests/performance/run.sh controlled BASELINE_REF CANDIDATE_REF comparison-name
tests/performance/run.sh compare \
  .local/performance/comparison-name/baseline.txt \
  .local/performance/comparison-name/candidate.txt
```

Refs are resolved to commit IDs once at startup. The candidate must be committed;
uncommitted production changes are not measured. The harness comes from the current
working tree, including any uncommitted harness changes, and is copied identically
into both detached temporary worktrees. Its exact sources and SHA-256 checksums are
saved in the result. No branch checkout in the caller's worktree is changed.

Requires Git, Bash, Go compatible with both revisions (including `testing.B.Loop`),
Docker Compose, and `sha256sum`. The ordinary isolated performance database must
already be running. `run.sh` holds the same per-user database lock used by all
performance lifecycle and benchmark commands for the complete comparison.
Calling `controlled.sh` directly is rejected without the lock owner's token.

The explicit harness allowlists the `internal/services` performance benchmarks,
fixture helpers and equivalence tests, plus the `internal/perftest` fixture and
guard files. Revision-specific
service test files are removed only inside the temporary worktrees. All production
service code and dependency manifests come from the selected revisions. The separate
`BenchmarkDayReportRange`, located in a different integration test file, is not
part of this comparison. The fixed matrix has 40 cases: 16 CalendarPerformance
and 24 TransactionalPerformance cases. Skipped or missing cases fail the run.

Both service binaries and both safety-test binaries are compiled before execution.
Each revision runs the current guard tests and performance fixture tests before
warmup. An additional untimed preflight compares all 40 workloads across the two
revisions: logical fingerprints and row counts after complete fixture setup
(including recurrence/focus), normalized business responses, and persisted state
after the operation. Missing or different evidence aborts before any warmup or
measured sample. The evidence files remain in the artifacts for inspection. UUIDs are mapped to
semantic identities with references preserved; the global focus sequence is
normalized to its account-local rank. Other persisted values are retained. Business response order is preserved except
for UUID-only completed-ID sets and UUID tie-breaks between tasks/entries with
identical semantic sort keys; these are sorted by stable task identity. Day order,
focus order and order between different semantic sort keys remain significant.
Identical generator source and seed alone are not sufficient because setup calls
the domain services of each revision. An API, fixture, or schema incompatibility aborts with an error; the runner
does not adapt the harness differently for one revision. The guarded connection
checks the disposable localhost database and its marker. Existing migration logic
remains revision-specific, so compare schema-compatible revisions against the
same isolated database. The runner requires identical Git objects for the migration
directory and migration runner before using the database. This is not a migration rollback test. The runner never
resets the database or deletes unrelated accounts; fixtures use their existing
rollback or owned-account cleanup. A killed process may require inspecting its
leftover fixture before retrying.

Each revision receives one full warmup invocation, excluded from the comparison
files. Six measured pairs then alternate order:

| Pair | First | Second |
| --- | --- | --- |
| 1, 3, 5 | Baseline | Candidate |
| 2, 4, 6 | Candidate | Baseline |

Each invocation starts a fresh process and executes three iterations per case.
Both sides use the same database sequentially. Fixtures are recreated/restored
outside measured timing by the benchmark harness. TransactionalPerformance
includes full transaction commits; CalendarPerformance retains its rollback and
savepoint measurement boundary. These are service measurements, not HTTP latency,
worker throughput, or concurrent load.

Protocol `controlled-v2` completes synchronous `VACUUM (ANALYZE)` outside
measurement: before each Calendar size/state fixture transaction and after every
Transactional fixture reset. Each maintenance call has a two-minute deadline;
failure aborts the run. Both revisions receive the identical current harness.
This replaces ANALYZE-only transaction setup, which could repeatedly interrupt
autovacuum and accumulate dead-row/index churn. Ordinary vacuum reclaims reusable
space and updates planner statistics; it does not reset caches or make the two
physical layouts identical. No VACUUM FULL or autovacuum setting changes are used.
Calendar's savepoint iterations still share a transaction and cannot vacuum until
that transaction ends. Setup wall time increases and remains excluded from
`ns/op`, allocations and query budgets. Do not combine v1 and v2 timing samples or
attribute differences between those protocols to application changes.

No cache flush is attempted. Operating system and PostgreSQL caches persist across
processes and revisions; cache state is unmeasured. Warmups and alternating order
reduce some first-run and drift effects but cannot prove equivalent cache state or
eliminate background workload, thermal, and host noise. Runtime logs record actual
pool capacities; do not infer them from a shared default. Use an otherwise idle
host and review raw samples before interpreting benchstat significance.

Results are published atomically only after every measured invocation contains
exactly the complete expected matrix and required family metadata. Reusing a label
is rejected. Failures print their error, remove temporary worktrees/binaries, and retain logs in
a clearly named `FAILED-...` directory containing `FAILED.txt`; no directory named
as a successful result is created. Never use incomplete outputs for comparison. The result includes:

- `baseline.txt` and `candidate.txt`: six measured samples per case, benchstat inputs.
- `*-warmup.txt`: warmup output retained separately for audit.
- `*-1.txt` through `*-6.txt`, `order.txt`, and `benchmark-keys.txt`: individual samples and execution sequence.
- `environment.txt`: immutable commits, harness HEAD/status, Go build/runtime and host metadata, database settings, fixture/cache policy, and runtime family metadata.
- `harness/`, `harness.sha256`, build logs and preflight logs: reproducibility and compatibility evidence.

Run `bash tests/performance/controlled_test.sh` for the database-free regression
suite. It uses a temporary real Git repository/worktrees and stub compiler/database
tools to check ordering, excluded warmups, complete sample counts, build/guard/run
failures, missing samples, lock ownership, cleanup, and atomic publication.

Operation durations (settlement, materialization, Calendar reads, analytics) are
inclusive of nested operations. Do not add them together as total request latency.
`ns/op` is the benchmark's measured boundary; HTTP p95/p99 comes from the separate
k6 workload. A benchmark with fewer than six samples or different harness/schema
must not be mixed into these comparison inputs.

Initial protocol validation (2026-12-07, before the cross-revision semantic
preflight was added): compared `8d4bc75` (before settlement
batch writes) with `6c3f383` using this protocol on local PostgreSQL 18.3 and
Go 1.26.0. Both sides completed all 40 cases with six measured samples each
(480 measured samples total), plus separate warmups. This verified the original sampling
protocol; it is not a production capacity or latency claim. Docker was
unavailable in that execution environment, so the metadata-only Compose command
was adapted locally to query the same standalone PostgreSQL instance. Compose
lifecycle correctness remains covered by the existing CI job.

Review validation: the semantic preflight was run twice on the candidate and once
on `8d4bc75`; all 40 cases produced identical complete-setup fingerprints/counts,
normalized business outputs and post-operation persisted-state fingerprints/counts.
Regression tests reject missing/incomplete/different evidence before benchmarks,
including when `rg` is unavailable. This check complements the original 480-sample
sampling validation above; it does not rerun or replace those timing samples.

The [scheduled workflow](automation.md) runs this protocol weekly after relevant
changes, using the reviewed `controlled-baseline.json` revision and the triggering
main SHA. It also runs benchstat and retains advisory results in Job Summary and
artifacts. Incompatible schema/harness or semantics still fail preflight; no
baseline is automatically advanced. Manual comparisons remain available.
