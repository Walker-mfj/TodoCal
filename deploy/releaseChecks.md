# TodoCal release checks · 2026-12-22

## Merge and rollout

[Protect main](https://github.com/Walker-mfj/TodoCal/rules/29353597) requires a PR and the six GitHub Actions jobs observed on [PR 132](https://github.com/Walker-mfj/TodoCal/pull/132). Keep Web, API, API integration, performance correctness, API lint and Browser (chromium) names synchronized with the rule before renaming jobs. The rules API confirmed all six checks from app 15368, zero required approvals and no bypass actors. Firefox and WebKit run on main. No test PR was merged.

PR and production summaries compare the checkout with the review base or first parent. The installed migration fingerprint remains authoritative. Runner, startup script or dependency changes take the offline path even without SQL changes. Unknown compatibility also requires offline maintenance.

Before enabling Expense, back up PostgreSQL and apply **000041** using the offline migration procedure. Verify the API serves the account ledger before releasing the app. Keep the schema on a frontend rollback.

Apply **000040** before starting the new notification worker. It serializes delivery with session revocation while allowing credential rotation. Keep the trigger in place until all new workers have stopped before a schema rollback. Deploy the API before the web build so saved backlog IDs and compact calendars are supported.

The previous **000039** migration adds a concurrent index on auth attempts. Plan a writer interruption. The host stops the old writer, runs the existing backup step (1800 s limit), migrates (180 s limit), starts the new slot and verifies proxy readiness. Install the reviewed blueGreen.py on the host during a quiet deployment window for the new phase timings. Measure external readiness separately. Check schema_migrations for version and dirty state and pg_index for indisvalid and indisready before resuming a held deployment. Follow [migration recovery](lightsail/blueGreen.md#schema-changes). Never assume a binary rollback can reverse committed data changes. Split large changes into compatible expansion, bounded backfill and later removal.

Actions and API base images are pinned. Renovate schedules routine updates on Mondays (Vietnam time) once a release is at least seven days old. Security fixes can open any day without that delay. Merge major updates manually, including major security fixes. Other updates use GitHub squash auto-merge after required checks pass. Check the Renovate dashboard for blocked upgrades and Dependabot alerts for vulnerabilities. The publisher checks a newly built image before pushing or promoting it. An identical API tree and fingerprint can still reuse an existing tested digest.

## Local evidence and limits

Run from the root with Docker. All accounts are synthetic. The optional burst starts two 512 MiB slots sharing a scheduler lock. It uses a disposable database with 100,000 generated auth buckets. The smoke command without the flag runs in the publisher.

```sh
docker build -t todocal-api:smoke apps/api
python3 deploy/lightsail/smokeImage.py todocal-api:smoke --burst
```

| Local check | Observation |
| --- | --- |
| Fresh image to readiness including migration | 0.686 s, schema 39 clean, login and Asia/Ho_Chi_Minh Calendar succeeded |
| Concurrent index DDL, 100,000 synthetic buckets | 0.069 s including Docker exec |
| 120 reads, 8 concurrent requests to one account across two slots | Client p95 34.84 ms, p99 40.41 ms |
| Calendar and backlog | 1,017 response body bytes per empty pair. Mean 13.5 and 13.58 traced DB calls per read by slot including the initial Calendar probe |
| Per-slot p95 in ms | Pool acquire 0.003 / 0.002, DB queries 32.66 / 35.25, account acquire 27.76 / 32.58, hold 6.00 / 5.44 |
| 40 valid registration attempts, 20 concurrent | 14 created and 26 auth_busy. Both slots remained ready |
| Per-slot registration and memory | p95 640 / 660 ms, admission p95 415 / 407 ms, peak RSS 288168 / 298648 KiB, cumulative CPU 1.78 / 2.43 s, zero throttled periods |

These samples describe one local run. Results vary with host load and fixture size. Repeat on representative staging hardware before sizing host capacity. Include PostgreSQL, proxy, tunnel, deployment processes and OS headroom. Keep the 640 MiB host overlap guard. The two process limits allow four concurrent 64 MiB Argon2 workspaces plus runtime and heap overhead. RSS can stay high after release. Each process allows two running and four waiting for up to two seconds. Overload returns 503 auth_busy with Retry-After 2. Existing email and IP rate limits still return 429. No account, password or IP enters stage labels.

HTTP deadlines are 2 s for probes, 8 s for password operations, 22 s for Calendar and reports, and 12 s otherwise. PostgreSQL gets the remaining time after pool admission less a 100 ms margin. Lock timeout is capped at 1.5 s. The outer context covers all planning batches. Earlier committed 31-day checkpoints survive cancellation. After uncertain domain responses, including 503 request_timeout, retry the original key, URL and bytes. The commit timeout test uses a deferred trigger and checks both receipt and task counts. Rollback uses a separate cleanup context. Migrations use their own policy.

The Settings rehearsal went from two Calendar/backlog reads to zero. Extra pages detach on leaving Calendar. Preferences and device commands invalidate only notifications within the owning account. Timezone, recurrence, unknown mutations and reconnect retain broad refresh. Dormant caches are marked stale. Keep the settings-row lock until wait events and traces justify a change. Account acquire includes the SQL round trip. Compare pg_stat_activity wait_event_type and wait_event alongside account timings before attributing latency to lock contention.

## Frontend release and rollback

The build produces an export with a UUID, private maps linked to the source revision and a dependency manifest. The deploy workflow archives the clean public export for 30 days, then retains JS, CSS and media from two preceding builds by exact path and SHA-256. HTML, version.json and the service worker always come from the selected export. The first rollout from a legacy version without a manifest starts the window. Maintain API compatibility across all three builds.

For rollback, pause competing publications and select the web-export artifact of a previously verified successful production run. Extract into a clean apps/web/out in a separate checkout with reviewed Worker logic and the production bindings. Confirm the artifact revision, version.json and absence of maps. Retain assets from the live release before republishing. Reuse the already uploaded source maps. A direct Worker rollback loses newer chunks.

```sh
node deploy/cloudflare/release.mjs retain
(cd deploy/cloudflare && npx --no-install wrangler deploy)
node deploy/cloudflare/release.mjs verify
```

Verification compares the exact build ID, HTML and dependency manifest. It checks script bytes and security headers on a script from each build, HTML and API readiness. A failed check needs investigation of propagation, cache and selected revision. Do not immediately alternate deployments.

Rehearse locally with two clean exports that differ in their lazy Calendar code. Use the same header generator for both. The Chromium harness uses synthetic API responses and real static imports.

```sh
node deploy/cloudflare/rehearseRelease.mjs path/to/export-a path/to/export-b
```

A local run used Calendar code from the parent of c24ada4 and the current checkout. Both directions fetched a retained lazy script and rendered Calendar. CSP initially reported FullCalendar's bundled data font. After adding font-src data: alongside self, Chromium reported zero violations on those paths. Keep CSP report-only while checking authentication, Settings, push and telemetry on the edge. Inline Next scripts are hashed at export. Dynamic styles still need inline support. Count /api/csp-report requests without collecting URLs or report bodies. HSTS applies only to this HTTPS host for one day. No preload or subdomain coverage.

## Lifecycle and alert acceptance

The leader expires at most 500 auth buckets per minute older than 30 minutes with SKIP LOCKED, leaving an extra limiter window. The two-second operation runs independently of export settings. Monitor auth_expiry deleted, failures and oldest_age_seconds. Keep limiter ordering until an earlier IP admission check can preserve attempt accounting. Use the [read-only audit](lifecycle/audit.sql) across several UTC days to compare receipt age and bytes, push-linked sessions, eligible arrivals, deletions, blocked reasons, WAL deltas between resets and page duration. Never expire receipts solely by age. A finite horizon needs server-enforced rejection of old commands, including legacy intents. Preserve revoked subscription references until consent survives cleanup. Keep the current daily ceilings.

The leader emits scheduler_health once per minute per business lane. A successful empty check updates last_success_unix. Future work includes provider backoff. An unchanged eligible deadline overdue for at least two minutes and observed unchanged for two minutes raises stalled. Unknown reconciliation after 17 minutes has a separate signal. Use the [logs chart](lifecycle/schedulerAlerts.sql) for stalled or stale values above zero. Monitor absent lane samples over five minutes separately. Dispatch counts reflect committed terminal outcomes and retries since the previous emission. Counters restart on leadership change. Watch exporter drops and the daily budget. Do not infer request totals from sampled logs.

The local scheduler test held Focus, left Dispatch in the future and Horizon idle, observed only Focus stalled, then released it and verified idle recovery. The exporter test covers queue loss and removes identifiers. Monitor lifecycle health separately on its 15-minute cadence with a 45-minute missing signal threshold. Keep the 24-hour full-scan and 48-hour success-age rules, paused and budget exclusions, and receipts off. See the [live source record and incident procedure](lifecycle/README.md). Provider delivery remains open. Use an isolated staging policy, interrupt ingestion, confirm an incident at the intended recipient, restore ingestion, and record UTC open and close times plus routing evidence.

## Performance baseline

Weekly evaluation writes ratios.json with paired ratios, medians and over-budget cases. A schema reset retains the absolute k6 gate and pins the measured schema revision. A relative slowdown produces a warning even if reset succeeds. Review the warning against subsequent application changes before interpreting results. The regression fixture exercises 1.20× timings under the absolute latency ceiling. Ordinary promotion still requires the original relative criteria and a family improvement.
