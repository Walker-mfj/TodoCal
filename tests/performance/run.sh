#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# Never inherit the application's .env, DATABASE_URL or Compose project/overrides.
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES
compose() { docker compose --env-file /dev/null -p todocal-performance -f tests/performance/compose.yaml "$@"; }
export PERF_ENV=performance
export PERF_DATABASE_URL='postgres://todocal_perf:perf_local_only@127.0.0.1:55439/todocal_perf_test?sslmode=disable'
export PERF_TEST_DATABASE_URL="$PERF_DATABASE_URL"
export NOTIFICATIONS_TEST_DATABASE_URL="$PERF_DATABASE_URL"
unset TEST_DATABASE_URL SCHEDULER_TEST_DATABASE_URL
out=.local/performance
mkdir -p "$out"
# One database/Compose project per OS user, shared across all worktrees.
# mkdir is atomic and works on both Linux and macOS (no flock dependency).
case "${1:-help}" in
  up|down|reset|test|regression|regression-record|seed|explain|bench|bench-transaction|controlled|load)
    lock="/tmp/todocal-performance-${UID}.lock"
    if ! mkdir -m 700 "$lock" 2>/dev/null; then
      echo "Performance database is locked: $lock. Stop the owner before retrying; see README for stale locks." >&2
      exit 2
    fi
    pending=''
    performance_cleanup() {
      if [[ -n "$pending" ]]; then rm -rf "$pending"; fi
      rm -f "$lock/pid"
      rmdir "$lock"
    }
    trap performance_cleanup EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    echo "$$" > "$lock/pid"
    ;;
esac
case "${1:-help}" in
  up) compose up -d --wait ;;
  down) compose down ;; # Keep the owned fixture volume.
  reset)
    if [[ ${2:-} != --discard-fixture ]]; then
      echo 'Reset deletes only todocal-performance resources. Use reset --discard-fixture.' >&2; exit 2
    fi
    compose down -v
    compose up -d --wait
    ;;
  test)
    (cd apps/api && go test -race -count=1 ./internal/perftest)
    (cd apps/api && go test ./internal/services -run '^Test(RangeReports|Performance)' -v -count=1)
    (cd apps/api && PERF_HTTP_TEST=1 go test -race -count=1 ./cmd/perfhttp)
    ;;
  regression)
    (cd apps/api && go test ./internal/services -run '^TestPerformanceRegression' -v -count=1 -timeout=15m)
    ;;
  regression-record)
    [[ -z "${CI:-}" ]] || { echo 'Recording performance budgets is forbidden in CI.' >&2; exit 2; }
    label=${2:-candidate}
    [[ "$label" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'Invalid result label' >&2; exit 2; }
    result="$PWD/$out/regression-$label.json"
    [[ ! -e "$result" ]] || { echo 'Result label already exists; choose a new label.' >&2; exit 2; }
    source_revision=$(git rev-parse HEAD)
    (cd apps/api && PERF_REGRESSION_SOURCE="$source_revision" PERF_REGRESSION_RECORD="$result" go test ./internal/services -run '^TestPerformanceRegression$' -v -count=1 -timeout=15m)
    ;;
  seed)
    profile=${2:-small}; state=${3:-settled}
    # Write atomically: an unsuccessful seed must not look like a manifest.
    (cd apps/api && go run ./cmd/perfseed -profile "$profile" -state "$state") > "$out/manifest.tmp"
    mv "$out/manifest.tmp" "$out/manifest.json"
    ;;
  explain)
    (cd apps/api && go run ./cmd/perfseed -explain) > "$out/explain.tmp"
    mv "$out/explain.tmp" "$out/explain.json"
    ;;
  bench|bench-transaction)
    label=${2:-candidate}
    benchmark='Benchmark(DayReportRange|CalendarPerformance)$'
    families=(DayReportRange CalendarPerformance)
    if [[ $1 == bench-transaction ]]; then
      benchmark='^BenchmarkTransactionalPerformance$'
      families=(TransactionalPerformance)
    fi
    [[ "$label" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'Invalid result label' >&2; exit 2; }
    result="$out/$label"
    [[ ! -e "$result" && ! -e "$out/$label.txt" ]] || { echo 'Result label already exists; choose a new label.' >&2; exit 2; }
    pending=$(mktemp -d "$out/.$label.XXXXXX")
    # Check the database marker and emptiness before any report/Calendar
    # benchmark opens its own fixture connection.
    (cd apps/api && go test -count=1 ./internal/perftest)
    if [[ $1 == bench-transaction ]]; then
      (cd apps/api && go test -count=1 ./internal/services -run '^TestPerformanceTransaction')
    fi
    {
      git rev-parse HEAD
      git status --short
      go version
      uname -a
      compose exec -T postgres psql -U todocal_perf -d todocal_perf_test -Atc 'SELECT version(); SHOW shared_buffers; SHOW max_connections;'
      echo "benchmark=$benchmark"
      echo 'as-of 2030-03-20T12:00:00Z; telemetry tracer on, exporters off; 6 repetitions, 3 iterations each; sequential workload; cache_policy=no flush; cache_state=unmeasured'
      echo 'maintenance=CalendarPerformance before fixture transactions, TransactionalPerformance after fixture resets: synchronous VACUUM (ANALYZE), bounded to 2m, outside timing'
      if [[ $1 == bench-transaction ]]; then
        echo 'transaction fixture v1; 150/1000 base tasks + bounded daily series + 3 completed focus sessions; UTC; fixture recreated and VACUUM (ANALYZE) outside timing; full WithTx commits; query/control SQL tracer included; scheduler hooks/workers off; no HTTP'
      else
        echo 'family=DayReportRange; current LoadDayReports on the frozen #63 report fixture; no seed parameter; rollback transaction'
        echo 'family=CalendarPerformance; calendar-service-v1; seed 65; savepoint restore outside timing'
      fi
      echo 'Effective runtime pool capacities follow below (reported by each benchmark family).'
    } > "$pending/environment.txt"
    (cd apps/api && go test ./internal/services -run '^$' -v -bench "$benchmark" -benchtime=3x -count=6 -benchmem -timeout=30m) | tee "$pending/benchmarks.txt"
    grep -Eq '^Benchmark.*[[:space:]][0-9]+[[:space:]]' "$pending/benchmarks.txt" || { echo 'No benchmarks executed' >&2; exit 1; }
    for family in "${families[@]}"; do
      grep -q "performance environment: family=$family " "$pending/benchmarks.txt" || { echo "Missing runtime metadata for $family" >&2; exit 1; }
    done
    grep 'performance environment:' "$pending/benchmarks.txt" >> "$pending/environment.txt" || { echo 'Missing runtime benchmark metadata' >&2; exit 1; }
    # Publish raw samples and their matching environment together, only on success.
    mv "$pending" "$result"
    pending=''
    ;;
  controlled)
    PERF_CONTROLLED_LOCK_PID=$$ bash tests/performance/controlled.sh "${@:2}"
    ;;
  load)
    PERF_RUNNER_PID=$$ bash tests/performance/load.sh "${@:2}"
    ;;
  compare)
    baseline=${2:?baseline result file required}; candidate=${3:?candidate result file required}
    version=$(cat tests/performance/benchstat.version)
    mkdir -p .local/tools
    (cd apps/api && GOBIN="$(pwd)/../../.local/tools" go install "golang.org/x/perf/cmd/benchstat@$version")
    .local/tools/benchstat "$baseline" "$candidate"
    ;;
  *) echo 'Usage: tests/performance/run.sh up|down|reset --discard-fixture|test|regression|regression-record [label]|seed [small|medium|large|heavy] [settled|unsettled]|explain|bench [label]|bench-transaction [label]|controlled baseline_ref candidate_ref [label]|load [smoke|read|mixed] [label]|compare baseline.txt candidate.txt' ;;
esac
