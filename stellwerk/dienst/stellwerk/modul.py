"""Das Stellwerk als Modul des Hubs: Seiten und Schnittstelle unter /stellwerk/ (Vertrag: VERTRAG.md).

  GET  ./                        Startseite (index.html, sonst der Stelltisch)
  GET  Stelltisch.html · Stelltisch-Editor.html · Hilfe.html · Einstellungen.html · kacheln.js   die Seiten
  GET  planer/…                  alte Lesezeichen: weiter zum Modul Gleisplan (/gleisplan/…)
  GET  api/info                  Version, Anbindung, ob ein Spurplan gespeichert ist
  GET  api/stand                 bekannter Zustand: Zubehör, Gleisspannung, Verbindung
  GET  api/spurplan              gespeicherter Spurplan (Editor-Datei oder reiner Spurplan), sonst 404
  PUT  api/spurplan              Spurplan speichern → Ereignis {"typ": "spurplan"} an alle
  GET  api/gleisplan             Gleisplan (.omrp), Kopfzeilen X-Stand, X-Name; sonst 404
  PUT  api/gleisplan             Gleisplan speichern (Zip mit layout.json; X-Name, X-Stand) → {"stand"}, 409 bei neuerem Stand
  GET  api/anlagen               {aktiv, anlagen: [{id, name, aktiv, geaendert, spurplan, gleisplan, versionen}]}
  POST api/anlagen               neue Anlage {name, vorlage?: id} → {id}       PUT api/anlagen/<id> {name}
  DELETE api/anlagen/<id>        Anlage löschen (nicht die aktive)
  POST api/anlagen/<id>/aktivieren                     laden → Ereignisse anlage, spurplan, gleisplan
  GET  api/anlagen/<id>/versionen                      Versionen, neueste zuerst
  POST api/anlagen/<id>/versionen {kommentar}          jetzigen Stand als Version festhalten
  GET  api/anlagen/<id>/versionen/<nr>/spurplan|gleisplan   Datei einer Version
  POST api/anlagen/<id>/versionen/<nr>/wiederherstellen
  (Spurplan, Gleisplan und Sicherungen gelten für die aktive Anlage; PUT api/spurplan mit X-Kommentar legt danach
   gleich eine Version an.)
  GET  api/sicherungen           frühere Stände von Spurplan und Gleisplan, neueste zuerst
  POST api/sicherungen/<id>/wiederherstellen
  GET  api/komplett              alles in einem Zip      PUT api/komplett   zurückspielen
  GET  api/hilfe                 die Hilfetexte (*.md aus hilfe/)
  GET  api/einstellungen         Einstellungen des Stelltischs (für alle Tablets gleich), sonst {}
  PUT  api/einstellungen         Einstellungen speichern → Ereignis {"typ": "einstellungen", "werte": …} an alle
  POST api/befehl                Befehl (zubehoer, gleisspannung, abfrage)
  GET  api/stellwerk             {modus: "server" | "browser", snap, log, laeuft}
  POST api/taste                 Taste ans Stellwerk im Server: {"gt": "WGT"} oder {"feld": "x,y", "rolle": "wt|zt|rt|glt|eat|buet"}
  POST api/grundstellung         Grundstellung im Stellwerk des Servers
  POST api/stellwerk             {"typ": "komfort", "an": bool} · {"typ": "besetzt", "feld": "x,y"} · {"typ": "zugfahrt"} (nur Server-Modus, sonst 409)
  POST api/melder/sim            simulierter Gleismelder (nur, wenn der Melder-Prozess simuliert): {"adresse", "belegt": […], "aus"}
  GET  api/ereignisse            Server-Sent Events: zuerst "stand" (und "stellwerk"), dann jede Änderung

Schreibende Aufrufe brauchen Content-Type application/json oder den Kopf X-Suite: 1 (Schutz der Suite);
nur PUT api/gleisplan nimmt auch das bloße application/zip des Gleisplaners.

Startoptionen (HUB_STELLWERK_<NAME>): stellwerk = server|browser|auto, node, web (Ordner mit den gebauten Seiten),
hilfe.
"""
from __future__ import annotations

import logging
import re
import time
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit

from gemeinsam import statisch, web
from gemeinsam.modul import Kontext, Modul, Seite

from . import VERSION, protokoll
from .ablage import (MAX_EINSTELLUNGEN, MAX_GLEISPLAN, MAX_KOMPLETT, Konflikt, lies_json, pruefe_einstellungen,
                     spurplan_aus)
from .betrieb import Betrieb

log = logging.getLogger("stellwerk")

MAX_BEFEHL = 64 * 1024
MAX_SPURPLAN = 20 * 1024 * 1024
ANLAGE_ID = re.compile(r"a\d{1,6}")
TASTE_GT = re.compile(r"^[A-Za-zÜü0-9-]{1,8}$")     # Gruppentaste: WGT, FHT, STOP, Hs1, BÜFT …
TASTE_ROLLEN = ("wt", "zt", "rt", "glt", "eat", "buet")   # Weiche, Zug-, Rangierstraße, Gleis, Erlaubnis, Bahnübergang
TASTE_FELD = re.compile(r"^\d{1,3},\d{1,3}$")        # Feld "x,y"
SEITEN_DATEIEN = ("index.html", "Stelltisch.html", "Stelltisch-Editor.html", "Hilfe.html", "Einstellungen.html")
SIM_WARTEN = 2.0
OHNE_GLEISPLANER = ("<!doctype html><html lang=\"de\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                    "<title>Gleisplaner fehlt</title><body style=\"font:18px/1.5 system-ui,sans-serif;max-width:34em;margin:3em auto;padding:0 1em\">"
                    "<h1>Der Gleisplaner ist nicht eingeschaltet</h1><p>Er ist das Modul Gleisplan der Suite.</p>"
                    "<p><a href=\"/stellwerk/\">Zum Stellwerk</a></p></body></html>").encode()
SEITEN = [Seite("stelltisch", "Stelltisch", "Stelltisch.html", "stelltisch"),
          Seite("editor", "Editor", "Stelltisch-Editor.html", "stift"),
          Seite("hilfe", "Hilfe", "Hilfe.html", "funktion"),
          Seite("einstellungen", "Einstellungen", "Einstellungen.html", "zahnrad")]


def modul(kontext: Kontext, *, uhr=time.time) -> Modul:
    o = kontext.optionen
    ordner = Path(o.get("web") or Path(__file__).resolve().parents[2])
    betrieb = Betrieb(kontext.daten, kontext.bahn, ordner, uhr=uhr, stellwerk=o.get("stellwerk") or "auto",
                      node=o.get("node") or "node")
    for datei in ("Stelltisch.html", "Stelltisch-Editor.html"):
        if not (ordner / datei).is_file():
            log.warning("Seite fehlt: %s – erst `python3 app/baue.py` laufen lassen", ordner / datei)
    app = _app(betrieb, ordner, Path(o.get("hilfe") or ordner / "hilfe"), lambda: kontext.nachbar("gleisplan"))
    m = Modul("stellwerk", "Stellwerk", app, SEITEN, symbol="stelltisch", braucht_bahn=True, starten=betrieb.starten,
              stoppen=betrieb.stoppen, sichern=betrieb.sichern, wiederherstellen=betrieb.wiederherstellen)
    m.betrieb = betrieb                          # für Tests
    return m


def _app(betrieb: Betrieb, ordner: Path, hilfe: Path, gleisplaner) -> web.App:
    ablage, zustand, senden = betrieb.ablage, betrieb.zustand, betrieb.senden

    def info(anfrage):                           # api/info sagt hier mehr als die Vorgabe der gemeinsamen App
        return {"name": "stellwerk", "version": VERSION, "protokoll": protokoll.NAME,
                "protokoll_version": protokoll.VERSION, "spurplan": ablage.spurplan_datei.exists(),
                "anlage": ablage.aktiv, "gleisplan": ablage.gleisplan_info(), "gleisplaner": bool(gleisplaner()),
                "browser": betrieb.verteiler.anzahl(), "stellwerk": betrieb.stellwerk_modus,
                **{k: v for k, v in zustand.verbindung().items() if k != "typ"}}

    app = web.App("stellwerk", "Stellwerk", version=VERSION, info=info)

    route = app.route

    def koerper(anfrage, grenze: int = MAX_BEFEHL):
        """JSON-Körper; ohne Körper ein leeres Objekt."""
        return anfrage.json(grenze) if anfrage.laenge else {}

    def anlage(anfrage) -> str:
        if not ANLAGE_ID.fullmatch(anfrage.teile["id"]):
            raise web.Fehler(404, "Diese Anlage oder Version gibt es nicht.")
        return anfrage.teile["id"]

    def nummer(anfrage) -> int:
        nr = anfrage.teile["nr"]
        if not re.fullmatch(r"\d{1,6}", nr):
            raise web.Fehler(404, "Diese Anlage oder Version gibt es nicht.")
        return int(nr)

    # ------------------------------------------------------------ Seiten
    def seite(datei: str):
        pfad = ordner / datei
        if not pfad.is_file():
            raise web.Fehler(404, "Das gibt es nicht.")
        return pfad

    @route("GET", "/")
    def start(anfrage):
        return seite("index.html" if (ordner / "index.html").is_file() else "Stelltisch.html")

    for datei in SEITEN_DATEIEN:
        route("GET", "/" + datei)(lambda anfrage, datei=datei: seite(datei))

    @route("GET", "/kacheln.js")
    def kacheln(anfrage):
        pfad = seite("kacheln.js")
        return statisch.fest(app, anfrage, pfad, statisch.UNVERAENDERLICH) if "v" in anfrage.query else pfad

    def alter_planer(anfrage):
        """Lesezeichen aus der Zeit, als der Planer beim Stellwerk lag."""
        if not gleisplaner():
            return web.Antwort(404, OHNE_GLEISPLANER, {"Content-Type": "text/html; charset=utf-8"})
        frage = urlsplit(anfrage.ziel).query
        ziel = "/gleisplan/" + anfrage.pfad[len("/planer"):].lstrip("/") + (f"?{frage}" if frage else "")
        return web.Antwort(302, None, {"Location": ziel})

    route("GET", "/planer")(alter_planer)
    route("GET", "/planer/*")(alter_planer)

    # ------------------------------------------------------------ Lesen
    route("GET", "/api/ereignisse")(lambda a: betrieb.verteiler)
    route("GET", "/api/stand")(lambda a: zustand.stand())
    route("GET", "/api/stellwerk")(lambda a: betrieb.stellwerk_antwort())
    route("GET", "/api/sicherungen")(lambda a: ablage.sicherungen())
    route("GET", "/api/anlagen")(lambda a: ablage.anlagen())

    @route("GET", "/api/einstellungen")
    def einstellungen(anfrage):
        try:
            werte = lies_json(betrieb.einstellungen_datei)
        except (OSError, ValueError) as fehler:          # dann gelten die Grundeinstellungen der Seite
            log.warning("Einstellungen nicht lesbar, Grundeinstellungen gelten: %s", fehler)
            werte = None
        return werte if isinstance(werte, dict) else {}

    @route("GET", "/api/spurplan")
    def spurplan(anfrage):
        try:
            with ablage.sperre:
                plan = lies_json(ablage.spurplan_datei)
        except (OSError, ValueError) as fehler:
            log.warning("Spurplan nicht lesbar: %s", fehler)
            raise web.Fehler(500, f"Der Spurplan auf dem Pi ist nicht lesbar ({fehler}). Im Editor öffnen "
                                  "und „Auf dem Pi speichern“ – und die Speicherkarte prüfen.") from None
        if plan is None:
            raise web.Fehler(404, "noch kein Spurplan auf dem Pi gespeichert")
        return plan

    @route("GET", "/api/gleisplan")
    def gleisplan(anfrage):
        try:
            gespeichert = ablage.lies_gleisplan()
        except OSError as fehler:
            raise web.Fehler(500, f"Der Gleisplan auf dem Pi ist nicht lesbar ({fehler}).") from None
        if gespeichert is None:
            raise web.Fehler(404, "noch kein Gleisplan auf dem Pi gespeichert")
        roh, angaben = gespeichert
        name = quote(angaben["name"], safe="")
        return web.Antwort(200, roh, {"Content-Type": "application/zip", "X-Stand": str(angaben["stand"]), "X-Name": name,
                                      "Content-Disposition": f"attachment; filename*=UTF-8''{name}.omrp"})

    @route("GET", "/api/komplett")
    def komplett(anfrage):
        tag = time.strftime("%Y%m%d", time.localtime(ablage.uhr()))
        roh = ablage.komplett()
        try:                                         # was sich nicht zurückspielen ließe, wird gar nicht erst geladen
            ablage.pruefe_komplett(roh)
        except ValueError as fehler:
            raise web.Fehler(413, f"Die Komplettsicherung ließe sich nicht zurückspielen ({fehler}). "
                                  "Nimm die Sicherung des Hubs – sie hat keine Größengrenze.") from None
        return web.Antwort(200, roh, {"Content-Type": "application/zip",
                           "Content-Disposition": f'attachment; filename="stellwerk-komplett-{tag}.zip"'})

    @route("GET", "/api/hilfe")
    def hilfetexte(anfrage):
        """Bei jeder Anfrage neu gelesen, damit eine bearbeitete Datei sofort gilt."""
        seiten = []
        try:
            dateien = sorted(p for p in hilfe.iterdir() if p.suffix == ".md" and p.is_file())
        except OSError:
            dateien = []
        for p in dateien:
            try:
                seiten.append({"datei": p.name, "text": p.read_text(encoding="utf-8")})
            except (OSError, UnicodeDecodeError) as fehler:
                log.warning("Hilfetext %s nicht lesbar: %s", p.name, fehler)
        return {"seiten": seiten}

    # ------------------------------------------------------------ Befehle und Stellwerk im Server
    @route("POST", "/api/befehl")
    def befehl(anfrage):
        try:
            b = protokoll.pruefe_befehl(anfrage.json(MAX_BEFEHL))
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        if b["typ"] == "abfrage":
            return zustand.stand()
        fehler = betrieb.sende_befehl(b, "browser")
        if fehler:
            raise web.Fehler(*fehler)
        return {"ok": True}

    def stellwerk_objekt(anfrage) -> dict:
        if not betrieb.prozess:
            raise web.Fehler(409, "Das Stellwerk läuft im Browser (Option stellwerk=browser), nicht im Server.")
        t = koerper(anfrage)
        if not isinstance(t, dict):
            raise web.Fehler(400, "ein Objekt erwartet")
        return t

    def an_stellwerk(m: dict):
        if not betrieb.prozess.senden(m):
            raise web.Fehler(503, "Der Stellwerk-Prozess läuft gerade nicht – gleich noch einmal.")
        return {"ok": True}

    @route("POST", "/api/taste")
    def taste(anfrage):
        t = stellwerk_objekt(anfrage)
        if isinstance(t.get("gt"), str) and TASTE_GT.match(t["gt"]):
            return an_stellwerk({"typ": "taste", "gt": t["gt"]})
        if isinstance(t.get("feld"), str) and TASTE_FELD.match(t["feld"]) and t.get("rolle") in TASTE_ROLLEN:
            return an_stellwerk({"typ": "taste", "feld": t["feld"], "rolle": t["rolle"]})
        raise web.Fehler(400, "gt oder feld und rolle (" + ", ".join(TASTE_ROLLEN) + ") erwartet")

    def stellwerk_tun(anfrage, typ: str | None = None):
        t = stellwerk_objekt(anfrage)
        typ = typ or t.get("typ")
        if typ == "komfort" and isinstance(t.get("an"), bool):
            return an_stellwerk({"typ": "komfort", "an": t["an"]})
        if typ == "besetzt" and isinstance(t.get("feld"), str) and TASTE_FELD.match(t["feld"]):
            return an_stellwerk({"typ": "besetzt", "feld": t["feld"]})
        if typ in ("zugfahrt", "grundstellung"):
            return an_stellwerk({"typ": typ})
        raise web.Fehler(400, "typ: komfort (an), besetzt (feld), zugfahrt oder grundstellung erwartet")

    route("POST", "/api/grundstellung")(lambda a: stellwerk_tun(a, "grundstellung"))
    route("POST", "/api/stellwerk")(lambda a: stellwerk_tun(a))

    @route("POST", "/api/melder/sim")
    def melder_sim(anfrage):
        """Simulierten Gleismelder schalten – nimmt der Melder-Prozess des Bahn-Dienstes nur in der Simulation an."""
        daten = koerper(anfrage) or {}
        quelle = (zustand.melderquelle or {}).get("bus") or {}
        try:
            m = protokoll.pruefe_sim(daten if isinstance(daten, dict) else {})
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        if quelle.get("name") not in (None, "simulation"):
            raise web.Fehler(409, "Simulierte Gleismelder gibt es nur, wenn der Melder-Prozess simuliert (--bus sim).")
        try:
            betrieb.bahn.befehl(m, warten=SIM_WARTEN)
        except ValueError as fehler:
            raise web.Fehler(409, f"Simulierte Gleismelder gibt es gerade nicht: {fehler}") from None
        except ConnectionError:
            raise web.Fehler(503, "Simulierte Gleismelder gibt es gerade nicht: Der Bahn-Dienst antwortet nicht.") from None
        return {"ok": True}

    # ------------------------------------------------------------ Speichern
    @route("PUT", "/api/spurplan")
    def spurplan_speichern(anfrage):
        daten = anfrage.json(MAX_SPURPLAN)
        try:
            spurplan_aus(daten)
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        fremd = anfrage.kopf.get("X-Anlage")
        if fremd and fremd != ablage.aktiv:            # der Editor hat noch eine andere Anlage offen
            return web.Antwort(409, {"fehler": "Auf dem Pi ist inzwischen eine andere Anlage geladen.", "anlage": ablage.aktiv})
        senden(ablage.speichere_spurplan(daten))
        if anfrage.kopf.get("X-Kommentar") is not None:      # Speichern mit Kommentar: gleich eine Version
            v = ablage.lege_version_an(None, unquote(anfrage.kopf["X-Kommentar"], errors="replace"))
            senden({"typ": "anlagen"})
            return {"ok": True, "version": v["nr"]}
        return {"ok": True}

    @route("PUT", "/api/einstellungen")
    def einstellungen_speichern(anfrage):
        werte = anfrage.json(MAX_EINSTELLUNGEN)
        try:
            pruefe_einstellungen(werte)
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        senden(ablage.speichere_einstellungen(werte))
        return {"ok": True}

    # jeder_typ: der Gleisplaner (eigenes Projekt) schickt nur "application/zip". Host und Origin werden weiter geprüft,
    # und ein PUT von fremden Seiten scheitert ohnehin an der Vorabanfrage des Browsers.
    @app.route("PUT", "/api/gleisplan", jeder_typ=True)
    def gleisplan_speichern(anfrage):
        roh = anfrage.lesen(MAX_GLEISPLAN)
        basis = None
        if anfrage.kopf.get("X-Stand") is not None:
            try:
                basis = int(anfrage.kopf["X-Stand"])
            except ValueError:
                raise web.Fehler(400, "X-Stand ist keine Zahl") from None
        try:
            ereignis = ablage.speichere_gleisplan(roh, unquote(anfrage.kopf.get("X-Name") or "", errors="replace"), basis)
        except Konflikt as k:
            return web.Antwort(409, {"fehler": "Auf dem Pi gibt es einen neueren Gleisplan.", "stand": k.stand})
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        except OSError as fehler:
            raise web.Fehler(500, f"Der Gleisplan konnte nicht gespeichert werden ({fehler}).") from None
        senden(ereignis)
        return {"stand": ereignis["stand"]}

    @route("PUT", "/api/komplett")
    def komplett_einspielen(anfrage):
        roh = anfrage.lesen(MAX_KOMPLETT)
        try:
            ereignisse = ablage.komplett_einspielen(roh)
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        except OSError as fehler:
            raise web.Fehler(500, f"Zurückspielen fehlgeschlagen ({fehler}).") from None
        for e in ereignisse:
            senden(e)
        return {"ok": True, "teile": [e["typ"] for e in ereignisse]}

    @route("POST", "/api/sicherungen/<id>/wiederherstellen")
    def wiederherstellen(anfrage):
        try:
            ereignis = ablage.stelle_wieder_her(anfrage.teile["id"])
        except KeyError:
            raise web.Fehler(404, "Diese Sicherung gibt es nicht.") from None
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        senden(ereignis)
        return {"ok": True, **{k: v for k, v in ereignis.items() if k in ("stand", "name")}}

    # ------------------------------------------------------------ Anlagen und Versionen
    def anlagen_tun(tun):
        """Eine Änderung an Anlagen ausführen und allen melden."""
        ereignisse = []
        try:
            antwort = tun(ereignisse)
        except KeyError:
            raise web.Fehler(404, "Diese Anlage oder Version gibt es nicht.") from None
        except ValueError as fehler:
            raise web.Fehler(400, str(fehler)) from None
        except OSError as fehler:
            raise web.Fehler(500, f"Auf der Speicherkarte ging etwas schief ({fehler}).") from None
        for e in [*ereignisse, {"typ": "anlagen"}]:
            senden(e)
        return {"ok": True, **(antwort or {})}

    def objekt(anfrage) -> dict:
        daten = koerper(anfrage)
        if not isinstance(daten, dict):
            raise web.Fehler(400, "ein Objekt erwartet")
        return daten

    @route("POST", "/api/anlagen")
    def anlage_neu(anfrage):
        d = objekt(anfrage)
        return anlagen_tun(lambda _: {"id": ablage.neue_anlage(d.get("name"), d.get("vorlage") or None)})

    @route("PUT", "/api/anlagen/<id>")
    def anlage_benennen(anfrage):
        a, d = anlage(anfrage), objekt(anfrage)
        return anlagen_tun(lambda _: ablage.benenne_anlage(a, str(d.get("name") or "")))

    @route("DELETE", "/api/anlagen/<id>")
    def anlage_loeschen(anfrage):
        a = anlage(anfrage)
        return anlagen_tun(lambda _: ablage.loesche_anlage(a))

    @route("POST", "/api/anlagen/<id>/aktivieren")
    def anlage_aktivieren(anfrage):
        a = anlage(anfrage)
        return anlagen_tun(lambda ereignisse: ereignisse.extend(ablage.aktiviere(a)))

    @route("POST", "/api/anlagen/<id>/versionen")
    def version_neu(anfrage):
        a, d = anlage(anfrage), objekt(anfrage)
        return anlagen_tun(lambda _: {"version": ablage.lege_version_an(a, str(d.get("kommentar") or ""))["nr"]})

    @route("POST", "/api/anlagen/<id>/versionen/<nr>/wiederherstellen")
    def version_wiederherstellen(anfrage):
        a, nr = anlage(anfrage), nummer(anfrage)
        return anlagen_tun(lambda ereignisse: ereignisse.extend(ablage.version_wiederherstellen(a, nr)))

    @route("GET", "/api/anlagen/<id>/versionen")
    def versionen(anfrage):
        try:
            return ablage.versionen(anlage(anfrage))
        except KeyError:
            raise web.Fehler(404, "Diese Anlage oder Version gibt es nicht.") from None

    @route("GET", "/api/anlagen/<id>/versionen/<nr>/<art>")
    def version_datei(anfrage):
        a, nr, art = anlage(anfrage), nummer(anfrage), anfrage.teile["art"]
        if art not in ("spurplan", "gleisplan"):
            raise web.Fehler(404, "nicht gefunden")
        try:
            roh = ablage.version_datei(a, nr, art)
        except KeyError:
            raise web.Fehler(404, "Diese Anlage oder Version gibt es nicht.") from None
        if roh is None:
            raise web.Fehler(404, f"Diese Version hat keinen {'Spurplan' if art == 'spurplan' else 'Gleisplan'}.")
        if art == "spurplan":
            return web.Antwort(200, roh, {"Content-Type": "application/json; charset=utf-8"})
        return web.Antwort(200, roh, {"Content-Type": "application/zip",
                                      "Content-Disposition": f'attachment; filename="{a}-v{nr}.omrp"'})

    return app
