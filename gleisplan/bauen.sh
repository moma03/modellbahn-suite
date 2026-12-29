#!/bin/sh
# Baut den Planer aus planer/ nach web/ (wird eingecheckt, damit niemand Node.js braucht).
set -eu
cd "$(dirname "$0")"
command -v npm >/dev/null || { echo "npm fehlt – Node.js installieren."; exit 1; }
[ -d planer/node_modules ] || (cd planer && npm ci)
(cd planer && npx tsc --noEmit && npx vite build --base=./ --outDir ../web --emptyOutDir)
[ -f web/index.html ] || { echo "Build fehlgeschlagen: web/index.html fehlt"; exit 1; }
"${PYTHON:-python3}" quellstand.py --merken
echo "→ gleisplan/web ($(du -sh web | cut -f1))"
