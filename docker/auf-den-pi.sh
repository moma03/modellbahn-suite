#!/bin/bash
# Kopiert die Suite auf den Pi und startet sie dort mit Docker Compose (gebaut wird auf dem Pi).
#   docker/auf-den-pi.sh dietpi@<pi>                        → alle vorhandenen Module, Ordner ~/suite
#   docker/auf-den-pi.sh dietpi@<pi> stellwerk fahrpult     → nur diese Module
#   --nur-bauen          kopieren und bauen, nichts starten
#   --trocken            nur zeigen, was geschehen würde (keine Verbindung)
#   --gateway-abloesen   die alten Container des Stellwerks anhalten (nichts wird gelöscht)
#   --netz               danach pi/netz-einrichten.sh des Stellwerks ausführen (Netzwerkdienst, Hotspot)
#   --ordner name        anderer Ordner auf dem Pi
# Eine docker/.env auf dem Pi bleibt erhalten. Die Daten liegen im Volume suite_daten, nicht im Ordner.
set -euo pipefail

aufruf() { echo "Aufruf: $0 [--nur-bauen] [--trocken] [--gateway-abloesen] [--netz] [--ordner name] benutzer@pi [stellwerk fahrpult betriebswerk gleisplan ms2]"; exit "${1:-1}"; }

BAUEN_NUR=0; TROCKEN=0; ABLOESEN=0; NETZ=0; ORDNER=suite; ZIEL=; MODULE=()
while [ $# -gt 0 ]; do
  case "$1" in
    --nur-bauen) BAUEN_NUR=1 ;;
    --trocken) TROCKEN=1 ;;
    --gateway-abloesen) ABLOESEN=1 ;;
    --netz) NETZ=1 ;;
    --ordner) ORDNER=${2:?"--ordner braucht einen Namen"}; shift ;;
    -h|--help) aufruf 0 ;;
    -*) aufruf ;;
    stellwerk|fahrpult|betriebswerk|gleisplan|ms2) MODULE+=("$1") ;;
    *) [ -z "$ZIEL" ] || aufruf; ZIEL=$1 ;;
  esac
  shift
done
[ -n "$ZIEL" ] || aufruf
case "$ORDNER" in ''|*[!A-Za-z0-9._-]*|.|..) echo "Ordnername: nur Buchstaben, Ziffern, . _ -"; exit 1 ;; esac

cd "$(dirname "$0")/.."              # Hauptordner des Projekts

modul_datei() {
  case "$1" in
    stellwerk) echo stellwerk/dienst/stellwerk/modul.py ;;
    fahrpult) echo fahrpult/modul.py ;;
    betriebswerk) echo betriebswerk/modul.py ;;
    gleisplan) echo gleisplan/modul.py ;;
    ms2) echo ms2/ms2suite/modul.py ;;
  esac
}
if [ ${#MODULE[@]} -eq 0 ]; then
  for m in stellwerk fahrpult betriebswerk gleisplan ms2; do
    if [ -f "$(modul_datei $m)" ]; then MODULE+=("$m"); else echo "Hinweis: Modul $m gibt es hier noch nicht."; fi
  done
else
  for m in "${MODULE[@]}"; do [ -f "$(modul_datei "$m")" ] || { echo "Modul $m fehlt: $(modul_datei "$m")"; exit 1; }; done
fi

TEILE=(gemeinsam hub docker)
MIT_NODE=0; MIT_POPPLER=0
for m in ${MODULE[@]+"${MODULE[@]}"}; do
  case "$m" in
    stellwerk)
      MIT_NODE=1
      S=stellwerk
      [ -f $S/index.html ] && [ -f $S/Stelltisch.html ] || { echo "Seiten des Stellwerks fehlen – erst python3 app/baue.py in $S"; exit 1; }
      for t in dienst/stellwerk index.html Stelltisch.html Stelltisch-Editor.html Hilfe.html Einstellungen.html kacheln.js app hilfe pi; do
        [ -e "$S/$t" ] && TEILE+=("$S/$t")
      done ;;
    fahrpult) TEILE+=(fahrpult) ;;
    gleisplan)
      [ -f gleisplan/web/index.html ] || { echo "Der Gleisplaner ist nicht gebaut – erst gleisplan/bauen.sh"; exit 1; }
      TEILE+=(gleisplan/__init__.py gleisplan/ablage.py gleisplan/modul.py gleisplan/web) ;;
    betriebswerk) MIT_POPPLER=1; TEILE+=(betriebswerk) ;;
    ms2) TEILE+=(ms2/ms2suite) ;;
  esac
done

# Läuft auf dem Pi, im Ordner der Suite
FERN=$(cat <<FERNENDE
set -e
D=docker; docker info >/dev/null 2>&1 || D='sudo docker'
C="\$D compose -f docker/compose.yaml"
\$C build --build-arg MIT_NODE=$MIT_NODE --build-arg MIT_POPPLER=$MIT_POPPLER hub
ALT=\$(\$D ps --format '{{.Names}}' | grep -E '^stellwerk-(stelltisch|gw-maerklin|gw-gleismelder)\$' | tr '\n' ' ' || true)
if [ $BAUEN_NUR = 1 ]; then
  \$C config -q
  [ -z "\$ALT" ] || echo "Hinweis: die alten Container laufen noch: \$ALT"
else
  if [ -n "\$ALT" ]; then
    if [ $ABLOESEN = 1 ]; then
      echo "Halte die alten Container an (nicht gelöscht): \$ALT"
      \$D stop \$ALT
    else
      echo "Auf dem Pi läuft noch das alte Stellwerk: \$ALT"
      echo "Die Suite ersetzt es (gleicher Port 8080, gleicher CAN-Bus). Es wurde gebaut, aber nichts gestartet."
      echo "Ablösen: dieses Skript mit --gateway-abloesen aufrufen (hält nur an, löscht nichts)."
      echo "Zurück: \$D start \$ALT"
      exit 3
    fi
  fi
  MELDER=; if [ -e /sys/class/bluetooth/hci0 ] || grep -qs '^MELDER_BUS=' docker/.env; then MELDER=melder; fi
  \$C up -d bahn hub \$MELDER
  \$C --profile melder ps
fi
if \$D volume inspect stellwerk_stellwerk-daten >/dev/null 2>&1; then
  echo
  echo "Daten des alten Stellwerks übernehmen (einmal, das alte Volume wird nur gelesen):"
  echo "  cd ~/$ORDNER && \$C stop hub"
  echo "  \$D run --rm -v stellwerk_stellwerk-daten:/alt:ro -v suite_daten:/daten suite:latest sh -c 'mkdir -p /daten/stellwerk && cp -a /alt/. /daten/stellwerk/'"
  echo "  \$C up -d hub"
fi
FERNENDE
)

# Code-Ordner vorher leeren, damit abgewählte Module und entfernte Dateien verschwinden; docker/.env bleibt.
VORHER="mkdir -p '$ORDNER' && cd '$ORDNER' && rm -rf gemeinsam hub fahrpult betriebswerk stellwerk ms2 gleisplan && tar xzf -"

echo "Module: ${MODULE[*]:-keine}"
if [ $TROCKEN = 1 ]; then
  echo "--- Trockenlauf: nach $ZIEL:~/$ORDNER ginge"
  printf '  %s\n' "${TEILE[@]}"
  echo "--- auf dem Pi beim Auspacken"; echo "  $VORHER"
  echo "--- danach auf dem Pi"; echo "$FERN"
  exit 0
fi

# Eine gemeinsame SSH-Verbindung, die 15 Minuten offen bleibt: viele kurze Verbindungen sperrt der Router.
SSH=(ssh -o ControlMaster=auto -o "ControlPath=$HOME/.ssh/stellwerk-%C" -o ControlPersist=15m -o ConnectTimeout=15 -o ServerAliveInterval=20)

COPYFILE_DISABLE=1 tar czf - --no-xattrs --exclude '__pycache__' --exclude '.DS_Store' --exclude 'docker/.env' "${TEILE[@]}" \
  | "${SSH[@]}" "$ZIEL" "$VORHER"
"${SSH[@]}" "$ZIEL" "cd '$ORDNER' && bash -s" <<<"$FERN"

if [ $NETZ = 1 ]; then
  if [ -f stellwerk/pi/netz-einrichten.sh ]; then
    "${SSH[@]}" "$ZIEL" "cd '$ORDNER/stellwerk' && sudo bash pi/netz-einrichten.sh"
  else
    echo "pi/netz-einrichten.sh gibt es nicht – Netzwerkdienst übersprungen."
  fi
fi

[ $BAUEN_NUR = 1 ] && echo "→ gebaut, nicht gestartet." || echo "→ http://${ZIEL#*@}:8080/ (oder HUB_PORT aus der .env)"
echo "  Logs: ssh $ZIEL 'cd $ORDNER && sudo docker compose -f docker/compose.yaml logs -f'"
