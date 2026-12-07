import contextlib
import io
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import resourceMonitor as monitor

CONFIG = {"version": 1, "host": "todocal-lightsail-production",
          "storage_mounts": {"postgres": "/", "docker": "/", "backups": "/data"}}
URLS = {name: "https://uptime.betterstack.com/api/v1/heartbeat/" + name for name in monitor.CHECKS}
HEALTHY = {"sample_complete": True, "memory_available_ratio": 0.2,
           "min_disk_available_ratio": 0.2, "min_disk_available_bytes": 3 * 1024 ** 3,
           "min_inode_available_ratio": 0.2}
MEMORY = "MemTotal: 1000 kB\nMemFree: 1 kB\nMemAvailable: 200 kB\n"


def stat(available=30, inodes=80):
    return SimpleNamespace(f_blocks=100, f_frsize=4096, f_bavail=available,
                           f_files=100, f_favail=inodes, f_ffree=99)


class ResourceMonitorTests(unittest.TestCase):
    def test_memavailable_not_memfree(self):
        value = monitor.memory(MEMORY)
        self.assertEqual(value["memory_available_bytes"], 200 * 1024)
        self.assertEqual(value["memory_available_ratio"], 0.2)
        for invalid in ["MemTotal: 1000 kB", MEMORY.replace("200", "1001"),
                        MEMORY.replace("200", "-1"), MEMORY.replace("1000", "0"),
                        MEMORY.replace("kB", "B"), MEMORY + "MemAvailable: 2 kB\n"]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                monitor.memory(invalid)

    def test_all_roles_and_dedicated_allowlisted_urls_required(self):
        monitor.validate_config(CONFIG)
        monitor.validate_heartbeats(URLS)
        for url in ["http://uptime.betterstack.com/api/v1/heartbeat/memory",
                    "https://example.com/api/v1/heartbeat/memory",
                    "https://uptime.betterstack.com.evil.test/api/v1/heartbeat/memory",
                    "https://user:secret@uptime.betterstack.com/api/v1/heartbeat/memory",
                    URLS["memory"] + "?token=secret", URLS["memory"] + "/fail",
                    URLS["memory"].replace(".com/", ".com:444/"), URLS["disk"],
                    URLS["disk"].replace("uptime.", "incidents.")]:
            with self.subTest(url=url), self.assertRaises(ValueError):
                monitor.validate_heartbeats(URLS | {"memory": url})
        with self.assertRaises(ValueError):
            monitor.validate_heartbeats({"memory": URLS["memory"]})
        for roles in [{"postgres": "/"}, {"postgres": "/", "docker": "/", "backups": "relative"}]:
            with self.assertRaises(ValueError):
                monitor.validate_config(CONFIG | {"storage_mounts": roles})

    def test_minimum_filesystem_not_host_average_and_deduplicate_mounts(self):
        with patch.object(Path, "read_text", return_value=MEMORY), \
                patch.object(Path, "resolve", autospec=True, side_effect=lambda p, **kw: p), \
                patch.object(monitor.os.path, "ismount", return_value=True), \
                patch.object(monitor.os, "statvfs", side_effect=[stat(), stat(3, 2)]) as stats:
            value = monitor.collect(CONFIG)
        self.assertEqual(stats.call_count, 2)
        self.assertEqual(value["filesystem_count"], 2)
        self.assertEqual(value["filesystems"][0]["roles"], ["docker", "postgres"])
        self.assertEqual(value["min_disk_available_ratio"], 0.03)
        self.assertEqual(value["min_disk_available_bytes"], 3 * 4096)
        self.assertEqual(value["min_inode_available_ratio"], 0.02)
        self.assertTrue(value["sample_complete"])
        self.assertNotIn("dt", value)  # Ingestion time; there is no buffered/replayed backlog.

    def test_missing_mount_or_inode_data_never_emits_partial_healthy_sample(self):
        with patch.object(Path, "resolve", autospec=True, side_effect=lambda p, **kw: p), \
                patch.object(monitor.os.path, "ismount", return_value=False):
            with self.assertRaises(ValueError):
                monitor.filesystem("/data", ["backups"])
        for invalid in [stat(inodes=-1), stat(inodes=101), stat(available=-1), stat(available=101),
                        SimpleNamespace(f_blocks=100, f_frsize=4096,
                                                                 f_bavail=30, f_files=0, f_favail=0)]:
            with patch.object(Path, "resolve", autospec=True, side_effect=lambda p, **kw: p), \
                    patch.object(monitor.os.path, "ismount", return_value=True), \
                    patch.object(monitor.os, "statvfs", return_value=invalid):
                with self.assertRaises(ValueError):
                    monitor.filesystem("/data", ["backups"])

    def test_thresholds_and_withheld_pings_do_not_mask_low_resources(self):
        for field, value, omitted in [
                ("memory_available_ratio", 0.099, "memory"),
                ("min_disk_available_ratio", 0.099, "disk"),
                ("min_disk_available_bytes", 2 * 1024 ** 3 - 1, "disk"),
                ("min_inode_available_ratio", 0.049, "inodes")]:
            with self.subTest(field=field), patch.object(monitor, "ping") as ping, \
                    contextlib.redirect_stdout(io.StringIO()):
                monitor.send(HEALTHY | {field: value}, URLS)
                self.assertEqual([c.args[0] for c in ping.call_args_list],
                                 [URLS[k] for k in monitor.CHECKS if k != omitted])
        boundary = HEALTHY | {"memory_available_ratio": .1, "min_disk_available_ratio": .1,
                              "min_disk_available_bytes": 2 * 1024 ** 3, "min_inode_available_ratio": .05}
        self.assertTrue(all(monitor.health(boundary).values()))
        with patch.object(monitor, "ping") as ping, self.assertRaises(ValueError):
            monitor.send(HEALTHY | {"sample_complete": False}, URLS)
        ping.assert_not_called()

    def test_delivery_failure_continues_other_checks_but_withholds_collection(self):
        with patch.object(monitor, "ping", side_effect=[OSError("network"), None, None]) as ping, \
                contextlib.redirect_stdout(io.StringIO()), self.assertRaises(ValueError):
            monitor.send(HEALTHY, URLS)
        self.assertEqual([c.args[0] for c in ping.call_args_list],
                         [URLS[k] for k in ("memory", "disk", "inodes")])

    def test_ping_is_bounded_and_never_follows_redirect_or_proxy(self):
        with patch.object(monitor, "build_opener") as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.status = 200
            monitor.ping(URLS["memory"])
            args = opener.call_args.args
            self.assertIsInstance(args[0], monitor.ProxyHandler)
            self.assertEqual(args[0].proxies, {})
            self.assertIsNone(args[1].redirect_request())
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(request.get_method(), "GET")
            self.assertEqual(opener.return_value.open.call_args.kwargs["timeout"], 8)
            for rejected in [302, 403, 429, 500]:
                response.status = rejected
                with self.assertRaises(ValueError):
                    monitor.ping(URLS["memory"])

    def test_check_sends_nothing_and_failure_logs_no_secret(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "config.json"
            config.write_text(json.dumps(CONFIG))
            with patch.object(monitor, "collect", return_value={"sample_complete": True}), \
                    patch.object(monitor, "send") as send, \
                    patch("sys.argv", ["resourceMonitor", "--config", str(config), "--check"]), \
                    contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(monitor.main(), 0)
                send.assert_not_called()
            (Path(directory) / "heartbeats").write_text(json.dumps(URLS))
            with patch.object(monitor, "collect", return_value={}), \
                    patch.object(monitor, "send", side_effect=HTTPError("https://secret.invalid", 403, "TOP_SECRET", {}, None)), \
                    patch.dict(monitor.os.environ, {"CREDENTIALS_DIRECTORY": directory}), \
                    patch("sys.argv", ["resourceMonitor", "--config", str(config)]), \
                    contextlib.redirect_stderr(io.StringIO()) as output:
                self.assertEqual(monitor.main(), 1)
                self.assertNotIn("TOP_SECRET", output.getvalue())
                self.assertNotIn("secret.invalid", output.getvalue())
            with patch.object(monitor, "collect", side_effect=ValueError("missing mount")), \
                    patch.object(monitor, "send") as send, \
                    patch("sys.argv", ["resourceMonitor", "--config", str(config)]), \
                    contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(monitor.main(), 1)
                send.assert_not_called()


if __name__ == "__main__":
    unittest.main()
