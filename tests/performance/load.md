# Phase 2: bounded local k6 experiments

Start the disposable database, install the pinned k6 release (archive SHA-256 is verified), then run a named experiment:

```sh
bash tests/performance/install-k6.sh
export PATH="$PWD/.local/tools/k6:$PATH"
tests/performance/run.sh up
tests/performance/run.sh load smoke smoke-01
tests/performance/run.sh load read read-01
tests/performance/run.sh load mixed mixed-01
tests/performance/run.sh down
```

The performance database must be empty and carry its disposable marker. Existing seed data is refused; use `reset --discard-fixture` only when you intend to discard that fixture. The shared runner lock covers seeding, HTTP traffic, verification and cleanup, including other worktrees. Never invoke `load.sh` directly. Python 3, curl, Go, native k6 and Docker Compose are required. The installer supports Linux and macOS amd64/arm64; it pins k6 1.6.0, not an automatically updated release.

| Profile | VUs | Duration | Work |
| --- | ---: | ---: | --- |
| smoke | 2 | 10 seconds | Reads and mutation correctness |
| read | 10 | 30 seconds | Tasks, one-day Calendar, weekly/monthly Reports |
| mixed | 10 | 30 seconds | Reads plus create/complete and receipt replay |

Each VU owns an account. The fixture has 20 accounts with 100 tasks each, uses the existing domain fixture generator and settled history, and records the UTC seed time, timezones, counts and fingerprint. HTTP uses the real wall clock; compare runs on the same date and inspect manifests. This is a small initial load profile, not a heavy-account capacity test. Reruns recreate the fixture after cleanup; never reuse mutated data for a candidate comparison.

`cmd/perfhttp` is a separate, test-only entrypoint. It requires the exact guarded loopback database and binds only `127.0.0.1:55440`. It composes production controllers/router/authentication with pool max 4. Fixture credentials use the production Argon2id format; clients log in normally and use real session cookies and CSRF tokens. No production authentication code is changed. The fixed disposable password is public and must never be used outside this fixture. Manifests contain no sessions or tokens.

Scheduler, delivery workers, reverse proxy and telemetry exporters are excluded. This measures the direct API on the same host as k6. Setup authenticates one account per VU in pairs with separate cookie jars before the timed scenario. Each VU installs its own session and CSRF token. HTTP 503 gets at most two retries after 250 ms and 500 ms. Other unexpected statuses stop setup immediately. Failed attempts still count toward the HTTP error threshold. Auth latency remains in global metrics but is excluded from `phase:workload` latency. Expected foreign-account 404 and stale-revision 409 responses count as successful checks. Reports and Calendar have response invariant checks. Mixed traffic replays idempotency keys, checks the stored revision/state and then verifies event counts and account ownership in PostgreSQL after VUs stop.
The k6 summary records successful mutation iterations per account, including
explicit zero counts. SQL verification requires that evidence and compares it to
the exact workload task/event counts. It also verifies that every original task, event, snapshot and snapshot-entry
row remains unchanged; additional rows produced by normal settlement are allowed.
A run cannot pass simply because all surviving tasks look valid.

Requests have a 10-second timeout and each iteration sleeps 250 ms. The script rejects more than 20 VUs or durations outside 1–120 seconds, while the runner exposes only the fixed profiles above. HTTP/business-check failures remain mandatory in all modes. Local runs default to `PERF_LATENCY_MODE=enforce`, which also gates workload and selected endpoint p95 below 3 seconds. `PERF_LATENCY_MODE=advisory` removes only latency gates while retaining all submetrics and correctness checks. Scheduled runs and the manual workflow default to advisory timing, with p95 at or above 3 seconds highlighted in Job Summary. These are initial reference values, not production SLOs. Graceful stop is bounded at 20 seconds. Constant-VU traffic is a closed workload, so it does not measure saturation at a fixed arrival rate and has no meaningful dropped-iteration rate. Stress, spike, soak and open arrival-rate profiles remain follow-up work.

Results appear atomically in `.local/performance/<label>/`: k6 summary JSON/text, per-endpoint p50 (`med`), p95/p99 and throughput/error/check metrics, fixture manifest (including effective pool capacity and PostgreSQL version), build/runtime metadata, harness sources/checksums, API cumulative CPU time/RSS samples and post-run SQL verification. Latency submetrics cover all named requests: startup login, separate teardown login, me, tasks, Calendar, weekly/monthly reports, foreign-task denial, create/replay-create, completion/replay-completion, stale-revision denial, task verification and teardown requests. Supplemental diagnostic submetrics do not introduce stricter latency thresholds.

CPU samples are for the API process; PostgreSQL CPU/RAM, disk I/O and pool/lock/stage metrics are not collected by this HTTP harness. Use the controlled Go benchmark for query/stage measurements. Same-host or shared CI timings cannot establish production capacity.

The runner stops the API and deletes only manifest-owned accounts on success or failure. Failed runs retain diagnostics with `FAILED`, never under the requested success label. If cleanup fails, inspect the isolated DB before retrying. Existing result labels cannot be overwritten. Hard kills/host loss can leave a stale lock or fixture; follow the main README's stale-lock guidance.

The **Manual performance experiments** GitHub workflow offers these three profiles, standalone benchmarks and the controlled Go protocol. The [scheduled workflow](automation.md) runs read/mixed after relevant backend changes, with independent databases from the benchmark jobs. It has a 45-minute timeout, fixed Ubuntu runner, cancellation, cleanup and seven-day artifacts; it does not use production secrets or provision a server. Routine CI runs shell lifecycle regressions and the guarded HTTP fixture/auth integration test, not k6 load.

Implementation validation (2026-12-07): native k6 1.6.0 against local PostgreSQL
18.3 completed smoke (2 VUs/10s), read (10 VUs/30s) and mixed (10 VUs/30s), with
zero unexpected HTTP failures and all business checks passing. Post-run SQL
verification and fixture cleanup passed; a final smoke rerun left zero users in
the disposable database. Shell failure/lock/publication tests, HTTP authentication
integration with the race detector, Go build/vet/lint and architecture checks
also passed. Local validation used standalone PostgreSQL because Docker was not
available; the CI correctness job exercises Compose separately.

Review validation: smoke/read/mixed were rerun with mandatory per-account mutation
counts, original-row inventories and all 15 named latency submetrics. Database
regression tests deliberately delete every successful workload task or original
tasks/events/snapshots/entries and require verification to fail. Missing mutation
evidence is rejected; explicit zero evidence permits read-only accounts. Names
not exercised by a profile have no latency observations; their zero-valued
summary statistics must not be interpreted as measured response times.

The `login` latency submetric contains only setup login attempts. The serial cleanup authentication is tagged `teardown_login`; both stay outside `phase:workload`. Startup login percentiles have few samples and must not be interpreted as steady-state authentication capacity.
