#!/bin/bash
# Double-click to start the Lamp Studio hub. Close this window (or press Ctrl+C) to stop it.
#
# On a Mac, AirDrop/Handoff (the awdl0 interface) leaves ~85 ms holes in Wi-Fi every ~1.5 s, which
# show as hitches on the lamp. While the hub runs it is turned off (sudo ifconfig awdl0 down), and
# turned back on when the hub stops. macOS may bring it back when AirDrop is used, so it is checked
# every 30 s (only with the sudo login still cached; that check also keeps it cached for the up).
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo 'Node is needed. Install it from nodejs.org (LTS), then double-click this again.'
  read -r -p 'Press Enter to close.' _
  exit 1
fi

awdl_off=0
keeper=''

awdl_up() {
  ifconfig awdl0 2>/dev/null | grep -Eq 'flags=[0-9a-fA-F]+<UP[,>]'
}

restore_awdl() {
  if [ -n "$keeper" ]; then
    kill "$keeper" 2>/dev/null
    keeper=''
  fi
  if [ "$awdl_off" = 1 ]; then
    sudo -n ifconfig awdl0 up 2>/dev/null
    awdl_off=0
  fi
}

if [ "$(uname -s)" = Darwin ] && awdl_up; then
  echo "Turning off AirDrop's Wi-Fi scanning while the hub runs, so the lamp stays smooth. Your Mac password may be asked once."
  if sudo -v && sudo -n ifconfig awdl0 down; then
    awdl_off=1
    trap restore_awdl EXIT
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    (
      while sleep 30; do
        sudo -n -v 2>/dev/null || exit 0
        if awdl_up; then sudo -n ifconfig awdl0 down 2>/dev/null; fi
      done
    ) &
    keeper=$!
  else
    echo "AirDrop's Wi-Fi scanning stays on, so the lamp may stutter on this Mac's Wi-Fi."
  fi
fi

node lamp-hub.mjs "$@"
status=$?
exit "$status"
