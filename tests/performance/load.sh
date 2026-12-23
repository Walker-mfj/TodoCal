#!/usr/bin/env bash
# Invoked only by run.sh while it holds the cross-worktree database lock.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ -n ${PERF_RUNNER_PID:-} && $(cat "/tmp/todocal-performance-${UID}.lock/pid" 2>/dev/null) == "$PERF_RUNNER_PID" ]] || {
  echo 'Use tests/performance/run.sh load, which acquires the database lock.' >&2; exit 2;
}
[[ $# -le 2 ]] || { echo 'Expected [smoke|read|mixed] [label]' >&2; exit 2; }
profile=${1:-smoke}; label=${2:-k6-$profile}
case "$profile" in smoke) vus=2; duration=10s ;; read|mixed) vus=10; duration=30s ;; *) echo 'Profile must be smoke, read or mixed' >&2; exit 2 ;; esac
[[ $label =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'Invalid result label' >&2; exit 2; }
latency_mode=${PERF_LATENCY_MODE:-enforce}
case "$latency_mode" in enforce|advisory) ;; *) echo 'Invalid PERF_LATENCY_MODE' >&2; exit 2 ;; esac
result=".local/performance/$label"
[[ ! -e $result ]] || { echo 'Result label already exists' >&2; exit 2; }
version=$(cat tests/performance/k6.version)
k6_bin=$(command -v k6)
[[ $("$k6_bin" version) == "k6 v$version "* ]] || { echo "Install pinned k6 $version (see README)." >&2; exit 2; }
# Preflight before fixture creation; a busy port must not target another process.
python3 - <<'PY'
import socket
with socket.socket() as s:
    # Match Go's TCP listener when read leaves connections in TIME_WAIT.
    # listen() still rejects another active listener on the same address.
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(('127.0.0.1', 55440))
    s.listen()
PY
pending=$(mktemp -d .local/performance/.load.XXXXXX)
server=''; sampler=''; raw_summary=''
cleanup() {
  status=$?
  trap - EXIT
  if [[ -n $raw_summary ]]; then rm -f "$raw_summary"; fi
  if [[ -n $sampler ]]; then kill "$sampler" 2>/dev/null || true; wait "$sampler" 2>/dev/null || true; fi
  if [[ -n $server ]]; then kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; fi
  if [[ -f $pending/manifest.json ]]; then
    if ! "$pending/perfhttp" -cleanup -manifest "$pending/manifest.json" >> "$pending/server.log" 2>&1; then
      echo 'Fixture cleanup failed. Inspect the isolated DB before another run.' >&2; status=1
    fi
  fi
  rm -f "$pending/perfhttp"
  if [[ $status == 0 ]]; then mv "$pending" "$result"; else
    echo 'Load run failed; artifacts have FAILED status and are not comparison results.' >&2
    rm -f "$pending/PASSED"
    echo FAILED > "$pending/FAILED"
    mv "$pending" "${result}-failed-$(date +%s)-$$"
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
(cd apps/api && go build -o "../../$pending/perfhttp" ./cmd/perfhttp)
{
  git rev-parse HEAD
  git status --short
  go version
  go version -m "$pending/perfhttp"
  "$k6_bin" version
  uname -a
  echo "profile=$profile vus=$vus duration=$duration target=http://127.0.0.1:55440 latency_mode=$latency_mode"
  echo 'direct API; same-host load generator; scheduler/exporters off; fixed guarded pool max=4'
  echo 'cache_state=unmeasured; no flush; login/setup excluded from workload-tagged latency'
  echo 'ps samples are cumulative CPU and RSS for API only; DB/host disk and pool/lock telemetry are not measured'
  echo 'No production capacity claim. Only compare equivalent fixture/runtime metadata and workloads.'
} > "$pending/environment.txt"
mkdir -p "$pending/harness"
cp tests/performance/k6/workload.js tests/performance/k6/thresholds.mjs "$pending/harness/"
cp apps/api/cmd/perfhttp/*.go "$pending/harness/"
python3 - "$pending/harness" > "$pending/harness.sha256" <<'PYHASH'
import hashlib, pathlib, sys
for path in sorted(pathlib.Path(sys.argv[1]).iterdir()):
    print(hashlib.sha256(path.read_bytes()).hexdigest(), path.name)
PYHASH
"$pending/perfhttp" -accounts 20 -tasks 100 -manifest "$pending/manifest.json" > "$pending/server.log" 2>&1 &
server=$!
ready=0
for ((i=0; i<120; i++)); do
  kill -0 "$server" 2>/dev/null || { echo 'Isolated API exited during startup' >&2; exit 1; }
  if [[ -f $pending/manifest.json ]] && curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:55440/healthz >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[[ $ready == 1 ]] || { echo 'Isolated API readiness timeout' >&2; exit 1; }
(
  while kill -0 "$server" 2>/dev/null; do
    date -u +%FT%TZ
    ps -p "$server" -o pid=,time=,rss=,%cpu= || true
    sleep 1
  done
) > "$pending/api-resources.txt" &
sampler=$!
printf '{}\n' > "$pending/k6-config.json"
# k6 exports setup_data (including disposable sessions). Keep the raw file
# outside the artifact tree even when the run fails or is interrupted.
raw_summary=$(mktemp "${TMPDIR:-/tmp}/todocal-k6.XXXXXX")
run_status=0
# An empty environment prevents inherited K6_OUT/cloud credentials/debug options,
# HTTP proxies or arbitrary remote targets from altering this local experiment.
env -i PATH="$PATH" HOME="$HOME" PERF_MANIFEST="$(pwd)/$pending/manifest.json" \
  PERF_SCENARIO="$profile" PERF_VUS="$vus" PERF_DURATION="$duration" PERF_LATENCY_MODE="$latency_mode" \
  "$k6_bin" run --config "$pending/k6-config.json" --summary-export "$raw_summary" \
  tests/performance/k6/workload.js 2>&1 | tee "$pending/k6.txt" || run_status=$?
if [[ -s $raw_summary ]]; then
  python3 - "$raw_summary" "$pending/summary.json" <<'PY'
import json, sys
with open(sys.argv[1]) as source:
    summary = json.load(source)
with open(sys.argv[2], 'w') as target:
    json.dump({key: summary[key] for key in ('metrics', 'root_group')}, target)
PY
fi
if [[ $run_status != 0 ]]; then exit "$run_status"; fi
kill "$server"
wait "$server"
server=''
"$pending/perfhttp" -verify -manifest "$pending/manifest.json" -summary "$pending/summary.json" > "$pending/verification.json"
test -s "$pending/summary.json"
echo PASSED > "$pending/PASSED"
