"""Exercise the production depguard rules against an independent Go module."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

CONFIG = Path(__file__).resolve().parents[1] / "apps/api/.golangci.yml"
# Independent of the lint configuration so removing a rule fails its fixture.
FORBIDDEN = {
    "controllers": ("repository", "workers"),
    "services": ("controllers", "router", "expense"),
    "expense": ("controllers", "router", "services", "workers", "identity"),
    "repository": ("controllers", "router", "services", "identity", "platform"),
    "identity": ("controllers", "router", "services", "workers", "expense"),
    "platform": ("controllers", "router", "services", "workers", "expense", "identity"),
    "models": ("controllers", "router", "services", "repository", "database", "identity", "platform"),
    "workers": ("controllers", "router"),
}
ALLOWED = {
    "controllers": ("router", "services", "repositorytools"),
    "services": ("repository", "identity", "platform"),
    "identity": ("repository", "database", "models"),
    "platform": ("repository", "database", "models"),
    "expense": ("platform", "models"),
    "repository": ("database",),
    "workers": ("services",),
    "modelsupport": ("database",),
}


def package(root, name):
    path = root / "internal" / name
    path.mkdir(parents=True, exist_ok=True)
    (path / "package.go").write_text("package fixture\n")
    return path


def fixture(root, source, target, *, test=False):
    package(root, target)
    directory = package(root, source)
    filename = target.replace("/", "_") + ("_test.go" if test else ".go")
    path = directory / filename
    path.write_text(f'package fixture\nimport _ "focuscalendar/internal/{target}"\n')
    return str(path.relative_to(root))


def check_layer(binary, source):
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp).resolve()
        shutil.copy(CONFIG, root)
        (root / "go.mod").write_text("module focuscalendar\n\ngo 1.26\n")
        expected = set()
        for target in FORBIDDEN.get(source, ()):
            expected.add(fixture(root, source, target))
            expected.add(fixture(root, source + "/nested", target + "/nested"))
            fixture(root, source, target, test=True)
        for target in ALLOWED.get(source, ()):
            fixture(root, source, target)
        result = subprocess.run(
            [binary, "run", "--enable-only", "depguard", "--max-same-issues=0",
             "--max-issues-per-linter=0", "--output.json.path=issues.json",
             "--output.text.path=/dev/null", "./..."],
            cwd=root, text=True, capture_output=True,
        )
        if result.returncode != (1 if expected else 0):
            raise SystemExit(f"Unexpected linter exit {result.returncode}\n{result.stderr}")
        issues = json.loads((root / "issues.json").read_text())["Issues"] or []
        if any(issue["FromLinter"] != "depguard" for issue in issues):
            raise SystemExit(f"Unexpected lint diagnostics: {issues}")
        actual = {issue["Pos"]["Filename"] for issue in issues}
        if actual != expected:
            raise SystemExit(f"Missing: {sorted(expected - actual)}\nUnexpected: {sorted(actual - expected)}")
        print(f"{source}: verified {len(expected)} forbidden imports and all allowed fixtures")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    version = Path(__file__).with_name("tools").joinpath("golangci-lint.version").read_text().strip()
    local = CONFIG.parents[2] / ".local/tools" / f"golangci-lint-{version}"
    parser.add_argument("binary", nargs="?", default=str(local), help="path to the pinned golangci-lint")
    name = parser.parse_args().binary
    binary = shutil.which(name)
    if not binary:
        parser.error("golangci-lint unavailable; run make check-go-architecture to install it")
    binary = str(Path(binary).resolve())
    for source in sorted(FORBIDDEN.keys() | ALLOWED.keys()):
        check_layer(binary, source)
