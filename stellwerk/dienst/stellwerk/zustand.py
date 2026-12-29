"""Was das Stellwerk über die Anlage weiß: Zubehör, Gleisspannung, Verbindung und Gleismelder."""
from __future__ import annotations

import json
import logging
import threading
from pathlib import Path

from . import protokoll
from .ablage import schreibe_atomar

log = logging.getLogger("stellwerk.zustand")


class Zustand:
    """Was der Server über die Anlage weiß. Zubehörstellungen und Gleisspannung überleben einen Neustart.

    Geschrieben wird in einem eigenen Faden: Hängt die Speicherkarte, laufen Meldungen vom Bus
    und Anfragen der Browser trotzdem weiter. Kommen Änderungen schneller, als die Karte schreibt,
    landet nur die letzte."""

    def __init__(self, datei: Path | None):
        self._datei = datei
        self._sperre = threading.Lock()
        self._schreiben = threading.Condition()
        self._offen: dict | None = None
        self.zubehoer: dict[str, int] = {}
        self.gleisspannung: bool | None = None
        self.angehalten = False                    # die Zentrale hält alle Loks, obwohl Strom da ist (Z21)
        self.anbindung: dict = {"verbunden": False, "text": "startet"}
        self.bus: dict = {"name": None, "ok": None, "text": "unbekannt"}
        self.melder: dict[str, dict] = {}          # Gleismelder je BLE-Adresse – nur im Speicher, nach Neustart unbekannt
        self.melderquelle: dict | None = None      # None: keine Melderquelle eingerichtet
        self.belegt: str | None = None             # Grund, solange ein anderes Modul den Bus allein hat (exklusiv)
        if datei and datei.exists():
            try:
                alt = json.loads(datei.read_text(encoding="utf-8"))
                self.zubehoer = {k: int(v) for k, v in alt.get("zubehoer", {}).items()}
                self.gleisspannung = alt.get("gleisspannung")
            except (OSError, ValueError) as fehler:
                log.warning("Zustand %s nicht lesbar: %s", datei, fehler)
        if datei:
            threading.Thread(target=self._schreiber, name="zustand-schreiber", daemon=True).start()

    def verbindung(self) -> dict:
        return {"typ": "verbindung", "anbindung": dict(self.anbindung), "bus": dict(self.bus),
                "melder": dict(self.melderquelle) if self.melderquelle else None, "belegt": self.belegt}

    def stand(self) -> dict:
        with self._sperre:
            zubehoer = []
            for schl, stellung in sorted(self.zubehoer.items()):
                p, a = schl.split(":")
                zubehoer.append({"protokoll": p, "adresse": int(a), "stellung": stellung})
            melder = [dict(n, belegt=list(n["belegt"])) for _, n in sorted(self.melder.items())]
            return {"typ": "stand", "zubehoer": zubehoer, "gleisspannung": self.gleisspannung,
                    **({"angehalten": True} if self.angehalten else {}),
                    "melder": melder, "verbindung": self.verbindung()}

    def uebernehmen(self, m: dict) -> list[dict]:
        """Arbeitet eine Meldung ein; zurück kommen die Ereignisse für die Browser – nur Änderungen."""
        with self._sperre:
            raus = self._uebernehmen(m)
            sichern = any(e["typ"] in ("zubehoer", "gleisspannung") for e in raus)
            stand = {"zubehoer": dict(self.zubehoer), "gleisspannung": self.gleisspannung} if sichern else None
        if stand and self._datei:
            with self._schreiben:
                self._offen = stand
                self._schreiben.notify()
        return raus

    def _uebernehmen(self, m: dict) -> list[dict]:
        typ = m.get("typ")
        if typ == "zubehoer":
            try:
                schl = protokoll.schluessel(m["protokoll"], int(m["adresse"]))
                stellung = int(m["stellung"])
            except (KeyError, TypeError, ValueError):
                return []
            if self.zubehoer.get(schl) == stellung:
                return []
            self.zubehoer[schl] = stellung
            return [{"typ": "zubehoer", "protokoll": m["protokoll"], "adresse": int(m["adresse"]), "stellung": stellung,
                     "quelle": m.get("quelle")}]
        if typ == "gleisspannung":
            # null: die Anlage weiß es selbst nicht mehr (Vertrag: unbekannt heißt unbekannt)
            haelt = m.get("angehalten", self.angehalten) is True
            if "ein" not in m or m["ein"] not in (True, False, None) or (
                    self.gleisspannung is m["ein"] and haelt == self.angehalten):
                return []
            gewechselt, self.angehalten = haelt != self.angehalten, haelt
            self.gleisspannung = m["ein"]
            return [{"typ": "gleisspannung", "ein": m["ein"], "quelle": m.get("quelle"),
                     **({"angehalten": haelt} if gewechselt else {})}]
        if typ == "stand":                  # Gateway nach dem Verbinden: frischer als unser Gedächtnis
            raus = self._uebernehmen({"typ": "exklusiv", **(m.get("exklusiv") or {})})
            for z in m.get("zubehoer", []):
                raus += self._uebernehmen({"typ": "zubehoer", **z, "quelle": "bus"})
            if isinstance(m.get("gleisspannung"), bool):
                raus += self._uebernehmen({"typ": "gleisspannung", "ein": m["gleisspannung"], "quelle": "bus",
                                           "angehalten": bool(m.get("angehalten"))})
            if isinstance(m.get("bus"), dict):
                raus += self._uebernehmen({"typ": "status", **m["bus"]})
            return raus
        if typ == "exklusiv":
            belegt = (m.get("grund") or "anderes Modul") if m.get("aktiv") and not m.get("meins") else None
            if belegt == self.belegt:
                return []
            self.belegt = belegt
            return [self.verbindung()]
        if typ == "status":
            neu = {"name": m.get("bus", m.get("name")), "ok": m.get("ok"), "text": m.get("text"),
                   "nur_lesen": bool(m.get("nur_lesen"))}
            if neu == self.bus:
                return []
            self.bus = neu
            return [self.verbindung()]
        if typ == "anbindung":
            neu = {k: m.get(k) for k in ("art", "ziel", "verbunden", "text")}
            if neu == self.anbindung:
                return []
            self.anbindung = neu
            if not neu["verbunden"]:
                self.belegt = None
                self.bus = {"name": self.bus.get("name"), "ok": None, "text": "unbekannt – keine Verbindung zum Bahn-Dienst"}
            return [self.verbindung()]
        if typ == "fehler":
            return [{"typ": "fehler", "text": m.get("text", "Fehler"), "befehl": m.get("befehl")}]
        return []

    # ------------------------------------------------------------ Gleismelder
    def uebernehmen_melder(self, m: dict) -> list[dict]:
        """Meldung der Melderquelle einarbeiten; zurück kommen die Ereignisse für die Browser."""
        with self._sperre:
            return self._melder(m)

    def _knoten(self, adresse: str) -> dict:
        return self.melder.setdefault(adresse, {"adresse": adresse, "online": False, "kanaele": 0, "belegt": [],
                                                "rssi": None, "neustarts": 0, "gleisspannung": None, "grund": None})

    def _kanal(self, n: dict, kanal: int, belegt) -> list[dict]:
        while len(n["belegt"]) < kanal:
            n["belegt"].append(None)
        if n["belegt"][kanal - 1] is belegt:
            return []
        n["belegt"][kanal - 1] = belegt
        return [{"typ": "melder", "adresse": n["adresse"], "kanal": kanal, "belegt": belegt}]

    def _unbekannt(self, n: dict) -> list[dict]:
        """Ein Melder, den niemand mehr hört: offline, alle Kanäle unbekannt."""
        raus = []
        for i in range(len(n["belegt"])):
            raus += self._kanal(n, i + 1, None)
        if n["online"]:
            n["online"] = False
            raus.append({"typ": "melderstatus", **n, "belegt": list(n["belegt"])})
        return raus

    def _alle_unbekannt(self) -> list[dict]:
        return [e for n in self.melder.values() for e in self._unbekannt(n)]

    def _melder(self, m: dict) -> list[dict]:
        typ = m.get("typ")
        if typ == "melder":
            adresse, kanal, belegt = protokoll.melder_kennung(m.get("adresse", "")), m.get("kanal"), m.get("belegt")
            if not adresse or not isinstance(kanal, int) or not 1 <= kanal <= protokoll.kanaele_je(adresse) \
                    or belegt not in (True, False, None):
                return []
            n = self._knoten(adresse)
            n["kanaele"] = max(n["kanaele"], kanal)
            return self._kanal(n, kanal, belegt)
        if typ == "melderstatus":
            adresse = protokoll.melder_kennung(m.get("adresse", ""))
            if not adresse:
                return []
            n = self._knoten(adresse)
            for k in ("online", "rssi", "neustarts", "gleisspannung", "grund"):
                if k in m:
                    n[k] = m[k]
            if isinstance(m.get("kanaele"), int):         # beim ersten Lebenszeichen noch 0 – die Kanäle zählen mit
                n["kanaele"] = max(n["kanaele"], m["kanaele"])
            return [{"typ": "melderstatus", **n, "belegt": list(n["belegt"])}]
        if typ == "stand":                  # Melder-Gateway nach dem Verbinden: was es jetzt hört, ersetzt alles
            raus, gehoert = [], set()
            for d in m.get("melder", []):
                adresse = protokoll.melder_kennung(d.get("adresse", ""))
                if not adresse:
                    continue
                gehoert.add(adresse)
                raus += self._melder({"typ": "melderstatus", **{k: v for k, v in d.items() if k != "belegt"}, "adresse": adresse})
                for i, b in enumerate(d.get("belegt") or []):
                    raus += self._melder({"typ": "melder", "adresse": adresse, "kanal": i + 1,
                                          "belegt": b if d.get("online") else None})
            for adresse, n in self.melder.items():
                if adresse not in gehoert:
                    raus += self._unbekannt(n)
            if isinstance(m.get("bus"), dict):
                raus += self._melder({"typ": "status", **m["bus"]})
            return raus
        if typ == "status":
            bus = {"name": m.get("bus", m.get("name")), "ok": m.get("ok"), "text": m.get("text")}
            if self.melderquelle is None or self.melderquelle.get("bus") == bus:
                return []
            self.melderquelle["bus"] = bus
            return [self.verbindung()]
        if typ == "anbindung":
            neu = {k: m.get(k) for k in ("art", "ziel", "verbunden", "text")}
            alt = self.melderquelle or {}
            if {k: alt.get(k) for k in neu} == neu:
                return []
            self.melderquelle = {**neu, "bus": alt.get("bus") or {"name": None, "ok": None, "text": "unbekannt"}}
            raus = []
            if not neu["verbunden"]:        # Gateway weg: niemand hört die Melder – alles unbekannt
                self.melderquelle["bus"] = {"name": alt.get("bus", {}).get("name"), "ok": None,
                                            "text": "unbekannt – keine Verbindung zum Bahn-Dienst"}
                raus = self._alle_unbekannt()
            return [self.verbindung()] + raus
        if typ == "fehler":
            return [{"typ": "fehler", "text": f"Gleismelder: {m.get('text', 'Fehler')}", "befehl": m.get("befehl")}]
        return []

    def _schreiber(self) -> None:
        while True:
            with self._schreiben:
                while self._offen is None:
                    self._schreiben.wait()
                stand, self._offen = self._offen, None
            try:
                schreibe_atomar(self._datei, json.dumps(stand, indent=1).encode())
            except OSError as fehler:
                log.warning("Zustand nicht gespeichert: %s", fehler)
