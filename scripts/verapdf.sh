#!/usr/bin/env bash
# Vollständige PDF/A-3b-Prüfung mit veraPDF (offizielles Docker-Image).
# Aufruf: bash scripts/verapdf.sh pfad/zur/rechnung.pdf
set -euo pipefail
pdf="$1"
dir="$(cd "$(dirname "$pdf")" && pwd)"
name="$(basename "$pdf")"
img="ghcr.io/verapdf/cli:latest"
ver="$(docker run --rm "$img" --version)"; echo "${ver%%$'\n'*}"
report="$dir/${name%.pdf}.verapdf.xml"
docker run --rm -v "$dir:/data" "$img" --flavour 3b --format mrr "/data/$name" > "$report" || true
if grep -q 'isCompliant="true"' "$report"; then
  grep -o '<details passedRules="[0-9]*" failedRules="[0-9]*"' "$report" || true
  echo "veraPDF: $name ist gültiges PDF/A-3b."
else
  grep -E '<rule |<description>|<context>' "$report" | sed -n 1,80p || sed -n 1,80p "$report"
  echo "::error::veraPDF: $name ist kein gültiges PDF/A-3b (Bericht: $report)"
  exit 1
fi
