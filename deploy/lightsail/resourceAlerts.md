# RAM and disk alert audit

This is an audit and rollout recommendation, not evidence that host alerting has
been deployed. Performance regression tests in CI protect deterministic query
budgets; they do not detect a production host running out of memory or storage.

## Verified on 2026-12-07

| Location | Observed configuration | What it does not prove |
| --- | --- | --- |
| Connected Better Stack account | Website monitor 5131235 and API/DB monitor 5131236; frequent/daily backup heartbeats 535307/535308; one telemetry alert, Exception spike | No RAM/disk alert was listed in the accessible account |
| Better Stack sources/dashboards | TodoCal Go source 2832226; no metric names matching `*mem*` or `*disk*`; dashboards for errors/web analytics/vitals and onboarding | No host resource dashboard/collector was listed; this does not rule out another collector/account |
| Repository: `blueGreen.py` | Refuses overlapping API slots when host `MemAvailable` is below 640 MiB | Only checked during a compatible deployment; no ongoing alert |
| Repository: `deploy.py` | Refuses a new image pull when `/opt/todocal` has less than 2 GiB free | Only checked before pulling an uncached candidate; no ongoing alert |
| Lightsail host | Operator audit found no resource collector/monitoring cron reference; RAM, root capacity and inodes had ample availability | A single sample and name-based inventory do not prove historical coverage or rule out custom checks |
| AWS, Sydney | Instance-role GetAlarms/DescribeAlarms returned AccessDenied | Alarms/actions remain unverified; inspect through an existing authorized console session |

Do not infer that a healthy readiness endpoint, a backup heartbeat, Docker memory
limit, deployment guard or Lightsail CPU alarm covers host RAM or disk capacity.
AWS distinguishes instance metrics from managed-database/container-service metrics.
In particular, `FreeStorageSpace` for a managed database is not a metric for this
project's PostgreSQL container on a Lightsail instance. Disk I/O and queue depth
also do not measure free filesystem space.

Implementation follow-up: [minimal collector and alert rollout](hostResources.md).
The follow-up includes a read-only host audit, tested one-minute sampler and
four heartbeat-based checks without paid metrics. Installation and active delivery still require host access
and live verification; repository implementation is not deployed coverage.

## Recommended next step

RAM and disk-capacity alerts are useful for this deployment because PostgreSQL,
API slots, Docker images/logs and local backups share the instance. First inspect
existing host checks and AWS alarms; retain them if they already cover these
conditions and deliver notifications. Avoid creating duplicate alert pipelines.

If missing, add a single host collector and alerts through the existing Better
Stack incident routing, or extend an already-installed CloudWatch agent/alarms.
The prepared implementation uses included Uptime heartbeats with local thresholds;
it adds no paid metrics. A separate custom dashboard application is unnecessary. CloudWatch agent metrics
are custom metrics; verify pricing/quotas before enabling them. This PR does not
install an agent, add paid resources, alter notification routing or send a test
incident.

Suggested initial guardrails to tune against observed normal usage:

| Signal | Initial warning | Initial critical |
| --- | --- | --- |
| Host RAM headroom (`MemAvailable / MemTotal`) | Below 15% for 5 minutes | Below 10% for 5 minutes; an OOM event merits immediate investigation |
| Free capacity on each filesystem containing PostgreSQL data, Docker data or backups | Used capacity at least 80% for 10 minutes | Used capacity at least 90% for 5 minutes, or less than 2 GiB available for 5 minutes |
| Free inodes on those filesystems | Below 10% for 10 minutes | Below 5% for 5 minutes |
| Collector missing data | Report missing samples after an agreed grace period | Do not treat missing samples as a healthy zero |

Use `MemAvailable`, not only `MemFree`: reclaimable filesystem cache is useful
memory. Record absolute available bytes alongside percentages. Host RAM alerting
covers shared pressure; a container can still hit its own memory limit while the
host has headroom, so inspect OOM events/container limits separately. Confirm the
actual mountpoints; `/`, PostgreSQL data, Docker and backup paths can refer to the
same filesystem and should not create duplicate pages. The minimal heartbeat implementation uses a missed-success grace window
and immediate recovery on a healthy sample, without separate recovery hysteresis.

## Read-only host verification

Run these on the actual instance, not a development machine:

```sh
free -h
df -hT
df -i
systemctl list-timers --all --no-pager
systemctl list-unit-files --no-pager | grep -Ei 'cloudwatch|collector|monitor|resource|disk|memory'
systemctl is-active amazon-cloudwatch-agent
```

Inspect the relevant cron/timer/check configuration and its last successful run
locally. Share only names, paths, thresholds and delivery status; do not dump
`api.env`, backup credentials, webhook URLs or AWS credentials into tickets.
If CloudWatch is used, inspect the instance's region, `CWAgent` memory/disk metric
dimensions, alarm thresholds, enabled actions, missing-data policy and confirmed
notification destination. An agent running without recent datapoints or an alarm
without a working notification action is not verified alert coverage.

Validate configuration using synthetic input/unit tests or the provider's safe
notification test once explicitly requested. Do not fill a production filesystem,
exhaust RAM, stop PostgreSQL or disable existing backup/uptime checks to test it.

## AWS references

- [Lightsail instance metrics](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-viewing-instance-health-metrics.html)
- [Sizing Lightsail instances: memory is not a default instance metric](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-right-size-instance.html)
- [CloudWatch agent for Lightsail memory/disk monitoring](https://repost.aws/knowledge-center/lightsail-monitor-with-cloudwatch)
- [CloudWatch agent memory and disk metrics](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/metrics-collected-by-CloudWatch-agent.html)
