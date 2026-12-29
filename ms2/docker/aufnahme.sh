#!/bin/sh
# Geführte Aufnahme mit zwei MS2, auf dem Pi. Sendet nie: can0 steht dabei auf listen-only.
# Mit --dritte steckt der Pi als dritte MS2 am Bus und stellt nach Rückfrage Leseanfragen (siehe ms2suite/dritte.py).
# Hält Stellwerk/Suite so lange an und stellt am Ende alles zurück, auch nach Strg-C oder abgerissener Verbindung.
set -u
CAN=can0
HIER=$(cd "$(dirname "$0")/.." && pwd)
[ "$(id -u)" = 0 ] || exec sudo "$0" "$@"
PROGRAMM=aufnahme; NUR_HOEREN=on
if [ "${1:-}" = --dritte ]; then shift; PROGRAMM=dritte; NUR_HOEREN=off; fi

for p in candump python3 ip docker; do
  command -v "$p" >/dev/null || { echo "$p fehlt auf diesem Pi." >&2; exit 1; }
done
VORHER=$(ip -details link show "$CAN" 2>/dev/null) || { echo "$CAN gibt es nicht." >&2; exit 1; }
SPERRE=${MS2_SPERRE:-/run/ms2-aufnahme}
mkdir "$SPERRE" 2>/dev/null || { echo "Es läuft schon eine Aufnahme (sonst: sudo rmdir $SPERRE)." >&2; exit 1; }

case "$VORHER" in *LISTEN-ONLY*) LAUSCHEN=on ;; *) LAUSCHEN=off ;; esac
DIENSTE=$(docker ps --format '{{.Names}}' | grep -E '^(stellwerk|suite)-' | sort)
TAKT=/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor
TAKT_VORHER=$(cat "$TAKT" 2>/dev/null)

can_stellen() {   # on = nur zuhören
  ip link set "$CAN" down && ip link set "$CAN" type can bitrate 250000 restart-ms 100 listen-only "$1" && ip link set "$CAN" up
}
aufraeumen() {
  trap '' HUP INT TERM; trap - EXIT
  echo; echo "Stelle den Pi zurück …"
  can_stellen "$LAUSCHEN" || echo "ACHTUNG: $CAN ließ sich nicht zurückstellen. Den Pi einmal neu starten." >&2
  [ -n "$TAKT_VORHER" ] && echo "$TAKT_VORHER" > "$TAKT"
  for d in $DIENSTE; do docker start "$d" >/dev/null && echo "  $d läuft wieder"; done
  rmdir "$SPERRE"
}
trap aufraeumen EXIT
trap 'exit 130' HUP INT TERM

echo "Halte an: ${DIENSTE:-nichts}"
for d in $DIENSTE; do docker stop "$d" >/dev/null || exit 1; done
can_stellen "$NUR_HOEREN" || exit 1
case "$NUR_HOEREN $(ip -details link show "$CAN")" in
  "on "*LISTEN-ONLY*) echo "$CAN hört nur zu und kann nicht senden." ;;
  "on "*) echo "$CAN ist nicht auf listen-only – Abbruch." >&2; exit 1 ;;
  *) echo "$CAN kann senden. Das Programm fragt vor jeder Stufe." ;;
esac
[ -n "$TAKT_VORHER" ] && echo performance > "$TAKT"        # voller Takt, damit weniger Rahmen verloren gehen

cd "$HIER" && sudo -u "${SUDO_USER:-root}" python3 -B -m "ms2suite.$PROGRAMM" "$@"
