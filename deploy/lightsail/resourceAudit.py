"""Read-only host inventory; never print environment files, cron bodies or tokens."""
import json
from pathlib import Path
import re
import shutil
import subprocess

PATTERN = re.compile(r"cloudwatch|collector|vector|telegraf|prometheus|node.exporter|resource|memory|disk|monitor", re.I)


def command(args):
    try:
        result = subprocess.run(args, capture_output=True, text=True, timeout=15, check=False)
        return result.stdout if result.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        return None


def main():
    result = {"audit": "read-only", "aws_alarms": "not inspected; check account and every relevant region separately"}
    mem = Path("/proc/meminfo")
    result["memory_kib"] = {line.split(":")[0]: int(line.split()[1]) for line in mem.read_text().splitlines()
                            if line.startswith(("MemTotal:", "MemAvailable:"))}
    result["filesystems"] = command(["findmnt", "--json", "--real", "--output", "TARGET,SOURCE,FSTYPE,SIZE,AVAIL,USE%,FSROOT"])
    result["inodes"] = command(["df", "-Pi"])
    result["docker_root"] = command(["docker", "info", "--format", "{{.DockerRootDir}}"])
    result["container_mounts"] = []
    ids = command(["docker", "ps", "-aq"])
    if ids:
        for container in ids.splitlines():
            if not re.fullmatch(r"[0-9a-f]{12,64}", container):
                continue
            row = command(["docker", "inspect", "--format", '{{json .Name}} {{json .Mounts}}', container])
            if row:
                result["container_mounts"].append(row.strip())
    # Names/status only. Unit/cron command lines can contain credentials.
    for label, args in {
        "monitor_units": ["systemctl", "list-unit-files", "--no-legend", "--no-pager"],
        "active_monitor_units": ["systemctl", "list-units", "--all", "--plain", "--no-legend", "--no-pager"],
        "timers": ["systemctl", "list-timers", "--all", "--no-legend", "--no-pager"],
    }.items():
        output = command(args)
        result[label] = [line for line in output.splitlines() if PATTERN.search(line)] if output is not None else None
    result["cron_files_with_monitoring_references"] = []
    result["unreadable_cron_files"] = []
    paths = [Path("/etc/crontab")]
    for directory in ("/etc/cron.d", "/etc/cron.daily", "/etc/cron.hourly", "/var/spool/cron/crontabs"):
        try:
            paths.extend(Path(directory).iterdir())
        except (FileNotFoundError, PermissionError):
            result["unreadable_cron_files"].append(directory)
    for path in paths:
        try:
            if path.is_file() and PATTERN.search(path.read_text()):
                result["cron_files_with_monitoring_references"].append(str(path))
        except (OSError, UnicodeError):
            result["unreadable_cron_files"].append(str(path))
    result["aws_cli_installed"] = bool(shutil.which("aws"))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
