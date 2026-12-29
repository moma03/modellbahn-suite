#!/bin/sh
# Startet die Aufnahme auf dem Pi und legt alle Mitschnitte danach auf diesem Rechner ab (daten/aufnahmen/, nie im Repo).
#   docker/aufnahme-vom-mac.sh [--dritte]        PI=benutzer@adresse, falls der Pi anders heißt
set -u
PI=${PI:-dietpi@stellwerk.local}
HIER=$(cd "$(dirname "$0")/.." && pwd)
S="$(mktemp -d)/s"
ssh -t -o ControlMaster=auto -o ControlPath="$S" -o ControlPersist=60 ${SSH_OPTIONEN:-} "$PI" "~/ms2-aufnahme/docker/aufnahme.sh ${1:-}"
mkdir -p "$HIER/daten/aufnahmen"
if ssh -o ControlPath="$S" ${SSH_OPTIONEN:-} "$PI" 'cd ~/ms2-aufnahme/daten/aufnahmen && tar cf - *.log' | tar xkf - -C "$HIER/daten/aufnahmen" 2>/dev/null; then :; fi
ssh -o ControlPath="$S" -O exit "$PI" 2>/dev/null
echo "Hier gespeichert: $HIER/daten/aufnahmen"; ls -l "$HIER/daten/aufnahmen"
