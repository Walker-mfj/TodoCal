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
    (cd apps/api && go test ./internal/services -run '^Test(RangeReports|PerformanceTransaction)' -v -count=1)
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
    if [[ $1 == bench-transaction ]]; then
      benchmark='^BenchmarkTransactionalPerformance$'
    fi
    [[ "$label" =~ ^[a-zA-Z0-9_-]+$ ]] || { echo 'Invalid result label' >&2; exit 2; }
    result="$out/$label"
    [[ ! -e "$result" && ! -e "$out/$label.txt" ]] || { echo 'Result label already exists; choose a new label.' >&2; exit 2; }
    pending=$(mktemp -d "$out/.$label.XXXXXX")
    trap 'rm -rf "$pending"' EXIT
    # The safety/fixture test checks the marker and emptiness before the legacy
    # benchmark (which predates these stronger guards) opens its connection.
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
      echo 'fixed fixture v1; as-of 2030-03-20T12:00:00Z; seed 65; pool max 4; telemetry tracer on, exporters off; warm DB cache; 6 repetitions, 3 iterations each; sequential workload'
      if [[ $1 == bench-transaction ]]; then
        echo 'transaction fixture v1; 150/1000 base tasks + bounded daily series + 3 completed focus sessions; UTC; fixture recreated and ANALYZE outside timing; full WithTx commits; query/control SQL tracer included; scheduler hooks/workers off; no HTTP'
      fi
    } > "$pending/environment.txt"
    (cd apps/api && go test ./internal/services -run '^$' -bench "$benchmark" -benchtime=3x -count=6 -benchmem -timeout=30m) | tee "$pending/benchmarks.txt"
    grep -Eq '^Benchmark.*[[:space:]][0-9]+[[:space:]]' "$pending/benchmarks.txt" || { echo 'No benchmarks executed' >&2; exit 1; }
    # Publish raw samples and their matching environment together, only on success.
    mv "$pending" "$result"
    trap - EXIT
    ;;
  compare)
    baseline=${2:?baseline result file required}; candidate=${3:?candidate result file required}
    version=$(cat tests/performance/benchstat.version)
    mkdir -p .local/tools
    (cd apps/api && GOBIN="$(pwd)/../../.local/tools" go install "golang.org/x/perf/cmd/benchstat@$version")
    .local/tools/benchstat "$baseline" "$candidate"
    ;;
  *) echo 'Usage: tests/performance/run.sh up|down|reset --discard-fixture|test|seed [small|medium|large|heavy] [settled|unsettled]|explain|bench [label]|bench-transaction [label]|compare baseline.txt candidate.txt' ;;
esac
