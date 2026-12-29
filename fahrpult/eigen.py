"""Was nur das Fahrpult weiß: Plätze, Favoriten, „zuletzt gefahren“, Einstellungen. Eine kleine JSON-Datei."""
from __future__ import annotations

import copy
import json
import logging
import threading
from pathlib import Path

from gemeinsam.ablage import schreibe_atomar

log = logging.getLogger("fahrpult")

DATEI = "fahrpult.json"


def _leer() -> dict:
    return {"version": 1, "plaetze": {}, "favoriten": [], "zuletzt": {}, "stopp_bei_trennung": False}


def _lesen(pfad: Path) -> dict:
    """Wirft ValueError, wenn die Datei nicht passt."""
    try:
        d = json.loads(pfad.read_text("utf-8"))
    except (OSError, ValueError, RecursionError):
        raise ValueError("Die Daten des Fahrpults sind nicht lesbar.") from None
    leer = _leer()
    if not isinstance(d, dict) or d.get("version") != 1 or \
            any(type(d.get(k, v)) is not type(v) for k, v in leer.items()) or \
            not all(isinstance(v, str) for v in [*d.get("plaetze", {}).values(), *d.get("favoriten", [])]) or \
            not all(type(v) in (int, float) for v in d.get("zuletzt", {}).values()):
        raise ValueError("Die Daten des Fahrpults haben einen unbekannten Aufbau.")
    return {**leer, **{k: d[k] for k in leer if k in d}}


class Eigen:
    def __init__(self, ordner: str | Path):
        self.pfad = Path(ordner) / DATEI
        self.sperre = threading.RLock()
        self.d = _leer()
        if self.pfad.exists():
            try:
                self.d = _lesen(self.pfad)
            except ValueError as f:                      # nicht überschreiben: beiseitelegen
                log.error("%s", f)
                self.pfad.replace(self.pfad.with_suffix(".kaputt"))

    def lesen(self) -> dict:
        with self.sperre:
            return copy.deepcopy(self.d)

    def aendern(self, tun) -> None:
        """`tun(daten)` ändert; gespeichert wird nur, wenn sich etwas geändert hat."""
        with self.sperre:
            neu = copy.deepcopy(self.d)
            tun(neu)
            if neu != self.d:
                schreibe_atomar(self.pfad, json.dumps(neu, ensure_ascii=False).encode())
                self.d = neu

    def sichern(self, ordner: Path) -> None:
        with self.sperre:
            schreibe_atomar(Path(ordner) / DATEI, json.dumps(self.d, ensure_ascii=False).encode())

    def wiederherstellen(self, ordner: Path) -> None:
        neu = _lesen(Path(ordner) / DATEI)
        self.aendern(lambda d: (d.clear(), d.update(neu)))
