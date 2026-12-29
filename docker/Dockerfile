# Die Suite in einem Image für bahn, melder und hub. Nur Python-Standardbibliothek; Pi 2B (arm/v7), arm64, amd64.
# Gebaut aus dem Hauptordner des Projekts (auf dem Pi ~/suite):
#   docker compose -f docker/compose.yaml build hub
# Welche Module im Image sind, entscheidet, was im Bau-Ordner liegt (Dockerfile.dockerignore, auf-den-pi.sh).
FROM python:3.13-slim-trixie

ARG MIT_NODE=1
ARG MIT_POPPLER=1

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HUB_HOST=0.0.0.0 \
    HUB_DATEN=/daten

# nodejs: Stellwerkslogik des Stellwerks. poppler-utils (pdftotext): Anleitungen lesen im Betriebswerk.
RUN PAKETE="" \
 && if [ "$MIT_NODE" = 1 ]; then PAKETE="$PAKETE nodejs"; fi \
 && if [ "$MIT_POPPLER" = 1 ]; then PAKETE="$PAKETE poppler-utils"; fi \
 && if [ -n "$PAKETE" ]; then apt-get update && apt-get install -y --no-install-recommends $PAKETE && rm -rf /var/lib/apt/lists/*; fi \
 && useradd --system --uid 1000 --home-dir /app --shell /usr/sbin/nologin suite \
 && mkdir -p /daten \
 && chown suite /daten

# Die Ordner bleiben wie im Repo, damit der Hub seine Module an den gewohnten Stellen findet
COPY . /app
WORKDIR /app

USER suite
VOLUME /daten
# Hub (HTTP) 8080 · Bahn-Protokoll 7171 nur auf 127.0.0.1
EXPOSE 8080
CMD ["python", "-m", "hub"]
