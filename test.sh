#!/bin/sh
# Alle Tests, nebeneinander.  ./test.sh [python] [stellwerk] [planer]
cd "$(dirname "$0")" || exit 1
P=${PYTHON:-python3}; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
lauf() { n=$1; shift; ( if "$@" >"$T/$n.log" 2>&1; then echo "ok      $n"; else echo "FEHLER  $n"; tail -40 "$T/$n.log"; touch "$T/fehler"; fi ) & }
in_ordner() { cd "$1" && shift && "$@"; }
for teil in ${*:-python stellwerk planer}; do
  case "$teil" in
    python)
      lauf suite-alles "$P" -m unittest tests.test_alles
      for d in tests/*/; do                      # je Ordner eine Spur, sonst dauert es fast eine Minute
        d=${d%/}; ls "$d"/test_*.py >/dev/null 2>&1 && lauf "suite-${d#tests/}" "$P" -m unittest discover -s "$d" -t .
      done
      lauf ms2 in_ordner ms2 "$P" -m unittest discover -s tests -t . ;;
    stellwerk)
      lauf stellwerk-dienst in_ordner stellwerk "$P" -m unittest discover -s dienst/test -t dienst
      lauf stellwerk-netz in_ordner stellwerk/pi "$P" -m unittest discover -s test -t .
      lauf stellwerk-logik in_ordner stellwerk sh -c 'node --test app/test/*.test.js' ;;
    planer)
      if [ -d gleisplan/planer/node_modules ]; then lauf planer in_ordner gleisplan/planer npm test
      else echo "planer: übersprungen, erst 'npm ci' in gleisplan/planer"; fi ;;
    *) echo "Unbekannt: $teil"; exit 1 ;;
  esac
done
wait
[ ! -e "$T/fehler" ]
