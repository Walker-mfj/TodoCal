#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
version=$(cat tests/performance/k6.version)
case "$(uname -s)/$(uname -m)" in
  Linux/x86_64) platform=linux-amd64; ext=tar.gz ;;
  Linux/aarch64|Linux/arm64) platform=linux-arm64; ext=tar.gz ;;
  Darwin/x86_64) platform=macos-amd64; ext=zip ;;
  Darwin/arm64) platform=macos-arm64; ext=zip ;;
  *) echo 'Unsupported platform; install the pinned k6 release manually.' >&2; exit 2 ;;
esac
archive="k6-v$version-$platform.$ext"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl -fL --retry 2 --max-time 180 "https://github.com/grafana/k6/releases/download/v$version/$archive" -o "$work/$archive"
python3 - "$work/$archive" tests/performance/k6-checksums.txt <<'PY'
import hashlib, pathlib, sys
archive = pathlib.Path(sys.argv[1])
checksums = dict(line.split()[::-1] for line in pathlib.Path(sys.argv[2]).read_text().splitlines())
if hashlib.sha256(archive.read_bytes()).hexdigest() != checksums.get(archive.name):
    raise SystemExit('k6 release checksum mismatch')
PY
if [[ $ext == zip ]]; then unzip -q "$work/$archive" -d "$work"; else tar -xzf "$work/$archive" -C "$work"; fi
mkdir -p .local/tools/k6
install -m 755 "$work/k6-v$version-$platform/k6" .local/tools/k6/k6
.local/tools/k6/k6 version
