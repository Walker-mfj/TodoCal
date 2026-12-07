#!/usr/bin/env bash
# Real disposable git worktrees + stub compiler/database, no PostgreSQL needed.
set -euo pipefail
source_root=$(cd "$(dirname "$0")/../.." && pwd)
root=$(mktemp -d)
lock="/tmp/todocal-performance-${UID}.lock"
mkdir -m 700 "$lock" || { echo 'shared performance lock in use; retry later' >&2; exit 2; }
cleanup() { rm -rf "$root"; rm -f "$lock/pid"; rmdir "$lock"; }
trap cleanup EXIT
echo "$$" > "$lock/pid"
export PERF_CONTROLLED_LOCK_PID=$$
mkdir -p "$root/tests/performance" "$root/apps/api/internal/services" "$root/apps/api/internal/perftest" "$root/bin"
mkdir -p "$root/apps/api/internal/database/migrations"
echo schema > "$root/apps/api/internal/database/migrations/test.sql"
echo runner > "$root/apps/api/internal/database/migrate.go"
cp "$source_root/tests/performance/controlled.sh" "$root/tests/performance/"
cp "$source_root"/apps/api/internal/services/performance*_test.go "$root/apps/api/internal/services/"
cp "$source_root"/apps/api/internal/perftest/*.go "$root/apps/api/internal/perftest/"
cat > "$root/bin/go" <<'STUB'
#!/usr/bin/env bash
set -eu
if [[ $1 != test ]]; then echo 'stub Go metadata'; exit; fi
[[ ${BUILD_FAIL:-0} != 1 || $5 != ./internal/services ]] || exit 9
output=$4
if [[ $output == *-guard ]]; then
  printf '#!/bin/sh\nexit %s\n' "${GUARD_FAIL:-0}" > "$output"
else
  cat > "$output" <<'BIN'
#!/usr/bin/env bash
set -eu
if [[ " $* " != *' -test.bench '* ]]; then
 if [[ ${EVIDENCE_MISSING:-0} != 1 ]]; then
  value=matching
  if [[ ${EVIDENCE_MISMATCH:-0} == 1 && $0 == *candidate-bench ]]; then value=different; fi
  printf '{"fixture":"%s","output":"%s"}\n' "$value" "$value" > "$PERF_EQUIVALENCE_OUTPUT"
 fi
 [[ ${EVIDENCE_INCOMPLETE:-0} == 1 ]] || echo 'performance equivalence: cases=40'
 exit 0
fi
[[ -z ${BENCH_TRACE:-} ]] || echo benchmark >> "$BENCH_TRACE"
[[ ${BENCH_FAIL:-0} != 1 ]] || exit 7
[[ ${BENCH_EMPTY:-0} != 1 ]] || exit 0
echo 'performance environment: family=CalendarPerformance pool_max_conns=4'
echo 'performance environment: family=TransactionalPerformance pool_max_conns=4'
for size in 150 1000; do
 for state in settled unsettled; do
  for days in 1 7 42 93; do
   [[ ${MISSING_CASE:-0} != 1 || $days != 93 ]] || continue
   printf 'BenchmarkCalendarPerformance/tasks_%s/%s/days_%s-4\t3\t100 ns/op\n' "$size" "$state" "$days"
  done
  for scenario in calendar_1 calendar_7 calendar_42 calendar_93 week month; do
   printf 'BenchmarkTransactionalPerformance/tasks_%s/%s/%s-4\t3\t100 ns/op\n' "$size" "$state" "$scenario"
  done
 done
done
BIN
fi
chmod +x "$output"
STUB
printf '#!/bin/sh\nexit 127\n' > "$root/bin/rg"
printf '#!/bin/sh\necho "stub PostgreSQL metadata"\n' > "$root/bin/docker"
chmod +x "$root/bin/"*
export PATH="$root/bin:$PATH"
cd "$root"
git init -q
git add apps tests
git -c user.name=Test -c user.email=test@example.invalid commit -qm fixture
runner=tests/performance/controlled.sh
for failure in BUILD_FAIL GUARD_FAIL BENCH_FAIL BENCH_EMPTY MISSING_CASE EVIDENCE_MISSING EVIDENCE_MISMATCH EVIDENCE_INCOMPLETE; do
 if BENCH_TRACE="$root/bench-trace" env "$failure=1" bash "$runner" HEAD HEAD "$failure" >/dev/null 2>&1; then echo "$failure incorrectly succeeded" >&2; exit 1; fi
 test ! -e ".local/performance/$failure"
 if [[ $failure == EVIDENCE_* ]]; then test ! -e "$root/bench-trace"; fi
 rm -f "$root/bench-trace"
 compgen -G ".local/performance/FAILED-$failure-*/FAILED.txt" >/dev/null
 [[ $(git worktree list --porcelain | grep -c '^worktree ') == 1 ]]
done
if bash "$runner" missing HEAD invalid >/dev/null 2>&1; then exit 1; fi
echo different >> apps/api/internal/database/migrations/test.sql
git add apps/api/internal/database/migrations/test.sql
git -c user.name=Test -c user.email=test@example.invalid commit -qm schema-change
if bash "$runner" HEAD~ HEAD schema-mismatch >/dev/null 2>&1; then echo 'accepted different migrations' >&2; exit 1; fi
bash "$runner" HEAD HEAD success >/dev/null
result=.local/performance/success
[[ $(grep -c '^Benchmark' "$result/baseline.txt") == 240 ]]
[[ $(grep -c '^Benchmark' "$result/candidate.txt") == 240 ]]
[[ $(grep -c '^Benchmark' "$result/baseline-warmup.txt") == 40 ]]
printf '1 baseline\n1 candidate\n2 candidate\n2 baseline\n3 baseline\n3 candidate\n4 candidate\n4 baseline\n5 baseline\n5 candidate\n6 candidate\n6 baseline\n' > expected-order
cmp expected-order "$result/order.txt"
(cd "$result/harness"; sha256sum -c ../harness.sha256 >/dev/null)
if bash "$runner" HEAD HEAD success >/dev/null 2>&1; then exit 1; fi
if PERF_CONTROLLED_LOCK_PID=wrong bash "$runner" HEAD HEAD wrong-lock >/dev/null 2>&1; then exit 1; fi
[[ $(git worktree list --porcelain | grep -c '^worktree ') == 1 ]]
[[ -z $(find .local/performance -maxdepth 1 -name '.*' -mindepth 1 -print) ]]
echo 'controlled benchmark ordering, completeness, failure, isolation and publication tests passed'
