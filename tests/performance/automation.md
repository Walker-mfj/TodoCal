# Scheduled performance measurements

[Scheduled performance measurements](../../.github/workflows/performance-scheduled.yml)
runs only on the default branch for schedules. It uses GitHub-hosted Ubuntu 24.04
and the disposable performance PostgreSQL database, never production/Lightsail or
production credentials. Query/transaction regression gates remain mandatory in
ordinary PR/main CI; these scheduled measurements do not become merge gates.

| Suite | Vietnam time (UTC+7) | UTC cron | Work |
| --- | --- | --- | --- |
| Nightly | Monday–Saturday, 03:17 | `17 20 * * 0-5` | Service/legacy and transaction benchmarks; k6 read then mixed |
| Weekly | Sunday, 03:47 | `47 20 * * 6` | Controlled baseline/candidate comparison; k6 read then mixed |

Schedules may be delayed by GitHub. The weekly suite replaces that night's
ordinary benchmark run to avoid duplicating Calendar/transaction measurements;
the frozen legacy report benchmark remains covered by the other six nights.
There is no nightly synthetic traffic to the deployed application.

## Change detection and cost bounds

The planner compares the captured candidate SHA with the latest successful
**scheduled run of the same suite**, among the most recent 100 successful
scheduled workflow runs. It inspects changes under `apps/api`, `tests/performance`,
`scripts`, shared GitHub actions, the performance/CI workflows and `Makefile`.
Markdown-only and frontend-only changes do not trigger measurements. Deleted or
renamed backend paths count. Dependencies, migrations and harness changes count.
No relevant change skips all measurement jobs and records the reason in Summary.
Missing history or an unavailable old revision conservatively runs the suite.
An API/history error fails planning instead of silently declaring no work.

Failed/cancelled and manual runs do not advance the scheduled reference. A
successful no-change skip can advance it across unrelated changes. Nightly and
weekly histories are independent, so nightly execution cannot suppress the weekly
comparison. `workflow_dispatch` with `nightly` or `weekly` forces the complete
suite even when the candidate has not changed. No extra label or repository secret
is required; the workflow token has only contents/actions read access.

The benchmark/controlled job and the k6 job use separate runners/databases, so
load generation cannot compete with service measurements. Read and mixed execute
sequentially, each with a newly seeded fixture. A failed read run stops that job
before mixed; failure of one matrix job does not cancel the other. Planning has a
5-minute timeout and each measurement job a 60-minute timeout. Scheduled runs
queue instead of cancelling an active comparison. These are upper bounds, not
runtime estimates; review actual job duration and artifact usage before increasing
frequency. Retention is 30 days; artifacts and runner minutes still consume the
repository's applicable Actions allowance.

## Measurement and failure policy

- Ordinary benchmarks retain six samples of three iterations per case, raw
  `ns/op`, `B/op`, `allocs/op`, query/stage measurements and environment metadata.
  The Summary shows medians within that run, not cross-day performance deltas.
- Controlled retains the [40-case paired protocol](controlled.md), full untimed
  semantic preflight, six alternating measured pairs and a benchstat report.
- k6 retains [read/mixed profiles](load.md), each 10 VUs for 30 seconds. Scheduled
  runs set `PERF_LATENCY_MODE=advisory`: workload and endpoint latency submetrics
  are still recorded, but only timing thresholds are removed. Summary highlights
  observed p95 at or above the existing 3-second reference. Inactive endpoint
  submetrics are not reported as measured zero-latency requests.
- HTTP failures, business checks, missing iterations, post-run SQL verification,
  fixture cleanup, setup/build errors and missing result evidence remain failures.
  No whole-test `continue-on-error` or blanket success fallback is used.
- Database shutdown, summary and artifact upload use `always()`. Failed runs keep
  logs and are labelled incomplete; they do not produce a valid comparison. A
  hard cancellation/host loss can still interrupt best-effort cleanup; each job's
  database is disposable and no production data is involved.

Timing changes on shared CI are advisory. A slow query can keep the same SQL count;
use timing evidence alongside the separate deterministic regression gates. No
latency percentage threshold is introduced until variance is measured. Do not
compare k6 runs with different dates/fixtures as if they were a controlled pair;
HTTP uses wall-clock dates and settled fixtures, as documented in the load runbook.

## Controlled baseline

[`controlled-baseline.json`](controlled-baseline.json) pins a full reviewed commit
SHA, independently of the latest successful schedule. The initial revision is
main after the performance documentation consolidation. It is a comparison
reference, not a production SLO or a claim that timing has already passed.

The candidate and harness are pinned to the triggering commit. The runner still
requires identical migration definitions/runner and an identical harness across
both revisions. Schema/API/harness incompatibility or changed business results
fails the comparison with retained diagnostics; it is not evidence of a latency
regression. Do not silently substitute a different baseline or weaken equivalence
checks. For an intentional incompatible change, review the new behavior and
measurement evidence, then update the baseline SHA and reason in a PR. This does
not update the independent SQL-count regression baseline.

## Manual use and artifacts

The existing [Manual performance experiments](../../.github/workflows/performance.yml)
workflow also supports `benchmark`, `controlled` and individual k6 profiles.
Manual k6 defaults to advisory timing; choose `enforce` to retain the original
3-second gates. Local `run.sh load` retains `enforce` by default; opt in with
`PERF_LATENCY_MODE=advisory`. Correctness and cleanup are mandatory in both modes.
Manual Controlled requires explicit full baseline/candidate SHAs. The scheduled
workflow's manual weekly suite instead uses the checked-in baseline.

Use Job Summary for candidate/baseline, status, medians, endpoint p50/p95/p99 and
benchstat. Download artifacts for full raw samples, environment/fixture metadata,
throughput/check/error metrics and SQL verification. Scheduled artifacts include
planning decisions separately; manual artifacts retain the existing seven-day
policy. No PR comments, external alert routing, baseline writes or host collectors
are added.

The planner/reporter and its tests use Node.js 24 built-ins (`node:test`), with no
extra npm dependencies. Infrastructure tests in ordinary CI cover change detection, failure/missing
result reporting, advisory/enforced k6 thresholds and runner failure propagation.
Run them locally without Docker:

```sh
node --test tests/performance/ci.test.mjs tests/performance/k6/thresholds.test.mjs
bash tests/performance/load_test.sh
```
