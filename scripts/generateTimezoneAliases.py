"""Generate both runtimes' alias maps from pinned public-domain IANA links."""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--check', action='store_true')
args = parser.parse_args()
links = {}
for line in (ROOT / 'scripts/data/timezoneLinks.txt').read_text().splitlines():
    if line.startswith('L '):
        _, target, alias = line.split()
        links[alias] = target
resolved = {}
for alias in links:
    target = alias
    seen = set()
    while target in links:
        if target in seen:
            raise ValueError(f'Cyclic timezone alias: {alias}')
        seen.add(target)
        target = links[target]
    # UTC is a portable explicit application default; keep its familiar spelling.
    resolved[alias] = 'UTC' if target == 'Etc/UTC' else target
resolved = {k: v for k, v in resolved.items() if k != v}
content = json.dumps(resolved, indent=2, sort_keys=True) + '\n'
for relative in ('apps/api/internal/localdate/timezoneAliases.json',
                 'apps/web/src/shared/utils/timezoneAliases.json'):
    path = ROOT / relative
    if args.check:
        if path.read_text() != content:
            raise SystemExit(f'Stale alias map: {relative}')
    else:
        path.write_text(content)
