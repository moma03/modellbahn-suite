#!/bin/bash
# Richtet stellwerk-netz auf dem Pi ein – als root auf dem Pi (DietPi, Debian 13):
#   sudo bash netz-einrichten.sh              # installieren bzw. aktualisieren (beliebig oft aufrufbar)
#   sudo bash netz-einrichten.sh --entfernen  # Dienst und Programmdateien entfernen (Einstellungen bleiben)
#
# Vorher den ganzen Ordner pi/ auf den Pi kopieren; dieses Skript liegt darin neben dem Ordner netz/.
#
# 1. Pakete: python3, hostapd, dnsmasq-base (nur das Programm, kein Dienst), avahi-daemon, iw, wpasupplicant
# 2. DietPi sperrt WLAN-Module (cfg80211) – die Sperre wird aufgehoben, damit ein USB-Adapter funktioniert
# 3. avahi: der Pi heißt im Netz stellwerk.local, aber nicht auf docker0
# 4. Programm nach /opt/stellwerk-netz, systemd-Dienst stellwerk-netz
# Die Netzwerkverbindung (auch die SSH-Sitzung über eth0) wird nicht angefasst: kein ifdown, kein Neustart des Netzes.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Bitte als root starten: sudo bash $0 [--entfernen]"; exit 1; }
HIER="$(cd "$(dirname "$0")" && pwd)"
ZIEL=/opt/stellwerk-netz
DIENST=stellwerk-netz
EINSTELLUNGEN=/etc/stellwerk/netz.json

case "${1:-}" in
  "") ;;
  --entfernen)
    systemctl disable --now "$DIENST" 2>/dev/null || true
    rm -f "/etc/systemd/system/$DIENST.service"
    systemctl daemon-reload
    rm -rf "$ZIEL"
    echo "stellwerk-netz entfernt. Einstellungen ($EINSTELLUNGEN), Pakete und die Datei in /etc/network/interfaces.d bleiben."
    exit 0 ;;
  *) echo "Aufruf: sudo bash $0 [--entfernen]"; exit 1 ;;
esac

[ -f "$HIER/netz/__main__.py" ] || { echo "Ordner netz/ neben diesem Skript fehlt ($HIER/netz)."; exit 1; }

# ---------------------------------------------------------------- 1. Pakete
echo "== Pakete"
# apt darf hostapd & Co. nicht sofort starten (hostapd würde das WLAN belegen)
POLICY=/usr/sbin/policy-rc.d
POLICY_ALT=""
if [ -e "$POLICY" ]; then POLICY_ALT="$(mktemp)"; cp -p "$POLICY" "$POLICY_ALT"; fi
printf '#!/bin/sh\nexit 101\n' > "$POLICY"; chmod 755 "$POLICY"
wiederherstellen() {
  if [ -n "$POLICY_ALT" ]; then mv -f "$POLICY_ALT" "$POLICY"; else rm -f "$POLICY"; fi
}
trap wiederherstellen EXIT
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3 hostapd dnsmasq-base avahi-daemon iw wpasupplicant wireless-regdb isc-dhcp-client
wiederherstellen; trap - EXIT
# hostapd ist als Dienst nicht gewollt – der Hotspot wird von stellwerk-netz gestartet
systemctl disable --now hostapd 2>/dev/null || true
systemctl mask hostapd 2>/dev/null || true
if systemctl cat dnsmasq.service >/dev/null 2>&1; then
  systemctl disable --now dnsmasq 2>/dev/null || true
fi

# ---------------------------------------------------------------- 2. WLAN-Module freigeben
echo "== WLAN-Module"
SPERRE=/etc/modprobe.d/dietpi-disable_wifi.conf
if [ -x /boot/dietpi/func/dietpi-set_hardware ]; then
  /boot/dietpi/func/dietpi-set_hardware wifimodules enable || echo "  Hinweis: dietpi-set_hardware meldete einen Fehler"
fi
rm -f "$SPERRE"
if [ -e "$SPERRE" ]; then echo "  FEHLER: $SPERRE lässt sich nicht entfernen"; exit 1; fi
modprobe cfg80211 2>/dev/null || echo "  (cfg80211 wird erst nach einem Neustart oder beim Einstecken des Adapters geladen)"

# ---------------------------------------------------------------- 3. avahi
echo "== avahi (stellwerk.local)"
AVAHI=/etc/avahi/avahi-daemon.conf
setze_ini() {   # Datei Abschnitt Schlüssel Wert – ersetzt auch eine auskommentierte Zeile
  local datei=$1 abschnitt=$2 schluessel=$3 wert=$4
  awk -v sec="[$abschnitt]" -v key="$schluessel" -v val="$wert" '
    function neu() { print key "=" val; fertig = 1 }
    /^\[/ { if (drin && !fertig) neu(); drin = ($0 == sec); if (drin) gesehen = 1 }
    drin && $0 ~ ("^#?[ \t]*" key "[ \t]*=") { if (!fertig) neu(); next }
    { print }
    END { if (drin && !fertig) neu(); if (!gesehen) { print sec; neu() } }' "$datei" > "$datei.neu"
  cat "$datei.neu" > "$datei"; rm -f "$datei.neu"
}
setze_ini "$AVAHI" server host-name stellwerk
setze_ini "$AVAHI" server deny-interfaces docker0
# Nur IPv4 ansagen: die Dienste hören nur dort, und eine fe80-Adresse, die der Router in andere Netze weiterreicht, führt ins Leere
setze_ini "$AVAHI" server use-ipv6 no
setze_ini "$AVAHI" publish publish-aaaa-on-ipv4 no
systemctl enable avahi-daemon >/dev/null 2>&1 || true
systemctl restart avahi-daemon

# ---------------------------------------------------------------- 4. Programm und Dienst
echo "== Programm nach $ZIEL"
mkdir -p "$ZIEL" /etc/stellwerk
rm -rf "$ZIEL/netz"
cp -r "$HIER/netz" "$ZIEL/netz"
find "$ZIEL" -name __pycache__ -type d -prune -exec rm -rf {} + 2>/dev/null || true
cp "$HIER/netz/stellwerk-netz.service" "/etc/systemd/system/$DIENST.service"
# DietPis eigener WLAN-Wächter würde dazwischenfunken
if systemctl list-unit-files 2>/dev/null | grep -q '^dietpi-wifi-monitor'; then
  systemctl disable --now dietpi-wifi-monitor 2>/dev/null || true
fi
systemctl daemon-reload
systemctl enable "$DIENST" >/dev/null 2>&1
systemctl restart "$DIENST"

# ---------------------------------------------------------------- Zusammenfassung
echo "== Stand"
sleep 3
systemctl is-active "$DIENST" || { journalctl -u "$DIENST" -n 20 --no-pager; exit 1; }
if [ -f "$EINSTELLUNGEN" ]; then
  python3 - "$EINSTELLUNGEN" <<'PY'
import json, sys
h = json.load(open(sys.argv[1]))["hotspot"]
print(f"Hotspot: Name \"{h['ssid']}\", Passwort \"{h['passwort']}\" (steht auch in {sys.argv[1]})")
PY
fi
if iw dev 2>/dev/null | grep -q Interface; then echo "WLAN-Adapter: vorhanden"; else echo "WLAN-Adapter: keiner gefunden (Hotspot und WLAN gehen erst mit Adapter)"; fi
ADRESSE="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo "Einstellungsseite: http://stellwerk.local/netz  oder  http://${ADRESSE:-<Adresse des Pi>}/netz"
echo "Im Notfall (Hotspot): WLAN \"Stellwerk\" wählen, dann öffnet sich die Seite von selbst oder unter http://10.60.60.1/netz"
