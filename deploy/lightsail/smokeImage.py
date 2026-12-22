"""Exercise the exact final image with a fresh, disposable PostgreSQL cluster."""
import argparse
import concurrent.futures
import http.client
import json
import math
import secrets
import subprocess
import tempfile
import time
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

POSTGRES = "postgres:18.3-alpine@sha256:54451ecb8ab38c24c3ec123f2fd501303a3a1856a5c66e98cecf2460d5e1e9d7"
ORIGIN = "https://example.invalid"


def docker(*args, timeout=180):
    return subprocess.check_output(["docker", *args], text=True, timeout=timeout).strip()


def wait_for(check):
    for _ in range(90):
        try:
            if check():
                return
        except (subprocess.CalledProcessError, OSError):
            pass
        time.sleep(0.5)
    raise RuntimeError("Container readiness timed out")


def run(image, burst):
    name = "todocal-smoke-" + secrets.token_hex(6)
    proxy = secrets.token_hex(32)
    with ExitStack() as stack:
        def start(label, *args):
            cid = docker("run", "-d", "--name", name + label, *args)
            stack.callback(docker, "rm", "-fv", cid)
            return cid

        lock = Path(stack.enter_context(tempfile.TemporaryDirectory())) / "leader.lock"
        lock.touch(mode=0o444)
        docker("network", "create", name)
        stack.callback(docker, "network", "rm", name)
        password = secrets.token_hex(32)
        db = start("-db", "--network", name, "--network-alias", "db",
                   "-e", "POSTGRES_PASSWORD=" + password, POSTGRES)
        wait_for(lambda: "accepting connections" in docker("exec", db, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"))
        env = ["--network", name, "-e", "APP_ORIGIN=" + ORIGIN,
               "-e", f"DATABASE_URL=postgres://postgres:{password}@db:5432/postgres?sslmode=disable",
               "-e", "PROXY_SECRET=" + proxy, "-e", "OBSERVABILITY_ENABLED=true",
               "-e", "SCHEDULER_LOCK_PATH=/leader.lock", "-v", str(lock) + ":/leader.lock:ro"]
        started = time.monotonic()
        docker("run", "--rm", *env, "--entrypoint", "/usr/local/bin/todocal-api", image, "-migrate")
        print("Migration seconds", round(time.monotonic() - started, 3))
        schema = docker("exec", db, "psql", "-U", "postgres", "-Atc",
                        "SELECT version FROM schema_migrations WHERE NOT dirty AND NOT EXISTS "
                        "(SELECT FROM pg_index WHERE NOT indisvalid OR NOT indisready)")
        if not schema.isdigit() or int(schema) < 39:
            raise RuntimeError("Unverified migration or invalid index")

        if burst:
            # Disposable fixture only. Time the reviewed index DDL independently
            # from first-time bootstrap and network overhead of pulling images.
            sql = ["exec", db, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-Atc"]
            docker(*sql, "DROP INDEX auth_attempts_expiry")
            docker(*sql, "INSERT INTO auth_attempts SELECT 'email:'||md5(i::text)||md5(i::text),"
                         "1,now()-i*interval '10 milliseconds' FROM generate_series(1,100000) AS i")
            ddl = Path(__file__).resolve().parents[2] / "apps/api/internal/database/migrations/000039_auth_attempt_expiry.up.sql"
            before = time.monotonic()
            docker(*sql, ddl.read_text())
            print("Concurrent expiry index, 100k buckets, seconds", round(time.monotonic() - before, 3))
            started = time.monotonic()

        def request(port, path, body=None, cookie=None):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=12)
            headers = {"Origin": ORIGIN, "Content-Type": "application/json",
                       "X-TodoCal-Proxy-Secret": proxy, "X-TodoCal-Client-IP": "192.0.2.1"}
            if cookie:
                headers["Cookie"] = cookie
            try:
                conn.request("POST" if body else "GET", path, json.dumps(body) if body else None, headers)
                res = conn.getresponse()
                data = res.read()
                return res.status, res.getheader("Set-Cookie", "").split(";")[0], data
            finally:
                conn.close()

        slots = {}
        for slot in (["blue", "green"] if burst else ["blue"]):
            cid = start("-" + slot, *env, "--memory=512m", "-p", "127.0.0.1::10000",
                        "-e", "SKIP_STARTUP_MIGRATIONS=true", image)
            port = int(docker("port", cid, "10000/tcp").split(":")[-1])
            slots[cid] = port
            wait_for(lambda: request(port, "/readyz")[0] == 200)
        print("Slot startup seconds" if burst else "Migration to readiness seconds", round(time.monotonic() - started, 3))
        account = {"email": "smoke@example.org", "password": secrets.token_hex(16)}
        if request(port, "/api/v1/auth/register", dict(account, timezone="Asia/Ho_Chi_Minh"))[0] != 201:
            raise RuntimeError("Time zone registration failed")
        status, cookie, _ = request(port, "/api/v1/auth/login", account)
        if status != 200 or request(port, "/api/v1/calendar?from=2026-12-21&to=2026-12-28", cookie=cookie)[0] != 200:
            raise RuntimeError("Authenticated calendar failed")
        print("Final image ready, schema", schema, "and time zone verified")
        if not burst:
            return

        # Same-account read pressure across both live slots. Count actual
        # response bytes and all queries, including settlement and lock SQL.
        paths = ["/api/v1/calendar?from=2026-12-21&to=2026-12-28",
                 "/api/v1/tasks?view=unscheduled&status=incomplete&limit=20",
                 "/api/v1/groups", "/api/v1/focus"]

        def read(i):
            before = time.monotonic()
            status, _, data = request(list(slots.values())[(i // 4) % 2], paths[i % 4], cookie=cookie)
            if status != 200:
                raise RuntimeError("Read failed")
            return (time.monotonic() - before) * 1000, len(data)

        def percentile(values, fraction):
            return sorted(values)[math.ceil(len(values) * fraction) - 1]

        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as workers:
            results = list(workers.map(read, range(120)))
        times = [ms for ms, _ in results]
        print("Concurrent read p95/p99 ms", *[round(percentile(times, q), 2) for q in (.95, .99)])
        print("Calendar and backlog bytes per pair", sum(size for _, size in results[0::4] + results[1::4]) / 30)

        def register(i):
            status, _, data = request(list(slots.values())[i % 2], "/api/v1/auth/register",
                           dict(account, email=f"smoke-{i}@example.org"))
            if status == 503 and json.loads(data)["error"]["code"] != "auth_busy":
                raise RuntimeError("Unexpected unavailability")
            return status

        with concurrent.futures.ThreadPoolExecutor(max_workers=20) as workers:
            counts = Counter(workers.map(register, range(40)))
        print("Burst responses", dict(counts))
        if counts.keys() - {201, 503} or not counts[201]:
            raise RuntimeError("Unexpected burst response")
        for cid, port in slots.items():
            rows = [json.loads(line) for line in docker("logs", cid).splitlines() if line.startswith("{")]
            reads = [r for r in rows if r.get("route") in ("GET /api/v1/calendar", "GET /api/v1/tasks")]
            print("Calendar/backlog queries per read", sum(r["db_query_count"] for r in reads) / len(reads))
            for metric in ("db_acquire_ms", "db_query_ms"):
                print(metric, "p95", percentile([r[metric] for r in reads], .95))
            for stage in ("account.lock_acquire", "account.lock_hold"):
                print(stage, "p95 ms", percentile([r["operations"][stage]["duration_ms"] for r in reads], .95))
            auth = [row for row in rows if row.get("route") == "POST /api/v1/auth/register"]
            print("Register p95 ms", percentile([r["duration_ms"] for r in auth], .95), "queue p95 ms",
                  percentile([r["operations"]["auth.password_wait"]["duration_ms"] for r in auth], .95))
            print(docker("exec", cid, "sh", "-c", "grep -E 'VmHWM|VmRSS' /proc/1/status; cat /sys/fs/cgroup/cpu.stat"))
            if request(port, "/readyz")[0] != 200:
                raise RuntimeError("Slot unavailable after overlap")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("image")
    parser.add_argument("--burst", action="store_true")
    args = parser.parse_args()
    run(args.image, args.burst)
