#!/bin/bash
# Runs as root (the app starts it through one administrator-password dialog) while Lamp Studio runs.
# AirDrop/Handoff's awdl0 interface leaves ~85 ms holes in Wi-Fi every ~1.5 s, which show as hitches
# on the lamp. This turns awdl0 off, keeps it off (macOS brings it back when AirDrop is used) while
# the app's process ($1) is alive, and turns it back on once the app has quit.
pid="$1"
[ -n "$pid" ] || { echo 'usage: smooth-wifi.sh <app pid>' >&2; exit 2; }
every="${SMOOTH_WIFI_EVERY:-30}"

awdl_up() {
  ifconfig awdl0 2>/dev/null | grep -Eq 'flags=[0-9a-fA-F]+<UP[,>]'
}
alive() {
  ps -p "$pid" >/dev/null 2>&1
}

ifconfig awdl0 down
while alive; do
  sleep "$every"
  if alive && awdl_up; then ifconfig awdl0 down; fi
done
ifconfig awdl0 up
