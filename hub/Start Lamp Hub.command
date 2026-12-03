#!/bin/bash
# Double-click to start the Lamp Studio hub. Close this window (or press Ctrl+C) to stop it.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo 'Node is needed. Install it from nodejs.org (LTS), then double-click this again.'
  read -r -p 'Press Enter to close.' _
  exit 1
fi
node lamp-hub.mjs "$@"
