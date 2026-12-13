# Scheduled performance measurements

[Scheduled performance measurements](../../.github/workflows/performance-scheduled.yml)
runs only on the default branch for schedules. It uses GitHub-hosted Ubuntu 24.04
and the disposable performance PostgreSQL database, never production/Lightsail or
production credentials. Query/transaction regression gates remain mandatory in
ordinary PR/main CI; these scheduled measurements do not become merge gates.

| Suite | Vietnam time (UTC+7) | UTC cron | Work |
| --- | --- | --- | --- |
| Nightly | Monday–Saturday, 03:17 | `17 20 * * 0-5` | Report/Calendar and transaction benchmarks; k6 read then mixed |
| Weekly | Sunday, 03:47 | `47 20 * * 6` | Controlled baseline/candidate comparison; k6 read then mixed |

Schedules may be delayed by GitHub. The weekly suite replaces that night's
ordinary benchmark run to avoid duplicating Calendar/transaction measurements;
the current report benchmark on the frozen fixture remains covered by the other six nights.
There is no nightly synthetic traffic to the deployed application.

## Change detection and cost bounds

The planner compares the captured candidate SHA with the latest successful
**scheduled run of the same suite**, among the most recent 100 successful
scheduled workflow runs. It inspects changes under `apps/api`, `tests/performance`,
`scripts`, shared GitHub actions, the performance/CI workflows and `Makefile`.
Markdown-only and frontend-only changes do not trigger measurements. Deleted or
renamed backend paths count. Dependencies, migrations and harness changes count.
With no relevant change, measurements are skipped unless a weekly schema reset is pending.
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

Routine benchmark validation requires 52 cases: 12 report, 16 Calendar and 24 transactional cases. Controlled comparisons retain their 40-case matrix and compare Git revisions.

## Controlled baseline

[`controlled-baseline.json`](controlled-baseline.json) pins a full reviewed commit
SHA independently of the latest successful schedule. The SQL-count regression
baseline is separate.

### Automatic schema reset

If the migrations tree or `migrate.go` differs, weekly selects the most recent
first-parent commit changing either path and verifies that both Git objects
match the candidate. It records both references and runs even if the previous
weekly succeeded without advancing the tag. Controlled still checks harness
compatibility and equivalent business results. No timing comparison across
schemas is possible. Review the migration itself for performance impact.

Only a scheduled default-branch run may advance `perf-baseline` to that schema
commit. SQL regression, the complete controlled measurement and both k6
profiles must succeed, including the k6 p95 limits below. A failed gate keeps
the tag and triggers the normal failure alert. Ratios against the new reference
are informational for this reset because later candidate changes are excluded
from the tag. After a successful push, Slack receives the old and new SHAs,
reason and run link. Failure to deliver the notification does not roll back the tag.

Set `PERF_AUTO_SCHEMA_RESET=false` to disable reset writes. This is independent
of `PERF_AUTO_PROMOTE`, which governs same-schema improvements only. Manual
weekly runs preview the selection without writing. A reviewed change to the
JSON revision and reason can still override a tag for intentional behavior changes.

### Acceptance criteria for automatic promotion

Weekly runs evaluate the following policy. The scheduler reads the lightweight
`perf-baseline` tag if its commit includes the latest reviewed change to
`controlled-baseline.json`. Otherwise it uses the checked-in revision.
Promotion requires the candidate to descend from both the measured baseline
and the previously observed tag. A lease also guards concurrent tag changes.
Dispatch the weekly suite with `calibrate=true` for repeated same-SHA dry runs.
After calibration, set the repository Actions variable `PERF_AUTO_PROMOTE=true`
to enable same-schema promotions. Manual dispatches only report the decision.

- Evaluate only a completed weekly scheduled run on the default branch. Require
  successful controlled and k6 read/mixed results, equivalence checks, fixture
  verification and cleanup, plus a passing SQL-count regression check for the
  candidate SHA. Missing, skipped or incompatible evidence keeps the baseline.
- For each of the 40 controlled cases, divide candidate ns/op by baseline ns/op
  within each of the six measured pairs, excluding warmups. Require six finite
  positive ratios. Use their median as the case ratio. Every case must have a
  median at most 1.05 and at least five of its six ratios at most 1.10.
- For each family (Calendar and Transactional), compute the geometric mean of
  its case ratios with equal weight per case. Require both family ratios at
  most 1.00 and at least one at most 0.95. This requires a measured gain before
  advancing the reference and limits how much a slower case can be averaged away.
- For both k6 profiles, require the existing correctness checks and the same
  workload and selected endpoint p95 limits as local enforce mode (below 3 s).
  Evaluate only limits applicable to that profile and require observations for
  each applicable limit.
- Record both SHAs, per-case and family ratios, k6 gate results and the reason
  for the decision in the run summary. Advance only to the measured candidate,
  and only if the current baseline still equals the SHA used in the comparison.

## Manual use and artifacts

The existing [Manual performance experiments](../../.github/workflows/performance.yml)
workflow also supports `benchmark`, `controlled` and individual k6 profiles.
Manual k6 defaults to advisory timing; choose `enforce` to retain the original
3-second gates. Local `run.sh load` retains `enforce` by default; opt in with
`PERF_LATENCY_MODE=advisory`. Correctness and cleanup are mandatory in both modes.
Manual Controlled requires explicit full baseline/candidate SHAs. In the
scheduled workflow's manual weekly suite, the candidate is the dispatched SHA.
With `calibrate=false` (default), the baseline is the active `perf-baseline`
tag, falling back to the reviewed JSON revision when the tag is absent or
predates the latest reviewed reset. A schema mismatch then selects the compatible reference described above. With `calibrate=true`, both sides use the
candidate SHA. The plan summary shows the resolved SHAs.

Use Job Summary for candidate/baseline, status, medians, endpoint p50/p95/p99 and
benchstat. Download artifacts for full raw samples, environment/fixture metadata,
throughput/check/error metrics and SQL verification. Scheduled artifacts include
planning decisions separately. Each measurement attempt retains its own artifact
for 30 days. The evaluation summary identifies the successful attempt used for
each measurement. Manual performance experiment artifacts retain the seven-day
policy. Performance workflow failures can notify Slack as described below.

The planner/reporter and its tests use Node.js 24 built-ins (`node:test`), with no
extra npm dependencies. Infrastructure tests in ordinary CI cover change detection, failure/missing
result reporting, advisory/enforced k6 thresholds and runner failure propagation.
Run them locally without Docker:

```sh
node --test tests/performance/ci.test.mjs tests/performance/notify.test.mjs tests/performance/k6/thresholds.test.mjs
bash tests/performance/load_test.sh
```

## Slack failure alerts

[Performance failure Slack alert](../../.github/workflows/performance-alert.yml)
listens for completion of **Scheduled performance measurements** and **Manual
performance experiments**. It sends an aggregate message for `failure` or
`timed_out`, including workflow, branch, workflow revision, source attempt,
available failed job names and a link to the run's Summary/logs/artifacts. A
Controlled candidate can differ from the workflow revision; consult its Summary
for the compared SHAs. Failures include setup, planner, compatibility, correctness,
cleanup and artifact/report errors, not necessarily a performance regression.

Success, no-change skips and explicit cancellation are silent. Ordinary PR CI
(including its query regression job) is outside this alert's scope. Timing
advisories do not notify Slack when the workflow succeeds. The listener runs on
trusted default-branch code, accepts only same-repository schedule/manual runs,
and never downloads failed-run artifacts or checks out that run's code with the
webhook secret. It continues to send the run link if job-name lookup fails.

### One-time configuration

1. Create or reuse a Slack app with **Incoming Webhooks** enabled. Add a webhook
   for the channel that should receive performance failures. The destination is
   selected in Slack, not overridden in the payload.
2. In this repository, open **Settings → Secrets and variables → Actions → New
   repository secret**. Set the name to `SLACK_PERFORMANCE_WEBHOOK_URL` and paste
   the webhook URL as its value. Use a repository secret (the listener does not
   select a GitHub Environment). Never commit or paste the URL into logs/chat.
3. Merge the alert workflow onto the default branch. `workflow_run` listeners
   only activate there; old failures are not automatically replayed.
4. On the next eligible failure, check the notification workflow's Summary for
   `Slack failure alert delivered.` and verify the message reaches the intended
   channel. Unit tests use mocked HTTP and do not prove live Slack delivery.

### Verify delivery without running a load test

After the listener changes are on `main`, dispatch **Manual performance experiments**
from `main`, selecting `controlled`. Use `0000000000000000000000000000000000000000`
as baseline and a real full commit SHA as candidate. The nonexistent baseline
fails **Validate bounded inputs** before setup or measurement. The disposable
runner still attempts cleanup; this does not target production. Expect the source
run to fail and **Performance failure Slack alert** to succeed with
`Slack failure alert delivered.`. Confirm the message in the configured channel.
Successful or cancelled source runs intentionally skip the notification job.

A missing secret, timeout or Slack rejection fails the notification job visibly;
it never changes the original performance result or claims delivery succeeded.
Only HTTP 200 with Slack's `ok` response is accepted. Requests have a ten-second
timeout, refuse redirects and do not retry automatically: retrying an uncertain
delivery can duplicate messages. A new failed source attempt sends a new alert;
manually rerunning the notification job can also resend. This is not durable
exactly-once delivery. No per-matrix-job alert is sent. If Slack is unavailable,
the failed workflow and notification failure remain visible in GitHub Actions.

No live webhook is provisioned by this PR. Until the secret is configured and a
real delivery is verified, Slack alerting must not be considered active.
