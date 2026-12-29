"""Der Gleisplan als Modul des Hubs (Vertrag: VERTRAG.md, Abschnitt „Gleisplan“).

  GET  ./…                  der gebaute Planer (web/, gebaut mit bauen.sh)
  GET  api/info             {name, version, ablage: "stellwerk" | "eigen" | "startet", stellwerk: bool}
  GET  api/gleisplan        Gleisplan (.omrp), Kopfzeilen X-Stand, X-Name; sonst 404
  GET  api/gleisplan/eigen  der Plan der eigenen Ablage, auch wenn das Stellwerk läuft (Angebot zum Übernehmen); sonst 404
  PUT  api/gleisplan        speichern (X-Name, X-Stand; X-Stand 0 = „es gab noch keinen“) → {"stand"}, 409 bei anderem Stand

Läuft das Stellwerk, leiten beide api/gleisplan mit 307 dorthin. Der Planer schickt beim Speichern in X-Ablage mit,
woher sein Stand kommt; hat die Ablage inzwischen gewechselt, gibt es 409 statt eines Überschreibens.
"""
from __future__ import annotations

import logging
import time
from pathlib import Path
from urllib.parse import quote, unquote

from gemeinsam import statisch, web
from gemeinsam.modul import Kontext, Modul, Seite
from gemeinsam.omrp import MAX_GLEISPLAN, Konflikt

from .ablage import Ablage

log = logging.getLogger("gleisplan")

VERSION = "1"
HTML = "text/html; charset=utf-8"
NICHT_GEBAUT = ('<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                '<title>Gleisplaner</title><p>Der Gleisplaner ist nicht gebaut: <code>gleisplan/bauen.sh</code> ausführen.</p>').encode()
NICHT_GEFUNDEN = ('<!doctype html><meta charset="utf-8"><title>Nicht gefunden</title><p>Diese Datei gibt es im Gleisplaner '
                  'nicht. <a href="/gleisplan/">Zum Gleisplaner</a></p>').encode()


def modul(kontext: Kontext, *, uhr=time.time) -> Modul:
    ordner = Path(__file__).resolve().parent / "web"
    ablage = Ablage(kontext.daten, uhr)
    app = _app(kontext, ablage, ordner)
    m = Modul("gleisplan", "Gleisplan", app, [Seite("plan", "Gleisplan", "", "gleise")], symbol="gleise",
              sichern=ablage.sichern, wiederherstellen=ablage.wiederherstellen)
    m.ablage = ablage                            # für Tests
    return m


def _app(kontext: Kontext, ablage: Ablage, ordner: Path) -> web.App:
    def wo() -> str:
        if kontext.nachbar("stellwerk"):
            return "stellwerk"
        # ein Stellwerk, das noch lädt, hat den Plan: so lange nirgends anders hinschreiben
        return "startet" if kontext.laedt("stellwerk") else "eigen"

    def info(anfrage):
        ablageort = wo()
        return {"name": "gleisplan", "version": VERSION, "ablage": ablageort,
                "stellwerk": ablageort == "stellwerk"}

    app = web.App("gleisplan", "Gleisplan", version=VERSION, info=info)

    def stellwerk_oder_hier():
        ablageort = wo()
        if ablageort == "startet":
            raise web.Fehler(503, "Das Stellwerk startet noch, es hat den Gleisplan.")
        return web.Antwort(307, None, {"Location": "/stellwerk/api/gleisplan"}) if ablageort == "stellwerk" else None

    def falsche_ablage(anfrage):
        von = anfrage.kopf.get("X-Ablage")
        if von and von != wo() and anfrage.kopf.get("X-Stand") is not None:
            return web.Antwort(409, {"fehler": "Der Gleisplan liegt inzwischen woanders (Stellwerk ein- oder "
                                               "ausgeschaltet)."})
        return None

    @app.route("GET", "/api/gleisplan")
    def lesen(anfrage):
        if antwort := stellwerk_oder_hier():
            return antwort
        return eigene(anfrage)

    @app.route("GET", "/api/gleisplan/eigen")
    def eigene(anfrage):
        try:
            gespeichert = ablage.lies()
        except OSError as fehler:
            raise web.Fehler(500, f"Der Gleisplan ist nicht lesbar ({fehler}).") from None
        if gespeichert is None:
            raise web.Fehler(404, "noch kein Gleisplan gespeichert")
        roh, name, stand = gespeichert
        name = quote(name, safe="")
        return web.Antwort(200, roh, {"Content-Type": "application/zip", "X-Stand": str(stand), "X-Name": name,
                                      "Content-Disposition": f"attachment; filename*=UTF-8''{name}.omrp"})

    # jeder_typ wie beim Stellwerk: der Planer schickt "application/zip"; Host und Origin werden weiter geprüft
    @app.route("PUT", "/api/gleisplan", jeder_typ=True)
    def speichern(anfrage):
        roh = anfrage.lesen(MAX_GLEISPLAN)       # auch vor 307 und 409: sonst bricht die Verbindung beim Senden ab
        if antwort := falsche_ablage(anfrage):
            return antwort
        if antwort := stellwerk_oder_hier():
            return antwort
        basis = None
        if anfrage.kopf.get("X-Stand") is not None:
            try:
                basis = int(anfrage.kopf["X-Stand"])
            except ValueError:
                raise web.Fehler(400, "X-Stand ist keine Zahl") from None
        try:
            stand = ablage.speichere(roh, unquote(anfrage.kopf.get("X-Name") or "", errors="replace"), basis)
        except Konflikt as k:
            return web.Antwort(409, {"fehler": "Es gibt einen neueren Gleisplan.", "stand": k.stand})
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        except OSError as fehler:
            raise web.Fehler(500, f"Der Gleisplan konnte nicht gespeichert werden ({fehler}).") from None
        return {"stand": stand}

    def datei(anfrage):
        if not (ordner / "index.html").is_file():
            return web.Antwort(404, NICHT_GEBAUT, {"Content-Type": HTML})
        ziel = statisch.aufloesen(ordner, anfrage.pfad)
        if ziel is None:
            return web.Antwort(404, NICHT_GEFUNDEN, {"Content-Type": HTML})
        teile = ziel.relative_to(ordner.resolve()).parts
        return statisch.fest(app, anfrage, ziel, statisch.UNVERAENDERLICH if teile[:1] == ("assets",) else "no-cache")

    app.route("GET", "/")(datei)
    app.route("GET", "/*")(datei)
    return app
