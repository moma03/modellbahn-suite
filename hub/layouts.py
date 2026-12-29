"""Gespeicherte Anordnungen, für alle Geräte gleich (<daten>/layouts.json)."""
from __future__ import annotations

import json
import logging
import os
import re
import threading
import uuid
from pathlib import Path

from gemeinsam.ablage import schreibe_atomar

log = logging.getLogger("hub.layouts")

MAX_LAYOUTS = 30
INHALT = re.compile(r"(?:[a-z0-9-]{1,24}:[a-z0-9-]{1,24})?")


def pruefen(daten: object) -> dict:
    """{"name", "spalten": [{"inhalt": "modul:seite" | "", "breite": px | null}]}, sonst ValueError."""
    if not isinstance(daten, dict):
        raise ValueError("Die Anordnung hat die falsche Form.")
    name, spalten = daten.get("name"), daten.get("spalten")
    if not isinstance(name, str) or not 0 < len(name.strip()) <= 40:
        raise ValueError("Der Name muss 1 bis 40 Zeichen lang sein.")
    if not isinstance(spalten, list) or not 1 <= len(spalten) <= 4:
        raise ValueError("Eine Anordnung hat 1 bis 4 Spalten.")
    raus = []
    for s in spalten:
        if not isinstance(s, dict) or not isinstance(s.get("inhalt"), str) or not INHALT.fullmatch(s["inhalt"]):
            raise ValueError("Eine Spalte hat keinen gültigen Inhalt.")
        breite = s.get("breite")
        if breite is not None and (type(breite) is not int or not 240 <= breite <= 4000):
            raise ValueError("Die Breite muss leer oder 240 bis 4000 sein.")
        raus.append({"inhalt": s["inhalt"], "breite": breite})
    return {"name": name.strip(), "spalten": raus}


class Layouts:
    def __init__(self, daten: Path):
        self.datei = Path(daten) / "layouts.json"
        self.datei.parent.mkdir(parents=True, exist_ok=True)
        self._sperre = threading.Lock()
        self._alle: list[dict] = []
        try:
            for e in json.loads(self.datei.read_text(encoding="utf-8")):
                self._alle.append({"id": str(e["id"]), **pruefen(e)})
        except FileNotFoundError:
            pass
        except (OSError, ValueError, TypeError, KeyError) as fehler:
            log.warning("%s ist unbrauchbar: %s", self.datei, fehler)
            try:
                os.replace(self.datei, self.datei.with_suffix(".json.kaputt"))
            except OSError:
                pass

    def alle(self) -> list[dict]:
        return list(self._alle)

    def _schreiben(self, alle: list[dict]) -> None:
        schreibe_atomar(self.datei, json.dumps(alle, ensure_ascii=False, indent=1).encode())
        self._alle = alle

    def anlegen(self, daten: object) -> dict:
        e = pruefen(daten)
        with self._sperre:
            if len(self._alle) >= MAX_LAYOUTS:
                raise ValueError(f"Höchstens {MAX_LAYOUTS} Anordnungen.")
            e = {"id": "a" + uuid.uuid4().hex[:10], **e}
            self._schreiben(self._alle + [e])
        return e

    def aendern(self, kennung: str, daten: object) -> dict:
        e = {"id": kennung, **pruefen(daten)}
        with self._sperre:
            if kennung not in [a["id"] for a in self._alle]:
                raise KeyError(kennung)
            self._schreiben([e if a["id"] == kennung else a for a in self._alle])
        return e

    def loeschen(self, kennung: str) -> None:
        with self._sperre:
            rest = [a for a in self._alle if a["id"] != kennung]
            if len(rest) == len(self._alle):
                raise KeyError(kennung)
            self._schreiben(rest)
