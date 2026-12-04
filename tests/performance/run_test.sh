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
if [[ " $* " == *' -bench '* ]]; then
  if [[ ${BENCH_EMPTY:-0} == 1 ]]; then exit 0; fi
  printf 'BenchmarkTransactionalPerformance/test-1\t3\t100 ns/op\n'
  exit "${BENCH_EXIT:-0}"
fi
STUB
cat > "$root/bin/docker" <<'STUB'
#!/usr/bin/env bash
echo 'PostgreSQL test tool'
STUB
cat > "$root/bin/git" <<'STUB'
#!/usr/bin/env bash
echo 'test-revision'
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
# The old service command uses the same publication contract.
bash "$runner" bench service >/dev/null
test -s "$root/.local/performance/service/benchmarks.txt"
echo 'performance runner artifact tests passed'
