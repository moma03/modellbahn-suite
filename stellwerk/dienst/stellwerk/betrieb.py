"""Der Betrieb des Stelltischs ohne HTTP: Zustand, Ereignisse an die Browser, Bahn-Dienst und Stellwerk im Server.

Zubehör, Gleisspannung und Gleismelder kommen alle aus einer Quelle, `gemeinsam.bahn.Bahn`. Reißt die Verbindung
ab, gilt der Bus als unbekannt, Eingaben sind gesperrt und alle Melderkanäle sind unbekannt (= besetzt). Hat ein
anderes Modul den Bus allein (exklusiv), sind die Eingaben ebenso gesperrt; die Melder laufen weiter.

Stellwerk (Option "stellwerk": server|browser|auto): Im Server-Modus läuft die Stellwerkslogik (app/stellwerk.js) als
Node-Prozess (stellwerk_prozess.py); die Tablets drücken Tasten und zeichnen die Schnappschüsse. Nur der Server sendet
dann Stellbefehle (Quelle "stellwerk").
"""
from __future__ import annotations

import json
import logging
import shutil
import threading
import time
from pathlib import Path

from gemeinsam import web

from . import protokoll
from .ablage import Ablage, lies_json, spurplan_aus
from .stellwerk_prozess import StellwerkProzess
from .zustand import Zustand

log = logging.getLogger("stellwerk")

WARTEN = 3.0                 # so lange auf die Antwort des Bahn-Dienstes zu einem Stellbefehl
WARTEN_LOS = 20.0            # „Fahrt frei“ nullt bei manchen Zentralen erst alle Loks
ZIEL = "Bahn-Dienst"


def _flach(typ: str, daten: object) -> dict:
    """Der Ereignisstrom des Stelltischs: flache Nachrichten {"typ": …, …} wie bisher, ohne "daten"-Hülle."""
    return daten


class Betrieb:
    def __init__(self, daten: Path, bahn, web_ordner: Path, *, uhr=time.time, stellwerk: str = "auto",
                 node: str = "node", skript: Path | None = None):
        self.daten = Path(daten)
        self.bahn = bahn
        self.ablage = Ablage(self.daten, uhr)
        self.einstellungen_datei = self.ablage.einstellungen_datei
        self.zustand = Zustand(self.daten / "zustand.json")
        self.zustand.melderquelle = {"art": None, "ziel": None, "verbunden": False, "text": "startet",
                                     "bus": {"name": None, "ok": None, "text": "unbekannt"}}
        self.verteiler = web.Verteiler(self._anfang, platz=500, form=_flach)
        self._bahn_sperre = threading.RLock()          # Meldungen des Bahn-Dienstes nacheinander
        self._abmelden = None

        skript = skript or web_ordner / "app" / "stellwerk-dienst.js"
        if stellwerk not in ("server", "browser", "auto"):
            raise ValueError(f"Option stellwerk: {stellwerk!r} – erwartet server, browser oder auto")
        moeglich = bool(shutil.which(node)) and skript.is_file()
        if stellwerk == "auto":
            stellwerk = "server" if moeglich else "browser"
            if not moeglich:
                log.warning("Stellwerk im Browser: node (%s) oder %s fehlt", node, skript)
        elif stellwerk == "server" and not moeglich:
            raise ValueError(f"Stellwerk im Server: {node} oder {skript} nicht gefunden")
        # Wo läuft die Stellwerkslogik? "server": als Node-Prozess hier (Tablets sind nur Anzeigen), "browser": im Browser
        self.stellwerk_modus = stellwerk
        self.prozess: StellwerkProzess | None = None
        if stellwerk == "server":
            self.prozess = StellwerkProzess(skript, node, bei_befehl=self._stellwerk_befehl, bei_zustand=self._stellwerk_zustand,
                                            bei_log=self.senden, beim_start=self._stand_senden,
                                            bei_status=lambda an: self.senden({"typ": "stellwerk-status", "laeuft": an}))

    # ------------------------------------------------------------ Lebenslauf
    def starten(self) -> None:
        if self.prozess:
            self.plan_senden()                 # merkt sich den Plan; der Prozess bekommt ihn beim Start
            self.prozess.starten()
        self._abmelden = self.bahn.beobachten(self._bahn)
        if self.bahn.verbunden:                # schon vor dem Anmelden verbunden: den bekannten Stand nachholen
            stand = self.bahn.stand()
            self._bahn({"typ": "verbindung", "ok": True})
            if stand:
                self._bahn({**stand, "typ": "stand"})
        else:
            with self._bahn_sperre:
                if self.zustand.anbindung.get("text") == "startet":
                    self._verbindung(False, "noch nicht verbunden")

    def stoppen(self) -> None:
        if self._abmelden:
            self._abmelden()
            self._abmelden = None
        self.verteiler.schliessen()
        if self.prozess:
            self.prozess.stoppen()

    # ------------------------------------------------------------ Bahn-Dienst
    def _bahn(self, m: dict) -> None:
        typ = m.get("typ")
        with self._bahn_sperre:
            if typ == "verbindung":
                ok = bool(m.get("ok"))
                self._verbindung(ok, "verbunden" if ok else "Verbindung getrennt")
            elif typ == "stand":               # ersetzt, was wir von den Meldern wussten
                self.melden(m)
                quelle = m.get("melderbus") or {"bus": None, "ok": None, "text": "kein Melder-Prozess"}
                self.melden_melder({"typ": "stand", "melder": m.get("melder") or [], "bus": quelle})
            elif typ in ("zubehoer", "gleisspannung", "status", "fehler"):
                self.melden(m)
            elif typ == "exklusiv":
                self._exklusiv(m)
            elif typ in ("melder", "melderstatus"):
                self.melden_melder(m)
            elif typ == "melderbus":           # der Zustand des Empfängers ("status" meint den CAN-Bus)
                self.melden_melder({**m, "typ": "status"})

    def _exklusiv(self, m: dict) -> None:
        war = self.zustand.belegt
        ereignisse = self.zustand.uebernehmen(m)
        if war and not self.zustand.belegt:
            # Wieder frei: erst die Lagen aus dem Stand des Hubs, dann geben Stelltisch und Stellwerk die Eingaben frei
            stand = self.bahn.stand()
            self.zustand.uebernehmen({"typ": "stand", **{k: stand[k] for k in ("zubehoer", "gleisspannung", "angehalten") if k in stand}})
            return self.senden(self.zustand.stand())
        for e in ereignisse:
            self.senden(e)

    def _verbindung(self, ok: bool, text: str) -> None:
        m = {"typ": "anbindung", "art": "gateway", "ziel": ZIEL, "verbunden": ok, "text": text}
        self.melden(m)
        self.melden_melder(m)

    def melden(self, m: dict) -> None:
        for e in self.zustand.uebernehmen(m):
            self.senden(e)

    def melden_melder(self, m: dict) -> None:
        for e in self.zustand.uebernehmen_melder(m):
            self.senden(e)

    def sende_befehl(self, befehl: dict, quelle: str) -> tuple[int, str] | None:
        """Befehl an die Anlage. None = angenommen, sonst (Status, Text)."""
        fehler = self._sende(befehl, quelle)
        if fehler and quelle == "stellwerk" and befehl["typ"] != "abfrage":
            # Das Stellwerk im Server darf nicht glauben, der Befehl sei ausgeführt
            if befehl["typ"] == "zubehoer":
                bekannt = self.zustand.zubehoer.get(protokoll.schluessel(befehl["protokoll"], befehl["adresse"]))
            else:
                bekannt = self.zustand.gleisspannung
            self.prozess.senden({"typ": "abgelehnt", "b": befehl, "bekannt": bekannt})
        return fehler

    def _sende(self, befehl: dict, quelle: str) -> tuple[int, str] | None:
        bus, anbindung = self.zustand.bus, self.zustand.anbindung
        if not anbindung.get("verbunden"):
            return 503, f"{ZIEL} nicht verbunden ({anbindung.get('text')})"
        if bus.get("ok") is False:
            return 503, f"Gleisbox-Bus nicht bereit: {bus.get('text')}"
        if bus.get("nur_lesen"):
            return 503, "Der Bahn-Dienst liest nur mit – Stellbefehle gesperrt"
        try:
            self.bahn.befehl(befehl, warten=WARTEN_LOS if befehl.get("ein") is True else WARTEN)
        except (ValueError, ConnectionError) as fehler:
            return 503, str(fehler)
        # Zubehör gilt wie bisher beim Schalten; die Gleisspannung erst, wenn das Gleis sie meldet
        if befehl["typ"] != "gleisspannung":
            self.melden({**befehl, "quelle": quelle})
        return None

    # ------------------------------------------------------------ Ereignisse an die Browser
    def senden(self, m: dict) -> None:
        if self.prozess:
            try:
                self._beobachte(m)
            except Exception:                                  # noqa: BLE001 – ein Fehler hier darf keinen Browser aussperren
                log.exception("Stellwerk liest mit")
        self.verteiler.senden(m["typ"], m)

    def _anfang(self) -> list[tuple[str, dict]]:
        erste = [self.zustand.stand()]
        if self.prozess:
            erste.append({"typ": "stellwerk-status", "laeuft": self.prozess.laeuft})
            if self.prozess.schnappschuss:
                erste.append({"typ": "stellwerk", "snap": self.prozess.schnappschuss})
        return [(m["typ"], m) for m in erste]

    # ------------------------------------------------------------ Stellwerk im Server
    def plan_senden(self) -> None:
        """Spurplan und Einstellungen der aktiven Anlage an den Stellwerk-Prozess."""
        plan = werte = None
        try:
            with self.ablage.sperre:
                roh = lies_json(self.ablage.spurplan_datei)
            plan = spurplan_aus(roh) if roh is not None else None
        except (OSError, ValueError) as fehler:
            self.prozess.log_zeile(f"Spurplan nicht lesbar – Stellwerk ruht: {fehler}", "fehler")
        try:
            werte = lies_json(self.einstellungen_datei)
        except (OSError, ValueError) as fehler:
            log.warning("Einstellungen nicht lesbar, Grundeinstellungen gelten: %s", fehler)
        self.prozess.setze_plan(plan, werte if isinstance(werte, dict) else None)

    def anlage_bereit(self) -> tuple[bool, str]:
        a, b = self.zustand.anbindung, self.zustand.bus
        if not a.get("verbunden"):
            return False, a.get("text") or "keine Verbindung zum Bahn-Dienst"
        if b.get("ok") is False:
            return False, b.get("text") or "Bus nicht bereit"
        if b.get("nur_lesen"):
            return False, "Der Bahn-Dienst liest nur mit"
        if self.zustand.belegt:
            return False, f"Bus belegt: {self.zustand.belegt}"
        return True, ""

    def _anlage_senden(self) -> None:
        bereit, grund = self.anlage_bereit()
        # STOP bleibt auch bei belegtem Bus möglich
        self.prozess.senden({"typ": "anlage", "bereit": bereit, "grund": grund, "stop": bool(self.zustand.belegt)})

    def _stand_senden(self) -> None:
        """Bekannten Zustand der Anlage in den Stellwerk-Prozess geben (nach Plan und nach jedem Neustart)."""
        st = self.zustand.stand()
        self.prozess.senden({"typ": "stand", "s": {k: st[k] for k in ("zubehoer", "gleisspannung", "angehalten", "melder")
                                                  if k in st}})
        self._anlage_senden()

    def _beobachte(self, e: dict) -> None:
        """Was an die Browser geht, geht – soweit es das Stellwerk betrifft – auch in den Prozess."""
        typ = e.get("typ")
        if typ in ("zubehoer", "gleisspannung", "melder"):
            self.prozess.senden({"typ": "extern", "m": e})
        elif typ == "verbindung":
            self._anlage_senden()
        elif typ == "stand":
            self._stand_senden()
        elif typ == "spurplan":
            self.plan_senden()
            self._stand_senden()
        elif typ == "einstellungen" and isinstance(e.get("werte"), dict):
            self.prozess.senden({"typ": "einstellungen", "e": e["werte"]})

    def _stellwerk_zustand(self, snap: dict | None) -> None:
        self.senden({"typ": "stellwerk", "snap": snap})

    def _stellwerk_befehl(self, b: dict) -> None:
        """Ein Stellbefehl der Logik geht denselben Weg wie ein Befehl aus dem Browser."""
        try:
            befehl = protokoll.pruefe_befehl(b)
        except ValueError as fehler:
            return self.prozess.log_zeile(f"Befehl des Stellwerks verworfen: {fehler}", "fehler")
        if befehl["typ"] == "abfrage":
            return
        fehler = self.sende_befehl(befehl, "stellwerk")
        if fehler:
            self.prozess.log_zeile(f"Anlage: {fehler[1]} – nicht ausgeführt", "fehler")

    def stellwerk_antwort(self) -> dict:
        p = self.prozess
        return {"modus": self.stellwerk_modus, "snap": p.schnappschuss if p else None, "log": p.protokoll() if p else [],
                "laeuft": p.laeuft if p else False}

    # ------------------------------------------------------------ Sicherung des Hubs
    def sichern(self, ziel: Path) -> None:
        """Stimmige Kopie des Datenordners (gleiche Aufteilung wie im Original)."""
        with self.ablage.sperre:
            shutil.copytree(self.daten, ziel, dirs_exist_ok=True,
                            ignore=shutil.ignore_patterns("*.neu", "anlagen.alt"))

    def wiederherstellen(self, quelle: Path) -> None:
        """Aus einem Ordner von `sichern` (oder einem alten Datenordner); ValueError, wenn er nicht passt."""
        quelle = Path(quelle)
        if not any((quelle / n).exists() for n in ("anlagen", "spurplan.json", "gleisplan.omrp", "einstellungen.json")):
            raise ValueError("Das ist keine Sicherung des Stellwerks.")
        try:
            ereignisse = self.ablage.ordner_einspielen(quelle)
        except (OSError, shutil.Error) as fehler:
            raise ValueError(f"Die Sicherung lässt sich nicht einspielen ({fehler}).") from None
        for e in ereignisse:
            self.senden(e)
