#!/bin/sh
# can0 für die MS2 Helper Suite: ein laufendes can0 bleibt unverändert. Auf dem Pi mit sudo ausführen.
set -eu
CAN="${1:-can0}"
if ! ip link show "$CAN" >/dev/null 2>&1; then
  echo "$CAN gibt es nicht. Zuerst das Overlay der CAN-Platine in config.txt eintragen (siehe README) und neu starten." >&2
  exit 1
fi
if ip link show "$CAN" | grep -q '[<,]UP[,>]'; then
  echo "$CAN läuft schon und bleibt, wie es ist:"
else
  ip link set "$CAN" type can bitrate 250000 restart-ms 100 listen-only off
  ip link set "$CAN" up
  echo "$CAN eingerichtet (250 kbit/s):"
fi
ip -details link show "$CAN"
