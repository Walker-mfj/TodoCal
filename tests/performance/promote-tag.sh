#!/usr/bin/env bash
set -euo pipefail
for previous in "$BASELINE" "$EXPECTED_TAG"; do
  [[ -n "$previous" ]] || continue
  if git merge-base --is-ancestor "$previous" "$CANDIDATE"; then
    continue
  else
    status=$?
    [[ $status == 1 ]] || exit "$status"
    echo "Kept baseline: $CANDIDATE does not descend from $previous." >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
done
git push --force-with-lease="refs/tags/perf-baseline:$EXPECTED_TAG" origin "$CANDIDATE:refs/tags/perf-baseline"
echo "Promoted baseline to $CANDIDATE." >> "$GITHUB_STEP_SUMMARY"
