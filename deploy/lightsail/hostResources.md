# Minimal host resource checks without paid metrics

Status: implementation tested locally; **not installed on production and no
resource alerts activated**. Four Uptime heartbeats replace the originally
prepared log ingestion and extracted metrics. Do not enable paid features or
change the subscription. Check included heartbeat capacity before provisioning;
the connected account had two backup heartbeats on 2026-12-07. Preserve those
and the existing website/API monitors.

## Actual host audit, 2026-12-07

- About 65% RAM available, root filesystem about 52 GiB available and 98% inodes
  free. This is one sample, not historical coverage.
- Docker and its PostgreSQL volume share the root filesystem. The local backup
  storage mount still needs confirmation. Do not publish raw private inventory.
- No resource collector or monitoring cron reference was found in the inspected
  inventory. OS lvm/md/udisks services do not establish capacity/RAM notifications.
  Name-based inventory cannot rule out differently named custom monitoring.
- Read-only snap images at 100% usage must not trigger writable-storage alerts.
- Sydney is region `ap-southeast-2`; `ap-southeast-2a` is an availability zone.
  Instance-role GetAlarms/DescribeAlarms requests returned AccessDenied. AWS alarm
  coverage remains unverified, not absent.

Use an existing authorized AWS console/CloudShell session to inspect alarms;
there is no need to add credentials or broaden the instance role:

```sh
aws lightsail get-alarms --region ap-southeast-2
aws cloudwatch describe-alarms --region ap-southeast-2 --alarm-types MetricAlarm CompositeAlarm
```

Inspect other relevant regions, metric-math/composite alarms, missing-data policy,
actions and working notification destinations as applicable. Reuse working
coverage rather than duplicating it. `resourceAudit.py` is a read-only host audit;
its absence of matching names does not prove the absence of all custom checks.

## Collection and alert behavior

The Python standard-library collector reads `/proc/meminfo` and `statvfs` once
per minute. It uses MemAvailable, not MemFree, and f_bavail/f_favail for storage
available to unprivileged processes. Explicit Postgres/Docker/backup roles map
to canonical mounted paths; shared filesystems are measured once. A missing
mount, invalid memory/capacity reading or unavailable inode count fails the whole
sample. Snap images and virtual filesystems are never discovered implicitly.

| Dedicated heartbeat | Success condition |
| --- | --- |
| TodoCal Host RAM | Available RAM at least 10% |
| TodoCal Host Disk | Every selected filesystem has at least 10% AND 2 GiB available |
| TodoCal Host Inodes | Every selected filesystem has at least 5% inodes available |
| TodoCal Host Collection | Complete valid sample and all attempted resource pings acknowledged |

All conditions use the same sample. A low resource withholds only its own ping;
collection can remain healthy because the readings are valid. Delivery failure
still attempts other healthy checks but withholds collection. Collection failure,
invalid config, host/network loss or stopped service stop all pings. Never ping
these URLs from another host, independent liveness job or manual success test:
that would mask a fault. All four tokens must be different.

Configure each with **period 60 seconds, grace 240 seconds**, email on,
calls/SMS/push/critical push off, initially paused. The provider alerts about five
minutes after the last healthy receipt, roughly four to five minutes after the
first low sample plus scheduling/provider delay. This is not a promise of five
continuous minutes below threshold. One healthy receipt resets the deadline and
recovers the heartbeat; there is no separate recovery hysteresis. These thresholds
are initial guardrails, not values calibrated against production history.

This mode supplies alerts, not historical resource charts. `--check` prints a
local numeric sample; journald records named healthy/low conditions. A missed
heartbeat alone cannot distinguish low resources from collection/network failure;
use the collection check and host journal. A shared failure can raise multiple
incidents. A Better Stack outage is outside the independent detection boundary.

The service has no DB access, Docker socket, application-data access or privileged
agent. Its dynamic unprivileged identity has 64 MiB memory and 10% CPU limits,
and a 50-second execution deadline. At most four HTTPS GETs use eight-second
socket timeouts, no redirects, environment proxy, retries or spool. The service
deadline also bounds slow DNS/stream behavior. Only heartbeat URLs are credentials;
management API tokens never go onto the host. URLs/response bodies are not logged.

## Installation after coverage and mount verification

Create/reuse the four dedicated heartbeats within the included allowance. Do not
buy additional capacity. Keep them paused until genuine healthy samples arrive.
Copy `resource-monitor.example.json` to `/etc/todocal-resource-monitor.json`,
root-owned mode 0644. Identify each role's actual mount using
`findmnt -T /actual/data/path`; the example root mappings, particularly backups,
are placeholders. A separate mount below `/home` needs unit review because of
`ProtectHome=yes`.

Create `/etc/todocal-resource-monitor.heartbeats.json`, root-owned mode 0600, using
a secure editor. Copy each URL from the matching Better Stack heartbeat locally;
do not put actual URLs in Git, shell arguments, screenshots or chat:

```json
{
  "memory": "https://uptime.betterstack.com/api/v1/heartbeat/REPLACE_MEMORY",
  "disk": "https://uptime.betterstack.com/api/v1/heartbeat/REPLACE_DISK",
  "inodes": "https://uptime.betterstack.com/api/v1/heartbeat/REPLACE_INODES",
  "collection": "https://uptime.betterstack.com/api/v1/heartbeat/REPLACE_COLLECTION"
}
```

Ubuntu 22.04+ with systemd credential support is required. From a reviewed checkout:

```sh
# Local readings only, no credentials or outbound request.
sudo python3 deploy/lightsail/resourceMonitor.py --check
sudo bash deploy/lightsail/installResourceMonitor.sh
sudo systemctl status todocal-resource-monitor.timer --no-pager
sudo journalctl -u todocal-resource-monitor.service -n 15 --no-pager
```

The installer validates config/mounts, installs this service/timer only, runs one
collection and enables the timer after successful delivery. Low conditions
withhold their own heartbeat; installer success does not prove all four healthy.
Compare real host readings and all four last-received timestamps before unpausing,
and verify email routing. If an initial condition is low, investigate and
explicitly activate its alert instead of faking a success. Existing Compose/API
slots and backup units remain unchanged. Do not claim notification delivery
verified without an end-to-end check.

Unit tests cover thresholds, absolute disk capacity, missing mounts, invalid
inodes, malformed/duplicate URLs, delivery failure and credential-safe logging.
Do not exhaust production resources to test. A real notification test should be
explicitly requested and clearly identified.

For removal, pause only these four resource heartbeats, then:

```sh
sudo systemctl disable --now todocal-resource-monitor.timer
sudo systemctl stop todocal-resource-monitor.service
```

Keep API/backup monitors. For recovery instead of removal, leave resource alerts
active and restore collection without manual success pings.

## References

- [Host/AWS coverage audit](resourceAlerts.md)
- [Heartbeat semantics](https://betterstack.com/docs/uptime/cron-and-heartbeat-monitor/)
- [Included Uptime allowance](https://betterstack.com/uptime/)
