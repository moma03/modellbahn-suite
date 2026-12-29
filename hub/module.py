"""Findet, lädt, startet und stoppt die Module (gemeinsam/modul.py). Ein Fehler in einem Modul bleibt dort.

Jedes Modul lädt in einem eigenen Thread; wer hängt, hält weder den Hub noch die anderen auf. Unter `_sperre`
stehen nur die Listen – Modulcode läuft nie darunter."""
from __future__ import annotations

import importlib
import logging
import os
import re
import sys
import threading
import time
from importlib.machinery import PathFinder
from pathlib import Path

from gemeinsam import modul as schnittstelle
from gemeinsam import web

log = logging.getLogger("hub.module")

SUITE = Path(__file__).resolve().parent.parent
STOPPZEIT = 3.5
LADEZEIT = 20.0         # so lange heißt es „startet“, danach „hängt“ (der Pi 2B ist langsam)
WARTESEITE = """<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>{name} startet …</title><link rel="stylesheet" href="/gemeinsam/suite.css"></head>
<body data-warten="{id}"><main style="padding:24px;text-align:center"><h1>{name} startet …</h1>
<p id="lage">Die Seite öffnet sich von selbst.</p>
<p><button type="button" id="stopp" style="background:#c22a20;color:#fff;font-weight:800;min-width:140px">STOPP</button>
<a class="knopf" href="/hub/#einstellungen">Zum Hub</a></p></main>
<script src="/gemeinsam/suite.js"></script><script src="/hub/warten.js"></script></body></html>
"""
EIGENE_ZEICHEN = ("stelltisch", "ms2")     # für diese gilt das Zeichen aus BEKANNT, nicht das aus dem Modul

# id → (Paket, Name für die Anzeige, solange nichts geladen ist, Zeichen)
BEKANNT = {
    "stellwerk": ("stellwerk", "Stellwerk", "stelltisch"),
    "fahrpult": ("fahrpult", "Fahrpult", "lok"),
    "betriebswerk": ("betriebswerk", "Betriebswerk", "werkzeug"),
    "gleisplan": ("gleisplan", "Gleisplan", "gleise"),
    "ms2": ("ms2suite", "MS2", "ms2"),
}
VORGABE_PFADE = (SUITE, SUITE / "stellwerk" / "dienst", SUITE / "ms2")


def modulpfade(umgebung=os.environ) -> list[str]:
    wert = umgebung.get("HUB_MODULPFADE")
    pfade = [p for p in wert.split(os.pathsep) if p] if wert else VORGABE_PFADE
    return [str(Path(p).resolve()) for p in pfade if Path(p).is_dir()]


class Verwaltung:
    def __init__(self, wurzel: web.App, daten: Path, register, *, loks, bahn_bauen, bekannt=None,
                 pfade: list[str] | None = None, umgebung=os.environ, ladezeit: float = LADEZEIT):
        self.wurzel, self.daten, self.register = wurzel, Path(daten), register
        self.loks, self.bahn_bauen, self.umgebung = loks, bahn_bauen, umgebung
        self.bekannt = bekannt or BEKANNT
        self.pfade = modulpfade(umgebung) if pfade is None else pfade
        for p in self.pfade:
            if p not in sys.path:
                sys.path.append(p)          # nur anhängen: ein Modulordner darf nichts anderes verdecken
        vorgabe = umgebung.get("HUB_MODULE")
        self.fest = {t.strip() for t in vorgabe.split(",") if t.strip()} if vorgabe else None
        self.laufend: dict[str, schnittstelle.Modul] = {}
        self.fehler: dict[str, str] = {}
        self._bahnen: dict[str, object] = {}
        self.ladezeit = ladezeit
        self._sperre = threading.RLock()
        self._fertig = threading.Condition(self._sperre)
        self._schalten = threading.Lock()             # Ein- und Ausschalten nacheinander
        self._laedt: dict[str, float] = {}            # id → seit wann
        self._ende = False

    # ------------------------------------------------------------ Was gibt es?
    def installiert(self, mid: str) -> bool:
        paket = self.bekannt[mid][0]
        try:
            return PathFinder.find_spec(paket, self.pfade) is not None
        except (ImportError, OSError, ValueError):
            return False

    def eingeschaltet(self, mid: str) -> bool:
        return mid in self.fest if self.fest is not None else self.register.aktiv(mid)

    def optionen(self, mid: str) -> dict:
        vorne = f"HUB_{mid.upper()}_"
        return {k[len(vorne):].lower(): w for k, w in self.umgebung.items() if k.startswith(vorne) and w != ""}

    def einzeln(self, oberflaeche: str = "auto") -> str | None:
        """Die id, wenn `/` ohne Hub-Oberfläche direkt zum Modul führen soll."""
        if oberflaeche == "hub":
            return None
        gewollt = [m for m in self.bekannt if self.installiert(m) and self.eingeschaltet(m)]
        if oberflaeche == "auto" and len(gewollt) != 1:
            return None                     # ein Modul mit Fehler zählt mit: dann zeigt der Hub den Grund
        return next((m for m in gewollt if m in self.laufend or m in self._laedt), None)     # auch noch beim Laden

    def liste(self) -> list[dict]:
        raus = []
        for mid, (_, name, zeichen) in self.bekannt.items():
            m, installiert, an = self.laufend.get(mid), self.installiert(mid), self.eingeschaltet(mid)
            seit = self._laedt.get(mid)
            status = ("laeuft" if m else "fehlt" if not installiert else "aus" if not an else "fehler" if seit is None
                      else "startet" if time.monotonic() - seit < self.ladezeit else "haengt")
            fehler = (f"Antwortet seit über {self.ladezeit:g} s nicht beim Start. Bleibt das so: Hub neu starten."
                      if status == "haengt" else self.fehler.get(mid))
            raus.append({"id": mid, "name": m.name if m else name, "zeichen": m.symbol if m and zeichen not in EIGENE_ZEICHEN else zeichen,
                         "installiert": installiert, "eingeschaltet": an, "fest": self.fest is not None,
                         "status": status, "fehler": fehler, "braucht_bahn": bool(m and m.braucht_bahn),
                         "seiten": [{"id": s.id, "name": s.name, "pfad": s.pfad, "symbol": s.symbol} for s in m.seiten]
                         if m else []})
        return raus

    def fehlende(self, laufend) -> dict[str, dict]:
        """Module, die nicht in `laufend` sind, aber vorhanden wären oder Daten haben: {id: {"name", "grund"}}."""
        raus = {}
        for e in self.liste():
            mid = e["id"]
            ordner = self.daten / mid
            if mid in laufend or not (e["installiert"] or ordner.is_dir() and any(ordner.iterdir())):
                continue
            grund = {"fehlt": "nicht installiert", "aus": "ausgeschaltet", "startet": "startet noch",
                     "haengt": "hängt beim Start", "fehler": f"Start fehlgeschlagen: {e['fehler']}"}
            raus[mid] = {"name": e["name"], "grund": grund.get(e["status"], "läuft erst seit eben")[:200]}
        return raus

    def beschaeftigt(self, ids=None) -> str | None:
        """Der Satz eines Moduls, das gerade nicht beendet werden darf, sonst None."""
        for mid in list(self.laufend if ids is None else ids):
            m = self.laufend.get(mid)
            if m is None:
                continue
            try:
                grund = m.beschaeftigt()
            except Exception:              # noqa: BLE001 – ein kaputtes Modul darf den Hub nicht festhalten
                log.exception("Modul %s: beschaeftigt()", mid)
                continue
            if grund:
                return str(grund)
        return None

    # ------------------------------------------------------------ Laden und Entladen
    def abgleichen(self) -> None:
        """Eingeschaltete Module laden (im Hintergrund), abgeschaltete stoppen."""
        with self._schalten:
            for mid in self.bekannt:
                if self._ende:
                    return
                if self.installiert(mid) and self.eingeschaltet(mid):
                    self._anstossen(mid)
                else:
                    self._stoppen(mid)
                    with self._sperre:
                        self.wurzel.aushaengen(mid)
                        self.fehler.pop(mid, None)

    def warten(self, zeit: float | None = None) -> bool:
        """Bis alle angestoßenen Module geladen oder gescheitert sind, höchstens `zeit` Sekunden."""
        with self._fertig:
            return self._fertig.wait_for(lambda: not self._laedt, zeit)

    def _anstossen(self, mid: str) -> None:
        with self._sperre:
            if mid in self.laufend:
                return
            self.wurzel.einhaengen(mid, self._warteseite(mid))
            if mid in self._laedt:
                return
            self._laedt[mid] = time.monotonic()
            self.fehler.pop(mid, None)
        threading.Thread(target=self._laden, args=(mid,), name=f"start-{mid}", daemon=True).start()

    def _warteseite(self, mid: str) -> web.App:
        """Steht unter /<id>/, solange das Modul lädt; sie leitet sich selbst weiter."""
        name = self.bekannt[mid][1]
        app = web.App(mid, name)
        seite = WARTESEITE.format(id=mid, name=name).encode()

        def zeigen(anfrage):
            if "/api/" in anfrage.pfad:
                raise web.Fehler(503, f"{name} startet noch.")
            return web.Antwort(200, seite, {"Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store"})

        app.route("GET", "/")(zeigen)
        app.route("GET", "/*")(zeigen)
        return app

    def _laden(self, mid: str) -> None:
        geladen = self._erzeugen(mid)
        with self._sperre:
            gewollt = not self._ende and self.installiert(mid) and self.eingeschaltet(mid)
            if geladen and gewollt:
                self.laufend[mid], self._bahnen[mid] = geladen
                self.wurzel.einhaengen(mid, geladen[0].app)
                log.info("Modul %s läuft", mid)
            else:
                self.wurzel.aushaengen(mid)
        if geladen and not gewollt:             # inzwischen abgeschaltet
            self._sicher(mid, geladen[0].stoppen)
            self._sicher(mid, geladen[1].schliessen)
        with self._fertig:
            del self._laedt[mid]
            self._fertig.notify_all()
        if geladen and not gewollt and not self._ende and self.eingeschaltet(mid):
            self.abgleichen()                   # währenddessen wieder eingeschaltet

    def _erzeugen(self, mid: str):
        """→ (Modul, Bahn) oder None; der Grund steht dann in `fehler`."""
        paket = self.bekannt[mid][0]
        bahn = modul = None
        try:
            if PathFinder.find_spec(paket, self.pfade) is None:
                raise ImportError("nicht gefunden")
            try:
                fabrik = importlib.import_module(paket + ".modul").modul
            except ModuleNotFoundError as f:
                if f.name == paket + ".modul":
                    raise RuntimeError("Das Paket hat noch keine modul.py.") from None
                raise
            ordner = self.daten / mid
            ordner.mkdir(parents=True, exist_ok=True)
            bahn = self.bahn_bauen(mid)
            modul = fabrik(schnittstelle.Kontext(id=mid, daten=ordner, loks=self.loks, bahn=bahn,
                                                 optionen=self.optionen(mid), nachbar=lambda x: x in self.laufend,
                                                 laedt=lambda x: x in self._laedt))
            if modul.id != mid or not isinstance(modul.app, web.App):
                raise RuntimeError("Das Modul beschreibt sich falsch (id oder app).")
            for s in modul.seiten:
                if not re.fullmatch(r"[a-z0-9-]{1,24}", s.id):
                    raise RuntimeError(f"Ungültige Seiten-Kennung „{s.id}“.")
            modul.starten()
        except BaseException as f:          # noqa: BLE001 – auch SystemExit eines Moduls darf den Hub nicht beenden
            log.exception("Modul %s startet nicht", mid)
            with self._sperre:
                self.fehler[mid] = f"{type(f).__name__}: {f}"[:300]
            if modul is not None:
                self._sicher(mid, modul.stoppen)
            if bahn is not None:
                self._sicher(mid, bahn.schliessen)
            return None
        return modul, bahn

    @staticmethod
    def _sicher(mid: str, tun) -> None:
        """Höchstens STOPPZEIT Sekunden warten; Fehler werden nur gemerkt."""
        def lauf():
            try:
                tun()
            except BaseException:           # noqa: BLE001
                log.exception("Modul %s beim Stoppen", mid)
        faden = threading.Thread(target=lauf, name=f"stopp-{mid}", daemon=True)
        faden.start()
        faden.join(STOPPZEIT)
        if faden.is_alive():
            log.warning("Modul %s hört nicht auf", mid)

    def _stoppen(self, mid: str) -> None:
        with self._sperre:
            modul = self.laufend.pop(mid, None)
            bahn = self._bahnen.pop(mid, None)
            if modul is None:
                return
            self.wurzel.aushaengen(mid)
        if modul.strom is not None:
            self._sicher(mid, modul.strom.schliessen)
        self._sicher(mid, modul.stoppen)
        self._sicher(mid, bahn.schliessen)
        log.info("Modul %s gestoppt", mid)

    def stoppen(self) -> None:
        self._ende = True
        with self._schalten:
            for mid in reversed(list(self.laufend)):
                self._stoppen(mid)

    def stroeme(self, namen) -> list[tuple[str, web.Verteiler]]:
        return [(n, m.strom) for n in namen if (m := self.laufend.get(n)) is not None and m.strom is not None]
