"""Setzt den Hub zusammen: Wurzel-App, Oberfläche unter /hub/, Module, gemeinsamer Strom, Weiterleitungen."""
from __future__ import annotations

import datetime as dt
import http.client
import logging
import os
import signal
import threading
import time
import uuid
from pathlib import Path

from gemeinsam import lokformat, web
from gemeinsam.einlesen import dienst as einlesen

from . import anlage, module
from .layouts import Layouts
from .register import Register, pruefen

log = logging.getLogger("hub")

SEITEN = Path(__file__).with_name("web")
ALTE_SEITEN = ("Stelltisch.html", "Stelltisch-Editor.html", "Hilfe.html", "Einstellungen.html")
NETZ_ZEIT, NETZ_ZEIT_SUCHE = 10, 40
MAX_SICHERUNG = 2 << 30
MAX_BEKANNTE = 500          # so viele nimmt der Bahn-Dienst (hub/can/protokoll.py)
ENDE_WARTEN = 20        # so lange darf ein beschäftigtes Modul nach SIGTERM noch zu Ende arbeiten


def _neustart() -> None:
    """Sauber beenden (Exit 0); Docker startet den Hub neu, der Bahn-Dienst läuft weiter."""
    threading.Timer(0.3, os.kill, (os.getpid(), signal.SIGTERM)).start()


def _lokliste(ordner: Path):
    try:
        from .loks import Loks
    except ImportError as fehler:
        log.error("Ohne Lokliste: %s", fehler)
        return None
    return Loks(ordner)


class Hub:
    def __init__(self, daten: Path, *, bahn_adresse=("127.0.0.1", 7171), oberflaeche: str = "auto",
                 bahn_bauen=anlage.bahn_bauen, neustart=_neustart, umgebung=os.environ, **verwaltung):
        daten = Path(daten)
        self.oberflaeche, self.neustart = oberflaeche, neustart
        self.app = web.App("hub", "Hub")
        bekannt = verwaltung.get("bekannt") or module.BEKANNT
        self.register = Register(daten / "hub", bekannt)
        self.layouts = Layouts(daten / "hub")
        self.loks = _lokliste(daten / "hub")
        self.module = module.Verwaltung(self.app, daten, self.register, loks=self.loks, umgebung=umgebung,
                                        bahn_bauen=lambda name: bahn_bauen(name, *bahn_adresse), **verwaltung)
        self.anlage = anlage.Anlage(bahn_bauen("hub", *bahn_adresse), self._hubstand)
        self.netz_port = int(umgebung.get("HUB_NETZ_PORT") or 80)
        self.ordner = daten / "hub"
        self._sicherung = threading.Lock()          # immer nur ein Sichern oder Zurückspielen
        self._geprueft: str | None = None           # Kennung der zuletzt geprüften Datei
        self.app.einhaengen("hub", web.App("hub", "Hub", statisch=SEITEN))
        self._routen()
        self._routen_sicherung()
        einlesen.routen(self.app, self.loks)

    def _hubstand(self) -> dict:
        return {"module": self.module.liste(), "eigene": self.register.werte["eigene"], "layouts": self.layouts.alle(),
                "einzeln": self.module.einzeln(self.oberflaeche),
                "zentrale": self.anlage.bahn.stand().get("zentrale")}     # None: unbekannt (gilt als Märklin)

    def starten(self) -> None:
        """Kehrt sofort zurück: die Module laden im Hintergrund, Oberfläche und STOPP sind gleich da."""
        self.anlage.starten()
        self._loks_nennen()
        self.module.abgleichen()

    def _loks_nennen(self) -> None:
        """Dem Bahn-Dienst nach jedem Verbinden und bei Änderungen die Adressen der Lokliste nennen
        (VERTRAG.md „Zentralen“): vor „Fahrt frei“ stellt er sie auf 0, wenn die Zentrale das braucht."""
        if self.loks is None:
            return
        sperre, gesendet = threading.Lock(), [None]    # None = noch nichts genannt; auch eine leere Liste zählt

        def nennen(neu_verbunden=False):
            with sperre:
                if neu_verbunden:
                    gesendet[0] = None
                nummern = {lokformat.can_id(e["konfig"]) for e in self.loks.alle(papierkorb=True)} - {None}
                if len(nummern) > MAX_BEKANNTE:
                    log.warning("Mehr als %d Adressen: der Rest wird vor „Fahrt frei“ nicht genullt.", MAX_BEKANNTE)
                loks = [dict(zip(("protokoll", "adresse"), lokformat.aus_can_id(n)))
                        for n in sorted(nummern)[:MAX_BEKANNTE]]
                if loks != gesendet[0]:
                    try:
                        self.anlage.bahn.befehl({"typ": "bekannte_loks", "loks": loks})
                        gesendet[0] = loks
                    except ConnectionError:
                        pass            # nach dem nächsten Verbinden

        self.anlage.bahn.beobachten(lambda m: m.get("typ") == "verbindung" and m["ok"] and nennen(True))
        self.loks.beobachten(lambda _: nennen())
        nennen()                        # falls die Verbindung schon stand

    def nicht_jetzt(self, ids=None) -> None:
        """409 mit dem Satz des Moduls, wenn eines davon gerade nicht beendet werden darf."""
        if grund := self.module.beschaeftigt(ids):
            raise web.Fehler(409, grund)

    def abwarten(self, zeit: float = ENDE_WARTEN) -> None:
        """Vor dem Beenden: beschäftigten Modulen höchstens `zeit` Sekunden lassen."""
        grund = self.module.beschaeftigt()
        if not grund:
            return
        log.warning("BEENDEN WARTET bis zu %g s: %s", zeit, grund)
        ende = time.monotonic() + zeit
        while time.monotonic() < ende:
            time.sleep(0.2)
            if not self.module.beschaeftigt():
                log.warning("Fertig, der Hub endet jetzt.")
                return
        log.error("BEENDE TROTZDEM, das Modul ist noch beschäftigt: %s", self.module.beschaeftigt())

    def stoppen(self) -> None:
        self.anlage.verteiler.schliessen()
        self.module.stoppen()
        self.anlage.stoppen()
        if self.loks is not None:
            self.loks.schliessen()

    # ------------------------------------------------------------ Routen
    def _routen(self) -> None:
        app = self.app

        def versuch(tun):
            try:
                return tun()
            except ValueError as fehler:
                raise web.Fehler(400, str(fehler)) from None
            except KeyError:
                raise web.Fehler(404, "Diese Anordnung gibt es nicht.") from None

        def geaendert(tun):
            ergebnis = versuch(tun)
            self.anlage.melden()
            return ergebnis

        def weiter(ziel):
            return web.Antwort(302, None, {"Location": ziel})

        def anfang(anfrage):
            mid = self.module.einzeln(self.oberflaeche)
            return weiter(f"/{mid}/" if mid else "/hub/")

        app.route("GET", "/")(anfang)
        for seite in ALTE_SEITEN:
            app.route("GET", "/" + seite)(lambda a: weiter("/stellwerk/" + a.ziel.lstrip("/")))
        app.route("GET", "/planer/*")(lambda a: weiter("/stellwerk/" + a.ziel.lstrip("/")))
        app.route("GET", "/planer")(lambda a: weiter("/stellwerk/planer/"))

        for methode in ("GET", "POST", "PUT", "DELETE"):
            for muster in ("/netz", "/netz/*", "/api/netz/*"):
                app.route(methode, muster, jeder_typ=True)(self._netz)

        app.route("GET", "/api/stand")(lambda a: self.anlage.stand())

        @app.route("GET", "/api/strom")
        def strom(anfrage):
            namen = list(dict.fromkeys(n for n in anfrage.query.get("von", "").split(",") if n))[:8]
            quellen = [("hub", self.anlage.verteiler)] if "hub" in namen else []
            return web.Mischstrom(quellen + self.module.stroeme(namen))

        @app.route("POST", "/api/gleisspannung")
        def gleisspannung(anfrage):
            daten = anfrage.json()
            ein = daten.get("ein") if isinstance(daten, dict) else None
            if type(ein) is not bool:
                raise web.Fehler(400, "„ein“ muss wahr oder falsch sein.")
            if ein:
                self.anlage.befehl({"typ": "gleisspannung", "ein": True})
            else:
                self.anlage.stopp()
            return {"ok": True}

        @app.route("POST", "/api/halt")
        def halt(anfrage):
            self.anlage.befehl({"typ": "halt"})
            return {"ok": True}

        app.route("GET", "/api/einstellungen")(lambda a: self.register.werte)

        @app.route("PUT", "/api/einstellungen")
        def einstellungen(anfrage):
            daten = anfrage.json()
            neu = versuch(lambda: pruefen(daten, self.module.bekannt))
            if self.module.fest is None:
                self.nicht_jetzt([m for m, w in neu["module"].items() if not w["aktiv"]])
            versuch(lambda: self.register.speichern(daten))
            self.module.abgleichen()
            self.module.warten(2)           # schnelle Module stehen schon in der Antwort, langsame folgen im Strom
            self.anlage.melden()
            return self.register.werte

        @app.route("POST", "/api/neustart")
        def neustart(anfrage):
            self.nicht_jetzt()
            self.neustart()
            return {"ok": True}

        layouts = self.layouts
        app.route("GET", "/api/layouts")(lambda a: layouts.alle())
        app.route("POST", "/api/layouts")(lambda a: geaendert(lambda: layouts.anlegen(a.json())))
        app.route("PUT", "/api/layouts/<id>")(lambda a: geaendert(lambda: layouts.aendern(a.teile["id"], a.json())))
        app.route("DELETE", "/api/layouts/<id>")(lambda a: geaendert(lambda: layouts.loeschen(a.teile["id"])))

    # ------------------------------------------------------------ Sicherung
    def _routen_sicherung(self) -> None:
        def nur_eine(tun):
            if self.loks is None:
                raise web.Fehler(503, "Ohne Lokliste gibt es nichts zu sichern.")
            if not self._sicherung.acquire(blocking=False):
                raise web.Fehler(409, "Es läuft schon eine Sicherung.")
            try:
                from . import sicherung
                laufend = dict(self.module.laufend)
                return tun(sicherung, laufend, self.module.fehlende(laufend))
            except ValueError as fehler:
                raise web.Fehler(400, str(fehler)) from None
            finally:
                self._sicherung.release()

        def laden(anfrage):
            def tun(sicherung, module, fehlende):
                ziel = self.ordner / "sicherung-download.zip"
                sicherung.erstellen(ziel, self.loks, module, fehlende)
                return web.Datei(ziel, "application/zip", f"modellbahn-{dt.date.today():%Y-%m-%d}.zip", inline=False)
            return nur_eine(tun)

        def pruefen(anfrage):
            def tun(sicherung, module, fehlende):
                self._geprueft = None
                ziel = self.ordner / "sicherung-upload.zip"
                anfrage.speichern(ziel, MAX_SICHERUNG)
                ergebnis = sicherung.pruefen(ziel, module)
                self._geprueft = uuid.uuid4().hex
                return {**ergebnis, "kennung": self._geprueft}
            return nur_eine(tun)

        def zurueck(anfrage):
            daten = anfrage.json()
            kennung = daten.get("kennung") if isinstance(daten, dict) else None

            def tun(sicherung, module, fehlende):
                self.nicht_jetzt()
                if not kennung or kennung != self._geprueft:
                    raise web.Fehler(409, "Bitte die Datei noch einmal wählen.")
                self._geprueft = None
                ergebnis = sicherung.wiederherstellen(self.ordner / "sicherung-upload.zip", self.loks, module,
                                                        fehlende=fehlende)
                (self.ordner / "sicherung-upload.zip").unlink(missing_ok=True)
                return ergebnis
            return nur_eine(tun)

        self.app.route("GET", "/api/sicherung")(laden)
        # für die Warnung vor und nach dem Herunterladen
        self.app.route("GET", "/api/sicherung/fehlt")(
            lambda a: {"fehlt": self.module.fehlende(dict(self.module.laufend))})
        self.app.route("POST", "/api/sicherung", jeder_typ=True)(pruefen)
        self.app.route("POST", "/api/sicherung/wiederherstellen")(zurueck)

    def _netz(self, anfrage):
        """/netz und /api/netz/… gehen an den Netzwerkdienst des Pi (wie früher im Stellwerk-Server)."""
        koerper = anfrage.lesen() if anfrage.methode in ("POST", "PUT") else b""
        kopf = {k: anfrage.kopf[k] for k in ("Host", "Origin", "Content-Type", "Accept") if anfrage.kopf.get(k)}
        kopf["Connection"] = "close"
        kopf["X-Forwarded-For"] = anfrage.absender      # nie vom Browser übernehmen – der Netzdienst vertraut dem Wert
        if anfrage.methode in ("POST", "PUT"):
            kopf["Content-Length"] = str(len(koerper))
        suche = anfrage.methode == "POST" and anfrage.pfad == "/api/netz/suchen"
        verbindung = http.client.HTTPConnection("127.0.0.1", self.netz_port, timeout=NETZ_ZEIT_SUCHE if suche else NETZ_ZEIT)
        try:
            methode = "GET" if anfrage.methode == "HEAD" else anfrage.methode
            verbindung.request(methode, anfrage.ziel, body=koerper or None, headers=kopf)
            antwort = verbindung.getresponse()
            roh = antwort.read(8 << 20)
            return web.Antwort(antwort.status, roh, {"Content-Type": antwort.getheader("Content-Type") or "application/octet-stream"})
        except (OSError, http.client.HTTPException) as fehler:
            log.debug("Netzwerkdienst nicht erreichbar: %s", fehler)
            raise web.Fehler(502, "Der Netzwerkdienst läuft nicht.") from None
        finally:
            verbindung.close()


def bauen(daten: Path, **optionen) -> Hub:
    return Hub(daten, **optionen)
