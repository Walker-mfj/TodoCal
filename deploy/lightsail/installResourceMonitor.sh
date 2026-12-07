#!/usr/bin/env bash
# Run on the audited host, after configuring its mounts and dedicated heartbeat credentials.
set -euo pipefail
cd "$(dirname "$0")"
[[ $EUID -eq 0 ]] || { echo 'Run with sudo on the target host.' >&2; exit 1; }
python3 - <<'PY'
import json
from pathlib import Path
import stat
import resourceMonitor
for path, secret in [(Path('/etc/todocal-resource-monitor.json'), False),
                     (Path('/etc/todocal-resource-monitor.heartbeats.json'), True)]:
    metadata = path.lstat()
    allowed = 0o600 if secret else 0o644
    if not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != 0 or metadata.st_mode & 0o777 & ~allowed:
        raise SystemExit('Configuration must be root-owned regular files; config mode 0644, credentials mode 0600')
resourceMonitor.validate_config(json.loads(Path('/etc/todocal-resource-monitor.json').read_text()))
resourceMonitor.validate_heartbeats(json.loads(Path('/etc/todocal-resource-monitor.heartbeats.json').read_text()))
PY
python3 resourceMonitor.py --check
systemd-analyze verify todocal-resource-monitor.service todocal-resource-monitor.timer
install -d -m 0755 /opt/todocal-monitor
install -m 0644 resourceMonitor.py /opt/todocal-monitor/resourceMonitor.py
install -m 0644 todocal-resource-monitor.service todocal-resource-monitor.timer /etc/systemd/system/
systemctl daemon-reload
systemctl start todocal-resource-monitor.service
systemctl enable --now todocal-resource-monitor.timer
echo 'Collector installed; verify all four heartbeat timestamps and email routing before unpausing alerts.'
