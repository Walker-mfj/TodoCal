"""Report the review delta. The host still compares installed fingerprints."""
import subprocess
import sys


def classify(paths):
    schema = any(p.startswith("apps/api/internal/database/migrations/") for p in paths)
    runner = bool(set(paths) & {"apps/api/internal/database/migrate.go",
                               "apps/api/start.sh", "apps/api/go.mod", "apps/api/go.sum"})
    offline = schema or runner
    return (f"Schema changed = {schema}. Runner or dependencies changed = {runner}.\n\n" +
            ("Plan offline maintenance. Allow up to 1800 s for backup and 180 s for migration, "
             "plus writer stop and readiness. Rehearse on representative data. Hold after an uncertain migration."
             if offline else
             "Blue-green candidate. Expect no planned writer stop if the installed fingerprint matches."))


if __name__ == "__main__":
    print("## Release impact\n")
    base = sys.argv[1]
    if not base or set(base) == {"0"}:
        print("Unknown reference. Plan offline maintenance.")
    else:
        paths = subprocess.check_output(["git", "diff", "--name-only", base, "HEAD", "--", ":(top)apps/api"], text=True)
        print(classify(paths.splitlines()))
    print("\nThe host uses the installed fingerprint. Unknown or different means offline. Budgets are timeouts.")
