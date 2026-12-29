#!/bin/bash
# Richtet den Pi für das Stellwerk ein – als root auf dem Pi (DietPi oder Raspberry Pi OS):
#   sudo bash pi-einrichten.sh --nur-lesen   # can0 nur hörend: der HAT kann physisch nichts senden (zum Beobachten)
#   sudo bash pi-einrichten.sh --senden      # can0 normal: der Pi darf schalten
#   … --alt-hat                              # zusätzlich angeben für das ältere Waveshare 2-CH CAN HAT (ohne +)
#
# 1. config.txt: die beiden MCP2515 (16-MHz-Quarz) des Waveshare 2-CH CAN HAT+ – SPI1, CS GPIO 17/16, INT 22/13 –
#    bzw. des älteren 2-CH CAN HAT – SPI0, CS GPIO 8/7, INT 23/25. Ein früherer Eintrag wird ersetzt.
# 2. can0 mit 250 kbit/s (Märklin-CAN) bei jedem Start hochfahren – ifupdown (DietPi) oder systemd-networkd
# 3. can-utils (candump, cansend) zum Prüfen
# Erneut aufrufen schaltet zwischen --nur-lesen und --senden um. Nach der ersten Einrichtung einmal neu starten.
# Docker installiert das Skript nicht (DietPi: dietpi-software → Docker, Docker Compose).
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Bitte als root starten: sudo bash $0 --nur-lesen | --senden"; exit 1; }
NUR_LESEN=""
ALT_HAT=0
for arg in "$@"; do
  case "$arg" in
    --nur-lesen) NUR_LESEN=1 ;;
    --senden)    NUR_LESEN=0 ;;
    --alt-hat)   ALT_HAT=1 ;;
    *) echo "Unbekannt: $arg"; NUR_LESEN="" ;;
  esac
done
[ -n "$NUR_LESEN" ] || { echo "Aufruf: sudo bash $0 --nur-lesen | --senden [--alt-hat]"; exit 1; }
# listen-only immer ausdrücklich setzen – weglassen lässt den alten Zustand stehen
HOEREN=" listen-only off"
ART="sendet normal"
if [ "$NUR_LESEN" -eq 1 ]; then HOEREN=" listen-only on"; ART="nur hörend (listen-only)"; fi

NEUSTART=0
MARKE="# Stellwerk: Waveshare 2-CH CAN HAT"

# ---------------------------------------------------------------- 1. config.txt
CONFIG=""
for k in /boot/firmware/config.txt /boot/config.txt; do
  if [ -f "$k" ]; then CONFIG="$k"; break; fi
done
[ -n "$CONFIG" ] || { echo "config.txt nicht gefunden (/boot/firmware oder /boot)"; exit 1; }

if [ "$ALT_HAT" -eq 1 ]; then
  BLOCK="$MARKE (ohne +, isoliert, 2 × MCP2515, 16 MHz, SPI0) – CAN_0: CS GPIO 8, INT 23 · CAN_1: CS GPIO 7, INT 25
dtparam=spi=on
dtoverlay=mcp2515-can0,oscillator=16000000,interrupt=23
dtoverlay=mcp2515-can1,oscillator=16000000,interrupt=25
# Stellwerk: Ende"
else
  BLOCK="$MARKE+ (isoliert, 2 × MCP2515, 16 MHz, SPI1) – CAN_0: CS GPIO 17, INT 22 · CAN_1: CS GPIO 16, INT 13
dtparam=spi=on
dtoverlay=spi1-3cs
# CAN_1 zuerst: der Kernel nummeriert in umgekehrter Reihenfolge, so wird die Klemme CAN_0 zu can0
dtoverlay=mcp2515,spi1-2,oscillator=16000000,interrupt=13
dtoverlay=mcp2515,spi1-1,oscillator=16000000,interrupt=22
# Stellwerk: Ende"
fi
if grep -qxF "$(printf '%s' "$BLOCK" | head -1)" "$CONFIG" && \
   [ "$(sed -n "/^$MARKE/,/^# Stellwerk: Ende\$/p" "$CONFIG")" = "$BLOCK" ]; then
  echo "✓ $CONFIG: CAN-HAT schon eingetragen"
else
  [ -f "$CONFIG.vor-stellwerk" ] || cp "$CONFIG" "$CONFIG.vor-stellwerk"
  # früheren Stellwerk-Eintrag entfernen (mit Endmarke, oder der erste Stand ohne Endmarke)
  if grep -qxF "# Stellwerk: Ende" "$CONFIG"; then
    sed -i -e "/^$MARKE/,/^# Stellwerk: Ende\$/d" "$CONFIG"
  else
    sed -i -e "/^$MARKE/d" -e '/^dtoverlay=mcp2515-can[01],oscillator=16000000,interrupt=2[35]$/d' "$CONFIG"
  fi
  printf '\n%s\n' "$BLOCK" >> "$CONFIG"
  echo "✓ $CONFIG: CAN-HAT eingetragen (Sicherung: $CONFIG.vor-stellwerk)"
  NEUSTART=1
fi

# ---------------------------------------------------------------- 2. can0 mit 250 kbit/s
if [ -d /etc/network/interfaces.d ] && ! systemctl is-enabled --quiet systemd-networkd 2>/dev/null; then
  DATEI=/etc/network/interfaces.d/stellwerk-can
  {
    echo "# Stellwerk: CAN-Bus zur Märklin-Gleisbox, 250 kbit/s, $ART; nach Bus-off nach 100 ms neu starten"
    echo "allow-hotplug can0"
    echo "iface can0 inet manual"
    echo "    pre-up ip link set \$IFACE type can bitrate 250000 restart-ms 100$HOEREN"
    echo "    up ip link set \$IFACE up"
    echo "    down ip link set \$IFACE down"
  } > "$DATEI"
  echo "✓ $DATEI (ifupdown, $ART)"
  if ! grep -qE '^\s*source(-directory)?\s+(/etc/network/)?interfaces\.d' /etc/network/interfaces 2>/dev/null; then
    echo "! /etc/network/interfaces liest interfaces.d nicht ein – Zeile ergänzen: source /etc/network/interfaces.d/*"
  fi
elif systemctl is-enabled --quiet systemd-networkd 2>/dev/null; then
  DATEI=/etc/systemd/network/80-stellwerk-can.network
  {
    echo "# Stellwerk: CAN-Bus zur Märklin-Gleisbox, $ART"
    echo "[Match]"
    echo "Name=can0"
    echo
    echo "[CAN]"
    echo "BitRate=250K"
    echo "RestartSec=100ms"
    if [ "$NUR_LESEN" -eq 1 ]; then echo "ListenOnly=yes"; fi
  } > "$DATEI"
  echo "✓ $DATEI (systemd-networkd, $ART)"
else
  echo "! Weder ifupdown noch systemd-networkd gefunden – can0 von Hand hochfahren:"
  echo "  ip link set can0 up type can bitrate 250000 restart-ms 100$HOEREN"
fi

# Gibt es can0 schon (Overlay war schon aktiv)? Dann gleich passend (neu) hochfahren.
if ip link show can0 >/dev/null 2>&1; then
  ip link set can0 down
  ip link set can0 type can bitrate 250000 restart-ms 100$HOEREN
  ip link set can0 up
  echo "✓ can0 hochgefahren ($ART)"
fi

# ---------------------------------------------------------------- 3. Werkzeuge
if ! command -v candump >/dev/null; then
  DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq can-utils && echo "✓ can-utils installiert"
fi

# ---------------------------------------------------------------- Zusammenfassung
echo
command -v docker >/dev/null || echo "! Docker fehlt – DietPi: dietpi-software → Docker und Docker Compose installieren"
if [ "$NEUSTART" -eq 1 ]; then
  echo "→ Jetzt neu starten (reboot). Danach prüfen:"
else
  echo "→ Prüfen:"
fi
echo "   dmesg | grep -i mcp251      # „MCP2515 successfully initialized“ für can0 und can1"
echo "   ip -details link show can0  # state UP, bitrate 250000$([ "$NUR_LESEN" -eq 1 ] && echo ", LISTEN-ONLY")"
echo "   candump -tA can0            # an der MS2 eine Weiche schalten → Zeilen mit 0016…"
