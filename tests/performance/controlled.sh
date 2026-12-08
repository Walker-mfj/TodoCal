#!/usr/bin/env bash
# Invoked by run.sh while it owns the shared database lock.
set -euo pipefail
cd "$(dirname "$0")/../.."
repo=$PWD
fail() { echo "Controlled benchmark: $*" >&2; exit 1; }
lock="/tmp/todocal-performance-${UID}.lock"
[[ -n ${PERF_CONTROLLED_LOCK_PID:-} && -f "$lock/pid" ]] || fail 'use run.sh controlled (shared lock required)'
[[ $(cat "$lock/pid") == "$PERF_CONTROLLED_LOCK_PID" ]] || fail 'shared lock owner mismatch'
[[ $# -ge 2 && $# -le 3 ]] || fail 'expected BASELINE_REF CANDIDATE_REF [label]'
label=${3:-controlled}
[[ $label =~ ^[a-zA-Z0-9_-]+$ ]] || fail 'invalid result label'
out="$repo/.local/performance"
mkdir -p "$out"
[[ ! -e "$out/$label" ]] || fail 'result label already exists'
# Resolve once. Branch movement during the run cannot change either target.
baseline=$(git rev-parse --verify --end-of-options "$1^{commit}") || fail 'invalid baseline revision'
candidate=$(git rev-parse --verify --end-of-options "$2^{commit}") || fail 'invalid candidate revision'
# Shared-database comparisons require identical migration definitions and runner.
for schema_path in apps/api/internal/database/migrations apps/api/internal/database/migrate.go; do
  a=$(git rev-parse --verify "$baseline:$schema_path") || fail "missing baseline schema: $schema_path"
  b=$(git rev-parse --verify "$candidate:$schema_path") || fail "missing candidate schema: $schema_path"
  [[ $a == "$b" ]] || fail "schema differs at $schema_path; use schema-identical revisions"
done
pending=$(mktemp -d "$out/.$label.XXXXXX")
work=$(mktemp -d "${TMPDIR:-/tmp}/todocal-controlled.XXXXXX")
cleanup() {
  status=$?
  if [[ $status -ne 0 && -d "$pending" ]]; then
    echo "status=FAILED; exit=$status; incomplete run; do not compare" > "$pending/FAILED.txt"
    failed="$out/FAILED-$label-$(basename "$pending")"
    mv "$pending" "$failed"
    echo "Incomplete diagnostics saved: $failed" >&2
  fi
  for side in baseline candidate; do
    if [[ -d "$work/$side" ]]; then git worktree remove --force "$work/$side" >/dev/null 2>&1 || true; fi
  done
  rm -rf "$work" "$pending"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Explicit allowlist: never copy arbitrary production services from the harness.
harness=(
 apps/api/internal/services/performance_benchmark_test.go
 apps/api/internal/services/performance_equivalence_test.go
 apps/api/internal/services/performance_metrics_test.go
 apps/api/internal/services/performance_transaction_benchmark_test.go
 apps/api/internal/services/performance_transaction_test.go
 apps/api/internal/perftest/config.go
 apps/api/internal/perftest/config_test.go
 apps/api/internal/perftest/database.go
 apps/api/internal/perftest/explain.go
 apps/api/internal/perftest/fixture.go
 apps/api/internal/perftest/fixture_test.go
)
mkdir -p "$work/harness"
for file in "${harness[@]}"; do
  [[ -f $file ]] || fail "missing harness file: $file"
  mkdir -p "$work/harness/$(dirname "$file")"
  cp "$file" "$work/harness/$file"
done
# Save the exact harness, including uncommitted edits, with checksums.
cp -R "$work/harness" "$pending/harness"
(cd "$work/harness"; for file in "${harness[@]}"; do sha256sum "$file"; done) > "$pending/harness.sha256"
{
  echo 'protocol=controlled-v2'
  echo 'maintenance=synchronous VACUUM (ANALYZE), bounded to 2m and excluded from timing; before each Calendar fixture transaction and after each Transactional fixture reset; no VACUUM FULL; no autovacuum setting changes'
  echo 'schema_policy=identical migration tree and migrate.go git objects required'
  echo "baseline=$baseline"
  echo "candidate=$candidate"
  echo "harness_head=$(git rev-parse HEAD)"
  git status --short
  go version
  go env GOOS GOARCH GOAMD64 CGO_ENABLED GOFLAGS GOTOOLCHAIN
  uname -a
  echo "GOMAXPROCS=${GOMAXPROCS:-Go runtime default}; GOGC=${GOGC:-Go runtime default}"
  echo 'families=CalendarPerformance,TransactionalPerformance; repetitions=6; iterations=3; warmup=one full invocation per side excluded'
  echo 'order=AB,BA,AB,BA,AB,BA; A=baseline B=candidate; sequential same database'
  echo 'cache_policy=no flush; cache_state=unmeasured; process restarted per invocation; OS/Postgres caches shared; alternating order mitigates but does not remove cache/time bias'
  echo 'fixture=calendar-service-v1,transaction-v1; seed=65; as_of=2030-03-20T12:00:00Z; timezone=UTC; telemetry tracer on/exporters off; HTTP/workers excluded'
  echo 'production dependencies and migrations remain revision-specific; incompatible harness/API/schema fails; no database reset'
  docker compose --env-file /dev/null -p todocal-performance -f tests/performance/compose.yaml exec -T postgres psql -U todocal_perf -d todocal_perf_test -Atc 'SELECT version(); SHOW shared_buffers; SHOW max_connections;'
} > "$pending/environment.txt"
for side in baseline candidate; do
  revision=$baseline; [[ $side != candidate ]] || revision=$candidate
  git worktree add --detach "$work/$side" "$revision" > "$pending/$side-build.txt" 2>&1
  # Exclude revision-specific test suites, which may contain different fixtures.
  find "$work/$side/apps/api/internal/services" -maxdepth 1 -name '*_test.go' -delete
  rm -rf "$work/$side/apps/api/internal/perftest"
  for file in "${harness[@]}"; do
    mkdir -p "$work/$side/$(dirname "$file")"
    cp "$work/harness/$file" "$work/$side/$file"
  done
  if ! (cd "$work/$side/apps/api"; go test -c -o "$work/$side-bench" ./internal/services && go test -c -o "$work/$side-guard" ./internal/perftest) >> "$pending/$side-build.txt" 2>&1; then
    cat "$pending/$side-build.txt" >&2
    fail "$side cannot compile the current harness; no comparison published"
  fi
  (cd "$work/$side/apps/api"; go version -m "$work/$side-bench") >> "$pending/environment.txt"
done
# Both binaries are built before any measured execution. Safety and fixture
# correctness are checked separately for BOTH revisions before the warmups.
for side in baseline candidate; do
  (cd "$work/$side/apps/api"; "$work/$side-guard" -test.v && PERF_EQUIVALENCE_OUTPUT="$pending/$side-equivalence.json" "$work/$side-bench" -test.run '^TestPerformance' -test.v -test.timeout=30m) > "$pending/$side-preflight.txt" 2>&1 || { cat "$pending/$side-preflight.txt" >&2; fail "$side preflight failed"; }
done
for side in baseline candidate; do
  [[ -s "$pending/$side-equivalence.json" ]] || fail "$side missing fixture/output equivalence evidence"
  grep -q 'performance equivalence: cases=40' "$pending/$side-preflight.txt" || fail "$side incomplete equivalence evidence"
done
cmp -s "$pending/baseline-equivalence.json" "$pending/candidate-equivalence.json" || fail 'fixture or business output differs across revisions; inspect *-equivalence.json'
echo 'equivalence=passed; 40 full-setup fixture fingerprints/counts and normalized business outputs match' >> "$pending/environment.txt"
benchmark='^Benchmark(CalendarPerformance|TransactionalPerformance)$'
# Fixed matrix: skipped subbenchmarks must not become a successful comparison.
for size in 150 1000; do
  for state in settled unsettled; do
    for days in 1 7 42 93; do echo "BenchmarkCalendarPerformance/tasks_$size/$state/days_$days"; done
    for scenario in calendar_1 calendar_7 calendar_42 calendar_93 week month; do echo "BenchmarkTransactionalPerformance/tasks_$size/$state/$scenario"; done
  done
done | LC_ALL=C sort > "$work/expected.keys"
run_sample() {
  local side=$1 path=$2
  (cd "$work/$side/apps/api"; "$work/$side-bench" -test.run '^$' -test.v -test.bench "$benchmark" -test.benchtime=3x -test.count=1 -test.benchmem -test.timeout=30m) > "$path" 2>&1 || { cat "$path" >&2; fail "$side benchmark failed"; }
  for family in CalendarPerformance TransactionalPerformance; do
    grep -q "performance environment: family=$family " "$path" || fail "missing $family runtime metadata"
    grep -Eq "^Benchmark${family}/.*[[:space:]]3[[:space:]]" "$path" || fail "missing $family samples"
  done
  awk '/^Benchmark/ && $2 == 3 && $4 == "ns/op" {print $1}' "$path" | LC_ALL=C sort > "$path.keys"
  [[ -s $path.keys ]] || fail 'no samples'
  sed -E 's/-[0-9]+$//' "$path.keys" > "$work/actual.keys"
  cmp -s "$work/expected.keys" "$work/actual.keys" || fail 'incomplete benchmark matrix (expected 40 cases)'
  [[ $(uniq -d "$path.keys" | wc -l) -eq 0 ]] || fail 'duplicate samples'
  grep 'performance environment:' "$path" >> "$pending/environment.txt"
}
for side in baseline candidate; do run_sample "$side" "$pending/$side-warmup.txt"; done
cmp -s "$pending/baseline-warmup.txt.keys" "$pending/candidate-warmup.txt.keys" || fail 'warmup benchmark sets differ'
cp "$pending/baseline-warmup.txt.keys" "$pending/benchmark-keys.txt"
for pair in 1 2 3 4 5 6; do
  order=(baseline candidate)
  if (( pair % 2 == 0 )); then order=(candidate baseline); fi
  for side in "${order[@]}"; do
    echo "$pair $side" >> "$pending/order.txt"
    sample="$pending/$side-$pair.txt"
    run_sample "$side" "$sample"
    cmp -s "$pending/benchmark-keys.txt" "$sample.keys" || fail "$side pair $pair has missing/extra samples"
    cat "$sample" >> "$pending/$side.txt"
  done
done
# Atomic publication: warmups are retained for audit, never in benchstat inputs.
mv "$pending" "$out/$label"
echo "Controlled benchmark saved: $out/$label (compare baseline.txt candidate.txt)"
