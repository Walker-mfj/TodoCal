#!/usr/bin/env bash
# Exercise publication/failure behavior without a database or Docker daemon.
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/tests/performance" "$root/apps/api" "$root/bin"
cp "$(dirname "$0")/run.sh" "$root/tests/performance/run.sh"
cat > "$root/bin/go" <<'STUB'
#!/usr/bin/env bash
if [[ $1 == version ]]; then echo 'go test tool'; exit 0; fi
if [[ " $* " == *TestPerformanceRegression* ]]; then
  if [[ -n ${REGRESSION_CALL:-} ]]; then
    printf '%s\n%s\n%s\n' "$*" "${PERF_REGRESSION_SOURCE:-}" "${PERF_REGRESSION_RECORD:-}" > "$REGRESSION_CALL"
  fi
  if [[ ${REGRESSION_EXIT:-0} != 0 ]]; then exit "$REGRESSION_EXIT"; fi
  if [[ -n ${PERF_REGRESSION_RECORD:-} ]]; then printf '{}\n' > "$PERF_REGRESSION_RECORD"; fi
  exit 0
fi
if [[ " $* " == *' -bench '* ]]; then
  if [[ ${BENCH_EMPTY:-0} == 1 ]]; then exit 0; fi
  if [[ " $* " == *TransactionalPerformance* ]]; then
    echo 'performance environment: family=TransactionalPerformance fixture=transaction-v1 pool_max_conns=4'
  else
    if [[ ${BENCH_MISSING_FAMILY:-} != DayReportRange && " $* " == *' -v '* ]]; then echo 'performance environment: family=DayReportRange fixture=frozen-63 pool_max_conns=17'; fi
    if [[ ${BENCH_MISSING_FAMILY:-} != CalendarPerformance && " $* " == *' -v '* ]]; then echo 'performance environment: family=CalendarPerformance fixture=calendar-service-v1 pool_max_conns=4'; fi
  fi
  printf 'BenchmarkTransactionalPerformance/test-1\t3\t100 ns/op\n'
  exit "${BENCH_EXIT:-0}"
fi
STUB
cat > "$root/bin/docker" <<'STUB'
#!/usr/bin/env bash
if [[ -n ${LOCK_TEST_READY:-} ]]; then
  echo ready > "$LOCK_TEST_READY"
  read -r _ < "$LOCK_TEST_RELEASE"
fi
exit "${DOCKER_EXIT:-0}"
STUB
cat > "$root/bin/git" <<'STUB'
#!/usr/bin/env bash
echo '0123456789012345678901234567890123456789'
STUB
chmod +x "$root/bin/"*
export PATH="$root/bin:$PATH"
runner="$root/tests/performance/run.sh"
# An interrupted/failed matrix must never appear as a completed result.
if BENCH_EXIT=1 bash "$runner" bench-transaction failed >/dev/null 2>&1; then
  echo 'failed benchmark reported success' >&2; exit 1
fi
if [[ -e "$root/.local/performance/failed" || -e "$root/.local/performance/failed.txt" ]]; then
  echo 'failed benchmark published an artifact' >&2; exit 1
fi
if BENCH_EMPTY=1 bash "$runner" bench-transaction empty >/dev/null 2>&1; then
  echo 'empty benchmark reported success' >&2; exit 1
fi
test ! -e "$root/.local/performance/empty"
bash "$runner" bench-transaction baseline >/dev/null
result="$root/.local/performance/baseline/benchmarks.txt"
test -s "$result"
test -s "$root/.local/performance/baseline/environment.txt"
before=$(cksum "$result")
if bash "$runner" bench-transaction baseline >/dev/null 2>&1; then
  echo 'existing baseline was overwritten' >&2; exit 1
fi
[[ $(cksum "$result") == "$before" ]]
# Every selected family's runtime metadata is required before publication.
if BENCH_MISSING_FAMILY=CalendarPerformance bash "$runner" bench missing-family >/dev/null 2>&1; then
 echo 'published a benchmark with missing family metadata' >&2; exit 1
fi
test ! -e "$root/.local/performance/missing-family"
# The old service command uses the same publication contract.
bash "$runner" bench service >/dev/null
test -s "$root/.local/performance/service/benchmarks.txt"
grep -q 'family=DayReportRange.*pool_max_conns=17' "$root/.local/performance/service/environment.txt"
if grep -q 'warm DB cache\|pool max 4\|fixed fixture v1' "$root/.local/performance/service/environment.txt"; then
 echo 'service metadata claims unmeasured/common runtime values' >&2; exit 1
fi
echo 'performance runner artifact and metadata tests passed'

# Gate/record commands stay distinct; CI cannot record a new budget.
REGRESSION_CALL="$root/gate-call" bash "$runner" regression >/dev/null
grep -Fxq 'test ./internal/services -run ^TestPerformanceRegression -v -count=1 -timeout=15m' "$root/gate-call"
REGRESSION_CALL="$root/record-call" CI= bash "$runner" regression-record reviewed >/dev/null
grep -Fxq 'test ./internal/services -run ^TestPerformanceRegression$ -v -count=1 -timeout=15m' "$root/record-call"
grep -Fxq '0123456789012345678901234567890123456789' "$root/record-call"
grep -Fxq "$root/.local/performance/regression-reviewed.json" "$root/record-call"
test -s "$root/.local/performance/regression-reviewed.json"
for label in '../escape' 'bad label'; do
  if CI= bash "$runner" regression-record "$label" >/dev/null 2>&1; then
    echo 'invalid regression label accepted' >&2; exit 1
  fi
done
CI= bash "$runner" regression-record >/dev/null
test -s "$root/.local/performance/regression-candidate.json"
before=$(cksum "$root/.local/performance/regression-reviewed.json")
if CI= bash "$runner" regression-record reviewed >/dev/null 2>&1; then
  echo 'existing regression report overwritten' >&2; exit 1
fi
[[ $(cksum "$root/.local/performance/regression-reviewed.json") == "$before" ]]
if REGRESSION_CALL="$root/forbidden-call" CI=true bash "$runner" regression-record forbidden >/dev/null 2>&1; then
  echo 'CI recorded a budget' >&2; exit 1
fi
test ! -e "$root/forbidden-call"
test ! -e "$root/.local/performance/regression-forbidden.json"
if REGRESSION_EXIT=1 CI= bash "$runner" regression-record failed-record >/dev/null 2>&1; then
  echo 'failed regression recording reported success' >&2; exit 1
fi
test ! -e "$root/.local/performance/regression-failed-record.json"
if REGRESSION_EXIT=1 bash "$runner" regression >/dev/null 2>&1; then
  echo 'failed regression gate reported success' >&2; exit 1
fi
echo 'performance regression gate and recording runner tests passed'

# A second worktree must not reset the shared database while a command owns it.
mkdir -p "$root/other/tests/performance"
cp "$runner" "$root/other/tests/performance/run.sh"
mkfifo "$root/ready" "$root/release"
LOCK_TEST_READY="$root/ready" LOCK_TEST_RELEASE="$root/release" bash "$runner" up >/dev/null 2>&1 &
holder=$!
read -r _ < "$root/ready"
if bash "$root/other/tests/performance/run.sh" reset --discard-fixture >/dev/null 2>&1; then
 echo release > "$root/release"
 wait "$holder"
 echo 'another worktree reset an active database' >&2; exit 1
fi
for mode in regression regression-record; do
 if CI= bash "$root/other/tests/performance/run.sh" "$mode" >/dev/null 2>&1; then
  echo release > "$root/release"
  wait "$holder"
  echo "$mode bypassed the active database lock" >&2; exit 1
 fi
done
echo release > "$root/release"
wait "$holder"
# Success and failure must both release the lock.
if DOCKER_EXIT=7 bash "$runner" up >/dev/null 2>&1; then exit 1; fi
bash "$root/other/tests/performance/run.sh" down >/dev/null
echo 'performance cross-worktree lock tests passed'
