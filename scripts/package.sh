#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

MANIFEST_VERSION="$(node -p "JSON.parse(require('fs').readFileSync('manifest.json', 'utf8')).version")"
PACKAGE_VERSION="$(node -p "JSON.parse(require('fs').readFileSync('package.json', 'utf8')).version")"

if [[ "$MANIFEST_VERSION" != "$PACKAGE_VERSION" ]]; then
  echo "manifest.json version ($MANIFEST_VERSION) does not match package.json ($PACKAGE_VERSION)" >&2
  exit 1
fi

FILES=(
  manifest.json
  src
  icons/icon-16.png
  icons/icon-32.png
  icons/icon-48.png
  icons/icon-128.png
)

npm run typecheck

npm test

mkdir -p dist
OUTPUT="dist/helium-command-bar-${MANIFEST_VERSION}.zip"
rm -f "$OUTPUT"
zip -X -q -r "$OUTPUT" "${FILES[@]}" -x "*.DS_Store"
unzip -tq "$OUTPUT" >/dev/null

if ! unzip -Z1 "$OUTPUT" | grep -qx 'manifest.json'; then
  echo "Packaged manifest.json is not at the archive root" >&2
  exit 1
fi

printf 'Created %s (%s)\n' "$OUTPUT" "$(du -h "$OUTPUT" | cut -f1)"
