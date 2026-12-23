#!/usr/bin/env bash
# Failure/cleanup contracts, no Docker or database needed.
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/tests/performance/k6" "$root/apps/api/cmd/perfhttp" "$root/bin"
cp "$(dirname "$0")/"{run.sh,load.sh,k6.version} "$root/tests/performance/"
touch "$root/tests/performance/k6/thresholds.mjs" "$root/tests/performance/k6/workload.js" "$root/apps/api/cmd/perfhttp/main.go"
cat > "$root/bin/go" <<'STUB'
#!/usr/bin/env bash
if [[ $1 == version ]]; then echo 'go test'; exit; fi
cp "$STUB_SERVER" "$3"
chmod +x "$3"
STUB
cat > "$root/bin/server" <<'STUB'
#!/usr/bin/env python3
import json, os, signal, sys, time
from pathlib import Path
args=sys.argv
manifest=Path(args[args.index('-manifest')+1])
if '-verify' in args:
 assert '-summary' in args
 assert Path(args[args.index('-summary')+1]).is_file()
 print('{"correctness":"passed"}')
 sys.exit(int(os.environ.get('VERIFY_EXIT',0)))
if '-cleanup' in args:
 Path(os.environ['CLEANUP_MARKER']).write_text('cleaned')
 sys.exit(int(os.environ.get('CLEANUP_EXIT',0)))
manifest.write_text('{}')
signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
while True: time.sleep(0.1)
STUB
cat > "$root/bin/k6" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
if [[ $1 == version ]]; then echo 'k6 v1.6.0 (stub)'; exit; fi
# The runner must strip inherited cloud output/proxy/debug variables.
[[ -z ${K6_OUT:-} && -z ${HTTP_PROXY:-} && -z ${K6_HTTP_DEBUG:-} ]]
[[ $PERF_LATENCY_MODE == enforce || $PERF_LATENCY_MODE == advisory ]]
while [[ $# -gt 0 ]]; do
 if [[ $1 == --summary-export ]]; then echo '{"metrics":{"checks":1},"root_group":{},"setup_data":[{"session":"private"}]}' > "$2"; fi
 shift
done
# Failure is selected by scenario because the environment is intentionally clean.
[[ $PERF_SCENARIO != mixed ]]
STUB
cat > "$root/bin/curl" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
cat > "$root/bin/git" <<'STUB'
#!/usr/bin/env bash
echo test-revision
STUB
chmod +x "$root/bin/"*
export PATH="$root/bin:$PATH" STUB_SERVER="$root/bin/server" CLEANUP_MARKER="$root/cleaned"
export K6_OUT=cloud K6_HTTP_DEBUG=full HTTP_PROXY=http://unsafe.invalid
runner="$root/tests/performance/run.sh"
# Exercise the preflight on a temporary port without touching a local API.
python3 - "$runner" <<'PY'
import os, socket, subprocess, sys
from pathlib import Path
runner = Path(sys.argv[1])
load = runner.with_name('load.sh')
with socket.socket() as listener:
    listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    listener.bind(('127.0.0.1', 0))
    listener.listen()
    address = listener.getsockname()
    load.write_text(load.read_text().replace('55440', str(address[1])))
    busy = subprocess.run(['bash', runner, 'load', 'smoke', 'busy'], capture_output=True)
    assert busy.returncode != 0 and b'Address already in use' in busy.stderr, busy.stderr
    assert not Path(os.environ['CLEANUP_MARKER']).exists()
    # Close server side first, as perfhttp can do between read and mixed.
    with socket.create_connection(address, timeout=2) as client:
        connection, _ = listener.accept()
        connection.close()
        assert client.recv(1) == b''
PY
bash "$runner" load smoke good >/dev/null
test -f "$root/.local/performance/good/PASSED"
test -f "$CLEANUP_MARKER"
test ! -e "$root/.local/performance/good/perfhttp"
if bash "$runner" load smoke good >/dev/null 2>&1; then echo 'overwrite accepted' >&2; exit 1; fi
rm "$CLEANUP_MARKER"
if bash "$runner" load mixed failure >/dev/null 2>&1; then echo 'k6 failure accepted' >&2; exit 1; fi
test -f "$CLEANUP_MARKER"
test ! -d "$root/.local/performance/failure"
find "$root/.local/performance" -path '*failure-failed-*/FAILED' | grep -q .
for summary in "$root/.local/performance/good/summary.json" "$root"/.local/performance/failure-failed-*/summary.json; do
  grep -q checks "$summary"
  if grep -q setup_data "$summary"; then echo 'session data retained' >&2; exit 1; fi
done
rm "$CLEANUP_MARKER"
if VERIFY_EXIT=1 bash "$runner" load read verify-failure >/dev/null 2>&1; then echo 'verification failure accepted' >&2; exit 1; fi
test -f "$CLEANUP_MARKER"
test ! -d "$root/.local/performance/verify-failure"
if bash "$runner" load stress invalid >/dev/null 2>&1; then echo 'unbounded profile accepted' >&2; exit 1; fi
if CLEANUP_EXIT=1 bash "$runner" load read cleanup-failure >/dev/null 2>&1; then echo 'cleanup failure accepted' >&2; exit 1; fi
test ! -d "$root/.local/performance/cleanup-failure"
if find "$root/.local/performance" -path '*cleanup-failure-failed-*/PASSED' | grep -q .; then echo 'failed cleanup retained PASSED marker' >&2; exit 1; fi
PERF_LATENCY_MODE=advisory bash "$runner" load read advisory >/dev/null
grep -q 'latency_mode=advisory' "$root/.local/performance/advisory/environment.txt"
if PERF_LATENCY_MODE=advisory bash "$runner" load mixed advisory-failure >/dev/null 2>&1; then echo 'advisory swallowed k6 failure' >&2; exit 1; fi
if PERF_LATENCY_MODE=advisory VERIFY_EXIT=1 bash "$runner" load read advisory-verify >/dev/null 2>&1; then echo 'advisory swallowed SQL failure' >&2; exit 1; fi
if PERF_LATENCY_MODE=invalid bash "$runner" load read invalid-mode >/dev/null 2>&1; then echo 'invalid policy accepted' >&2; exit 1; fi
echo 'load runner cleanup, environment isolation, and publication tests passed'
