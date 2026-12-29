"""Die HTTP-Schnittstelle des Fahrpults. Der Hub hängt sie unter /fahrpult/ ein."""
from __future__ import annotations

import re
import threading
import time
import uuid
from pathlib import Path

from gemeinsam import lokformat, web

from .eigen import Eigen
from .fahren import Abgelehnt, Fahren

_NAME = re.compile(r"[A-Za-z0-9_-]{1,30}")
_KONFIGFELDER = ("name", "protokoll", "adresse", "mfx_uid", "vmax", "funktionen")
_BILDER = {b"\x89PNG": "image/png", b"RIFF": "image/webp", b"GIF8": "image/gif", b"\xff\xd8\xff": "image/jpeg"}


def _objekt(anfrage, grenze: int = web.MAX_JSON) -> dict:
    d = anfrage.json(grenze)
    if not isinstance(d, dict):
        raise web.Fehler(400, "Erwartet wird ein Objekt.")
    return d


def _ganz(d: dict, feld: str, von: int, bis: int) -> int:
    w = d.get(feld)
    if type(w) is not int or not von <= w <= bis:
        raise web.Fehler(400, f"„{feld}“ muss eine Zahl von {von} bis {bis} sein.")
    return w


def _wahr(d: dict, feld: str) -> bool:
    if type(d.get(feld)) is not bool:
        raise web.Fehler(400, f"„{feld}“ muss true oder false sein.")
    return d[feld]


def _folge(d: dict) -> tuple[str, int] | None:
    """(Gerät, laufende Nummer) eines Fahrbefehls, sonst None: dann gilt die Reihenfolge des Eintreffens."""
    if "geraet" not in d or "folge" not in d:
        return None
    return str(d["geraet"])[:40], _ganz(d, "folge", 1, 2**53)


def _pruefen(konfig) -> dict:
    try:
        return lokformat.pruefen(konfig)
    except ValueError as f:
        raise web.Fehler(400, str(f)) from None


class Fahrpult:
    def __init__(self, kontext, *, zeiten: dict | None = None, uhr=time.monotonic):
        self.loks, self.bahn, self.nachbar = kontext.loks, kontext.bahn, kontext.nachbar
        self.eigen = Eigen(kontext.daten)
        self.strom = web.Verteiler(lambda: ("stand", self.stand()))
        self.fahren = Fahren(self.loks, self.bahn, self.eigen, self.strom, uhr=uhr, zeiten=zeiten)
        self.app = web.App("fahrpult", "Fahrpult", statisch=Path(__file__).parent / "web")
        self._halt = threading.Event()
        self._abmelden = []
        self._thread = None
        self._routen()

    def starten(self) -> None:
        self._abmelden = [self.bahn.beobachten(self.fahren.meldung),
                          self.loks.beobachten(lambda _: self.liste_geaendert())]
        stand = self.bahn.stand()
        if stand:                                        # schon verbunden, bevor wir zugehört haben
            self.fahren.meldung(stand)
        self._thread = threading.Thread(target=self._takten, name="fahrpult-takt", daemon=True)
        self._thread.start()

    def stoppen(self) -> None:
        """Gesendet wird dabei nichts."""
        self._halt.set()
        for abmelden in self._abmelden:
            abmelden()
        if self._thread:
            self._thread.join(2)
        self.fahren.speichern()
        self.strom.schliessen()

    def _takten(self) -> None:
        while not self._halt.wait(0.2):
            try:
                self.fahren.takt()
            except Exception:                            # noqa: BLE001 – die Wächter müssen weiterlaufen
                web.log.exception("Fahrpult-Takt")

    def wiederherstellen(self, ordner: Path) -> None:
        self.eigen.wiederherstellen(ordner)
        self.liste_geaendert()

    # ------------------------------------------------------------ Ansichten

    def lok(self, eintrag: dict, eigen: dict | None = None) -> dict:
        eigen = eigen or self.eigen.lesen()
        k = eintrag["konfig"]
        return {**k, "can_id": lokformat.can_id(k), "stand": eintrag["stand"], "bild": eintrag["bild"],
                "laufzeit_s": eintrag["laufzeit_s"], "favorit": k["id"] in eigen["favoriten"],
                "zuletzt": eigen["zuletzt"].get(k["id"], 0)}

    def liste(self) -> dict:
        eigen = self.eigen.lesen()
        return {"loks": [self.lok(e, eigen) for e in self.loks.alle() if e["konfig"]["protokoll"]],
                "plaetze": eigen["plaetze"], "einstellungen": {"stopp_bei_trennung": eigen["stopp_bei_trennung"]},
                "nachbarn": {n: bool(self.nachbar(n)) for n in ("betriebswerk", "ms2")}}

    def stand(self) -> dict:
        with self.strom.sperre:
            return {**self.liste(), "anlage": self.fahren.anlage, "zustaende": self.fahren.alle_zustaende(),
                    "railcom": self.fahren.alle_railcom(),
                    "gleisspannung": self.fahren.anlage["gleisspannung"]}

    def liste_geaendert(self) -> None:
        with self.strom.sperre:
            self.strom.senden("liste", self.liste())

    # ------------------------------------------------------------ Lokliste

    def _eintrag(self, kennung: str) -> dict:
        eintrag = self.loks.lies(kennung)
        if not eintrag or eintrag["geloescht"]:
            raise web.Fehler(404, "Diese Lok gibt es nicht.")
        return eintrag

    def _schreiben(self, konfig: dict, basis: str | None):
        """In die gemeinsame Lokliste; bei veraltetem Stand 409 mit dem jetzigen Eintrag."""
        try:
            eintrag = self.loks.schreibe(konfig, basis)
        except ValueError as f:
            raise web.Fehler(400, str(f)) from None
        except Exception as f:
            if not hasattr(f, "eintrag"):                # hub.loks.Veraltet
                raise
            jetzt = f.eintrag
            return web.Antwort(409, {"fehler": str(f),
                                     "lok": self.lok(jetzt) if jetzt and not jetzt["geloescht"] else None})
        nummer = lokformat.can_id(konfig)
        doppelt = [e["konfig"]["name"] for e in self.loks.alle()
                   if nummer is not None and e["konfig"]["id"] != konfig["id"] and lokformat.can_id(e["konfig"]) == nummer]
        return {"lok": self.lok(eintrag),
                "warnung": f"Dieselbe Adresse hat auch „{doppelt[0]}“: beide fahren dann gemeinsam." if doppelt else None}

    # ------------------------------------------------------------ Routen

    def _routen(self) -> None:
        route, fahren, eigen = self.app.route, self.fahren, self.eigen

        def fahrbefehl(pfad):
            def merken(funktion):
                def mit_fehlern(anfrage):
                    try:
                        return funktion(anfrage)
                    except Abgelehnt as f:
                        raise web.Fehler(f.status, f.text) from None
                route("POST", pfad)(mit_fehlern)
                return funktion
            return merken

        route("GET", "/api/stand")(lambda a: self.stand())
        route("GET", "/api/ereignisse")(lambda a: self.strom)

        @fahrbefehl("/api/loks/<id>/tempo")
        def tempo(a):
            d = _objekt(a)
            fahren.tempo(a.teile["id"], _ganz(d, "wert", 0, 1000), _folge(d))

        @fahrbefehl("/api/loks/<id>/richtung")
        def richtung(a):
            d = _objekt(a)
            fahren.richtung(a.teile["id"], _ganz(d, "richtung", 1, 2), _folge(d))

        @fahrbefehl("/api/loks/<id>/funktion")
        def funktion(a):
            d = _objekt(a)
            fahren.funktion(a.teile["id"], _ganz(d, "nr", 0, 31), _wahr(d, "an"), d.get("erneuern") is True)

        @fahrbefehl("/api/loks/<id>/halt")
        def nothalt(a):
            fahren.nothalt(a.teile["id"], _folge(_objekt(a)))

        @fahrbefehl("/api/loks/<id>/abfragen")
        def abfragen(a):
            a.json()
            fahren.abfragen(a.teile["id"])

        @fahrbefehl("/api/gleisspannung")
        def gleis(a):
            ein = _wahr(_objekt(a), "ein")
            fahren.gleis(ein)
            return {"gleisspannung": ein}

        @fahrbefehl("/api/halt")
        def halt(a):
            fahren.halt(_folge(_objekt(a)))

        @route("POST", "/api/da")
        def da(a):
            fahren.lebt(str(_objekt(a).get("geraet", ""))[:40] or a.absender)

        @route("POST", "/api/plaetze/<name>")
        def platz(a):
            name, kennung = a.teile["name"], _objekt(a).get("lok")
            if not _NAME.fullmatch(name):
                raise web.Fehler(400, "Ungültiger Platzname.")
            if kennung is not None:
                if not isinstance(kennung, str):
                    raise web.Fehler(400, "Ungültige Lok.")
                self._eintrag(kennung)

            def setzen(d):
                if kennung is None:
                    d["plaetze"].pop(name, None)
                elif d["plaetze"].get(name) != kennung:
                    if name not in d["plaetze"] and len(d["plaetze"]) >= 50:
                        raise web.Fehler(409, "Zu viele Plätze.")
                    d["plaetze"][name] = kennung
                    d["zuletzt"][kennung] = time.time()
            eigen.aendern(setzen)
            self.liste_geaendert()

        @route("POST", "/api/loks/<id>/favorit")
        def favorit(a):
            an = _wahr(_objekt(a), "an")
            kennung = self._eintrag(a.teile["id"])["konfig"]["id"]

            def setzen(d):
                d["favoriten"] = [k for k in d["favoriten"] if k != kennung] + ([kennung] if an else [])
            eigen.aendern(setzen)
            self.liste_geaendert()

        route("GET", "/api/loks")(lambda a: {"loks": self.liste()["loks"]})
        route("GET", "/api/loks/<id>")(lambda a: self.lok(self._eintrag(a.teile["id"])))

        @route("POST", "/api/loks")
        def neu(a):
            d = _objekt(a)
            konfig = _pruefen({**{k: d[k] for k in _KONFIGFELDER if k in d}, "id": uuid.uuid4().hex})
            return self._schreiben(konfig, None)

        @route("PUT", "/api/loks/<id>")
        def aendern(a):
            d = _objekt(a)
            alt = self._eintrag(a.teile["id"])["konfig"]
            if not isinstance(d.get("stand"), str):
                raise web.Fehler(400, "Der Stand fehlt, auf dem die Änderung beruht.")
            konfig = _pruefen({**alt, **{k: d[k] for k in _KONFIGFELDER if k in d}})
            return self._schreiben(konfig, d["stand"])

        @route("DELETE", "/api/loks/<id>")
        def loeschen(a):
            self.loks.loesche(self._eintrag(a.teile["id"])["konfig"]["id"])

        @route("GET", "/api/loks/<id>/bild")
        def bild(a):
            pfad = self.loks.bild(a.teile["id"])
            if not pfad:
                raise web.Fehler(404, "Kein Bild.")
            with open(pfad, "rb") as f:
                anfang = f.read(4)
            typ = next((t for b, t in _BILDER.items() if anfang.startswith(b)), None)
            if not typ:
                raise web.Fehler(404, "Kein Bild.")
            return web.Datei(pfad, typ)

        route("GET", "/api/unbekannt")(lambda a: {"loks": fahren.unbekannt()})

        @route("POST", "/api/unbekannt")
        def zuordnen(a):
            d = _objekt(a)
            ziel = lokformat.aus_can_id(_ganz(d, "can_id", 1, 0xFFFF))
            if not ziel:
                raise web.Fehler(400, "Das ist keine Lok-Kennung.")
            if d.get("lok"):
                eintrag = self._eintrag(str(d["lok"]))
                k = eintrag["konfig"]
                if k["protokoll"] != "mfx" or k["adresse"] is not None or ziel[0] != "mfx":
                    raise web.Fehler(409, "Zuordnen geht nur für eine mfx-Lok ohne Adresse.")
                return self._schreiben(_pruefen({**k, "adresse": ziel[1]}), eintrag["stand"])
            return self._schreiben(_pruefen({
                "id": uuid.uuid4().hex, "name": f"{ziel[0] if ziel[0] == 'mfx' else ziel[0].upper()} {ziel[1]}",
                "protokoll": ziel[0], "adresse": ziel[1],
                "funktionen": [{"nr": 0, "name": "Licht", "symbol": "licht"}]}), None)

        @route("PUT", "/api/einstellungen")
        def einstellen(a):
            an = _wahr(_objekt(a), "stopp_bei_trennung")
            eigen.aendern(lambda d: d.update(stopp_bei_trennung=an))
            self.liste_geaendert()
            return self.liste()["einstellungen"]
