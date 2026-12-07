"""One bounded host-resource sample; no database/container access or persistent queue."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request

CONFIG = Path("/etc/todocal-resource-monitor.json")
ROLES = {"postgres", "docker", "backups"}
CHECKS = ("memory", "disk", "inodes", "collection")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def validate_config(config):
    if set(config) != {"version", "host", "storage_mounts"} or type(config["version"]) is not int or config["version"] != 1:
        raise ValueError("invalid configuration schema")
    if not isinstance(config["host"], str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", config["host"]):
        raise ValueError("host must be a stable non-sensitive identifier")
    mounts = config["storage_mounts"]
    if not isinstance(mounts, dict) or set(mounts) != ROLES:
        raise ValueError("map postgres, docker and backups to their actual mountpoints")
    if any(not isinstance(p, str) or not p.startswith("/") for p in mounts.values()):
        raise ValueError("mountpoints must be absolute paths")
    return config


def validate_heartbeats(urls):
    if not isinstance(urls, dict) or set(urls) != set(CHECKS):
        raise ValueError("four dedicated resource heartbeat URLs are required")
    for value in urls.values():
        if not isinstance(value, str):
            raise ValueError("invalid heartbeat URL")
        url = urlsplit(value)
        if (url.scheme != "https" or url.username or url.password
                or url.hostname not in ("uptime.betterstack.com", "incidents.betterstack.com")
                or url.port not in (None, 443) or url.query or url.fragment
                or not re.fullmatch(r"/api/v1/heartbeat/[a-zA-Z0-9_-]+", url.path)):
            raise ValueError("invalid heartbeat URL")
    # Different spellings of the same origin must not let collection mask memory.
    if len({urlsplit(value).path for value in urls.values()}) != len(CHECKS):
        raise ValueError("each check needs its own heartbeat")
    return urls


def memory(text):
    fields = {}
    for line in text.splitlines():
        key, _, value = line.partition(":")
        if key in ("MemTotal", "MemAvailable"):
            parts = value.split()
            if len(parts) != 2 or parts[1] != "kB" or key in fields:
                raise ValueError("invalid memory data")
            fields[key] = int(parts[0]) * 1024
    if set(fields) != {"MemTotal", "MemAvailable"}:
        raise ValueError("MemAvailable and MemTotal are required")
    total, available = fields["MemTotal"], fields["MemAvailable"]
    if not 0 <= available <= total or total <= 0:
        raise ValueError("invalid memory bounds")
    return {"memory_total_bytes": total, "memory_available_bytes": available,
            "memory_available_ratio": available / total}


def filesystem(path, roles):
    # A detached mount must fail, rather than silently measure its parent FS.
    if str(Path(path).resolve(strict=True)) != path or not os.path.ismount(path):
        raise ValueError("configured filesystem is not a canonical mounted path")
    stat = os.statvfs(path)
    total = stat.f_blocks * stat.f_frsize
    available = stat.f_bavail * stat.f_frsize
    if total <= 0 or not 0 <= available <= total:
        raise ValueError("invalid filesystem capacity")
    if stat.f_files <= 0 or not 0 <= stat.f_favail <= stat.f_files:
        raise ValueError("inode data unavailable or invalid")
    return {"mountpoint": path, "roles": sorted(roles), "total_bytes": total,
            "available_bytes": available, "available_ratio": available / total,
            "inodes_total": stat.f_files, "inodes_available": stat.f_favail,
            "inodes_available_ratio": stat.f_favail / stat.f_files}


def collect(config):
    validate_config(config)
    data = memory(Path("/proc/meminfo").read_text())
    mounts = config["storage_mounts"]
    filesystems = [filesystem(p, [r for r in sorted(ROLES) if mounts[r] == p])
                   for p in sorted(set(mounts.values()))]
    return {"message": "todocal_host_resources", "schema_version": 1,
            "host": config["host"], "sample_complete": True,
            "sampled_at": datetime.now(timezone.utc).isoformat(), **data,
            "filesystems": filesystems, "filesystem_count": len(filesystems),
            "min_disk_available_ratio": min(f["available_ratio"] for f in filesystems),
            "min_disk_available_bytes": min(f["available_bytes"] for f in filesystems),
            "min_inode_available_ratio": min(f["inodes_available_ratio"] for f in filesystems)}


def health(sample):
    return {
        "memory": sample["memory_available_ratio"] >= 0.10,
        "disk": (sample["min_disk_available_ratio"] >= 0.10
                 and sample["min_disk_available_bytes"] >= 2 * 1024 ** 3),
        "inodes": sample["min_inode_available_ratio"] >= 0.05,
    }


def ping(url):
    request = Request(url, headers={"User-Agent": "TodoCal-Host-Resources/1.0"}, method="GET")
    # No retry/spool, redirects or proxy: stale samples cannot hide host loss.
    with build_opener(ProxyHandler({}), NoRedirect()).open(request, timeout=8) as response:
        if not 200 <= response.status < 300:
            raise ValueError("heartbeat did not acknowledge the sample")


def send(sample, urls):
    validate_heartbeats(urls)
    if sample.get("sample_complete") is not True:
        raise ValueError("incomplete sample")
    checks = health(sample)
    delivered = True
    for name, healthy in checks.items():
        if healthy:
            try:
                ping(urls[name])
            except (OSError, ValueError, HTTPError, URLError):
                # Still attempt the other checks. No URL/body in logs.
                delivered = False
        print(name + (": healthy" if healthy else ": below threshold; heartbeat withheld"))
    if not delivered:
        raise ValueError("resource heartbeat delivery failed")
    # Only complete, successfully dispatched samples keep collection alive.
    # Low resources still constitute valid measurements.
    ping(urls["collection"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=CONFIG)
    parser.add_argument("--check", action="store_true", help="read measurements locally; do not read credentials or send")
    args = parser.parse_args()
    try:
        config = json.loads(args.config.read_text())
        sample = collect(config)
        if args.check:
            print(json.dumps(sample, indent=2, allow_nan=False))
            return 0
        credential_dir = Path(os.environ["CREDENTIALS_DIRECTORY"])
        urls = json.loads((credential_dir / "heartbeats").read_text())
        send(sample, urls)
        print("Complete resource check delivered")
        return 0
    except (OSError, ValueError, KeyError, TypeError, HTTPError, URLError):
        # No response bodies, credentials, URLs or config contents in journald.
        print("Resource sample failed; inspect config, mount coverage and heartbeat delivery", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
