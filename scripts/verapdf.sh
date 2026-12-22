#!/usr/bin/env bash
# Vollständige PDF/A-3b-Prüfung mit veraPDF (offizielles Docker-Image).
# Aufruf: bash scripts/verapdf.sh pfad/zur/rechnung.pdf
set -euo pipefail
pdf="$1"
dir="$(cd "$(dirname "$pdf")" && pwd)"
name="$(basename "$pdf")"
img="ghcr.io/verapdf/cli:latest"
docker run --rm "$img" --version | head -1
report="$dir/${name%.pdf}.verapdf.xml"
docker run --rm -v "$dir:/data" "$img" --flavour 3b --format mrr "/data/$name" > "$report" || true
if grep -q 'isCompliant="true"' "$report"; then
  grep -o '<details passedRules="[0-9]*" failedRules="[0-9]*"' "$report" | head -1
  echo "veraPDF: $name ist gültiges PDF/A-3b."
else
  grep -E '<rule |<description>|<context>' "$report" | head -80 || cat "$report" | head -80
  echo "::error::veraPDF: $name ist kein gültiges PDF/A-3b (Bericht: $report)"
  exit 1
fi
