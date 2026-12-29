"""Was der Bahn-Dienst über die Gleismelder weiß. Reißt die Verbindung zum Melder-Prozess ab, ist alles
unbekannt (`null`). Alle Aufrufe unter der Kernsperre; zurück kommen die Meldungen für alle."""
from __future__ import annotations

import re

_ADRESSE = re.compile(r"[0-9A-F]{2}(:[0-9A-F]{2}){5}")
_FELDER = ("online", "rssi", "neustarts", "gleisspannung", "grund", "verpasst")


class Melder:
    def __init__(self):
        self.knoten: dict[str, dict] = {}
        self.quelle: dict[str, object] = {}       # Adresse → Verbindung, die ihn meldet
        self.bus: dict | None = None
        self._busquelle = None

    def stand(self) -> dict:
        raus = {"melder": [{**n, "belegt": list(n["belegt"])} for _, n in sorted(self.knoten.items())]}
        if self.bus:
            raus["melderbus"] = dict(self.bus)
        return raus

    def _knoten(self, adresse: str) -> dict:
        return self.knoten.setdefault(adresse, {"adresse": adresse, "online": False, "kanaele": 0, "belegt": [],
                                                "rssi": None, "neustarts": 0, "gleisspannung": None, "grund": None})

    def _status(self, n: dict) -> dict:
        return {"typ": "melderstatus", **n, "belegt": list(n["belegt"])}

    def aufnehmen(self, m: dict, verbindung) -> list[dict]:
        typ = m.get("typ")
        if typ == "melderbus":
            neu = {k: m.get(k) for k in ("bus", "ok", "text")}
            self._busquelle = verbindung
            if neu == self.bus:
                return []
            self.bus = neu
            return [{"typ": "melderbus", **neu}]
        adresse = str(m.get("adresse", "")).upper()
        if not _ADRESSE.fullmatch(adresse) or (adresse not in self.knoten and len(self.knoten) >= 200):
            return []
        if typ == "melder":
            kanal, belegt = m.get("kanal"), m.get("belegt")
            if type(kanal) is not int or not 1 <= kanal <= 4 or belegt not in (True, False, None):
                return []
            n = self._knoten(adresse)
            self.quelle[adresse] = verbindung
            neu_da = len(n["belegt"]) < kanal
            n["belegt"].extend([None] * (kanal - len(n["belegt"])))
            n["kanaele"] = max(n["kanaele"], kanal)
            if n["belegt"][kanal - 1] is belegt and not neu_da:
                return []
            n["belegt"][kanal - 1] = belegt
            return [{"typ": "melder", "adresse": adresse, "kanal": kanal, "belegt": belegt}]
        if typ == "melderstatus":
            n = self._knoten(adresse)
            self.quelle[adresse] = verbindung
            n.update({k: m[k] for k in _FELDER if k in m})
            if type(m.get("kanaele")) is int:
                n["kanaele"] = max(n["kanaele"], min(m["kanaele"], 4))
            return [self._status(n)]
        return []

    def getrennt(self, verbindung) -> list[dict]:
        raus = []
        for adresse, quelle in list(self.quelle.items()):
            if quelle is not verbindung:
                continue
            del self.quelle[adresse]
            n = self.knoten[adresse]
            for i, belegt in enumerate(n["belegt"]):
                if belegt is not None:
                    n["belegt"][i] = None
                    raus.append({"typ": "melder", "adresse": adresse, "kanal": i + 1, "belegt": None})
            if n["online"]:
                n["online"] = False
                raus.append(self._status(n))
        if self.bus and self._busquelle is verbindung:
            self.bus = {**self.bus, "ok": False, "text": "Der Melder-Prozess läuft nicht."}
            raus.append({"typ": "melderbus", **self.bus})
        return raus
