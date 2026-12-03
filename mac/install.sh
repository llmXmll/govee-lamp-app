#!/bin/bash
# Copies dist-mac/Lamp Studio.app into /Applications (quitting a running copy first) and opens it.
set -euo pipefail
cd "$(dirname "$0")/.."
APP_NAME='Lamp Studio'
SRC="dist-mac/$APP_NAME.app"
DEST="/Applications/$APP_NAME.app"
[ -d "$SRC" ] || { echo "$SRC is missing: run npm run mac:build first." >&2; exit 1; }
osascript -e "quit app \"$APP_NAME\"" >/dev/null 2>&1 || true
sleep 1
rm -rf "$DEST"
ditto "$SRC" "$DEST"
echo "Installed $DEST"
open -a "$DEST"
