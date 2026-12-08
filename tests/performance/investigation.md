# Performance run investigation — 2026-12-08

## Slack delivery and layout

Manual runs [47987454362](https://github.com/Walker-mfj/TodoCal/actions/runs/47987454362)
and [47987509032](https://github.com/Walker-mfj/TodoCal/actions/runs/47987509032)
both failed at `Validate bounded inputs`. Two successful notification workflows
followed. The two messages in the screenshot are consistent with two source runs,
not evidence of duplicate delivery for one run. Include source run ID and attempt
in the layout so future messages can be distinguished. Live delivery of the old
layout is confirmed by the operator; the revised layout is tested using mock HTTP.

The new layout separates header, identity, metadata fields, failed jobs/steps,
short explanatory context and the run button. Dynamic content stays plain text;
no mentions, log bodies or credentials are forwarded.

## Login latency

Nightly/Weekly read and mixed runs reported login p95 around 0.92–1.00 seconds.
Each VU logs in on its first iteration, and teardown logs in again. This is a
small startup-burst sample, not a steady-state authentication capacity test.

`Auth.Login` performs rate-limit/credential reads, Argon2id verification, then
transactional password recheck and session creation. Password verification uses
64 MiB, three iterations and two lanes. Ten concurrent verifications can put
roughly 640 MiB of hashing workspaces in flight, in addition to API and database
memory. SQL/transaction time has not been separately profiled in these HTTP runs.

A diagnostic benchmark exercises the actual `verifyPassword` implementation,
excluding SQL and HTTP. Run manually from `apps/api`:

```sh
GOMAXPROCS=2 go test ./internal/services -run '^$' \
  -bench '^BenchmarkPasswordVerificationBurst$' -benchtime=1x -count=3
```

Local Linux/amd64, AMD EPYC 9V74, Go 1.26.0, GOMAXPROCS=2:

| Concurrent verifications per operation | Burst wall time, three samples | Allocated bytes per burst |
| --- | --- | --- |
| 1 | 111.6, 71.1, 84.8 ms | about 64 MiB |
| 10 | 2753.7, 673.0, 695.4 ms | about 640 MiB |

These are complete-burst durations, **not per-request latency or p95**. Allocated
bytes are not a measurement of peak RSS. GOMAXPROCS limits Go scheduling, not the
host CPU quota; this is not a Lightsail simulation. The first concurrent sample
was much slower, reinforcing the need for repeated warm/cold measurements.

Hashing is a plausible contributor, not a proven explanation of the CI login
p95. Next isolate HTTP authentication at 1/5/10 concurrent logins and profile
password verification versus database/session time on a representative isolated
host. Do not lower hashing parameters based on these observations. The diagnostic
benchmark is not added to nightly or weekly matrices.

## Controlled timing variance

[Weekly 47977933891](https://github.com/Walker-mfj/TodoCal/actions/runs/47977933891)
compared `f0f3bd39df4ec35a5172b727dc77765b41325df2` against
`eb192b9b43713075639c73129cef6e79462abee6`. Production API code did not change
between those revisions. The same harness was used for both sides, equivalence
passed, and query counts remained unchanged.

The aggregate time geomean fell 5.23%. The settled 150-task weekly report appeared
30.24% faster (candidate uncertainty ±49%); the monthly report appeared 28.25%
faster (±43%). These numbers do not establish an implementation improvement.

Inspection confirms six samples per side, only three timed operations per sample,
one discarded warmup invocation per side, and alternating baseline/candidate
order. Each invocation restarts its process; OS/PostgreSQL caches are shared and
not flushed. Fixture setup is outside timing but can influence cache state and
background work. The workflow runs on a shared hosted runner. Logs cannot isolate
which of these effects caused the variance; alternation does not eliminate it.

Keep timing advisory. Before introducing percentage gates or claiming an
optimization, repeat a controlled comparison with the **same SHA on both sides**
to establish an A/A noise floor. If noise remains high, try more timed operations
and record elapsed cost before changing the scheduled matrix. Preserve raw
per-pair samples and correctness checks; do not automatically move the baseline
or treat a benchstat p-value alone as proof of improvement.
