#!/usr/bin/env bash
set -euo pipefail
target=$CANDIDATE
if [[ ${SCHEMA_RESET:-false} == true ]]; then
  git merge-base --is-ancestor "$BASELINE" "$CANDIDATE"
  git merge-base --is-ancestor "$PREVIOUS_BASELINE" "$BASELINE"
  target=$BASELINE
fi
for previous in "$BASELINE" "$EXPECTED_TAG"; do
  [[ -n "$previous" ]] || continue
  if git merge-base --is-ancestor "$previous" "$target"; then
    continue
  else
    status=$?
    [[ $status == 1 ]] || exit "$status"
    echo "Kept baseline: $target does not descend from $previous." >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
done
git push --force-with-lease="refs/tags/perf-baseline:$EXPECTED_TAG" origin "$target:refs/tags/perf-baseline"
if [[ -n ${GITHUB_OUTPUT:-} ]]; then echo 'updated=true' >> "$GITHUB_OUTPUT"; fi
echo "Promoted baseline to $target." >> "$GITHUB_STEP_SUMMARY"
