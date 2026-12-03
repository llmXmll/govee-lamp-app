#!/bin/bash
# Makes dist-hub/lamp-hub.zip for the Mac: lamp-hub.mjs, web/ (the built web app),
# Start Lamp Hub.command and README.md. Run through `npm run hub:package`, which builds both first.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f hub/dist/lamp-hub.mjs ] || { echo 'hub/dist/lamp-hub.mjs is missing: run npm run hub:build first.' >&2; exit 1; }
[ -f dist-web/index.html ] || { echo 'dist-web/ is missing: run npm run web:build first.' >&2; exit 1; }

stage="dist-hub/lamp-hub"
rm -rf dist-hub
mkdir -p "$stage"
cp hub/dist/lamp-hub.mjs "$stage/"
cp -R dist-web "$stage/web"
cp "hub/Start Lamp Hub.command" "$stage/"
chmod +x "$stage/Start Lamp Hub.command"
cp hub/README.md "$stage/README.md"

(cd "$stage" && zip -qr -X ../lamp-hub.zip .)
rm -rf "$stage"
echo "Made dist-hub/lamp-hub.zip"
