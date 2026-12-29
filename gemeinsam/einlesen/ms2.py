"""Sicherung der MS2 Helper Suite: das ZIP oder die JSON-Antwort des MS2-Moduls. Liest `gemeinsam/ms2_import.py`."""
from __future__ import annotations

from .. import ms2_import
from . import gemein

TITEL = "MS2 Helper Suite (Sicherung)"


def erkennt(name: str, daten: bytes) -> bool:
    if gemein.ist_zip(daten):
        return any(n == "sicherung.json" or n.endswith("/sicherung.json") for n in gemein.Archiv(daten).namen)
    return gemein.anfang(daten).startswith("{") and b'"loks"' in daten and b"modellbahn-lok" not in daten


def lesen(name: str, daten: bytes) -> list[dict]:
    raus = gemein.Liste(ms2_import.aus_zip(daten) if gemein.ist_zip(daten) else ms2_import.aus_json(daten))
    raus.hinweis("Die MS2 kennt keine Funktionsnamen. Nur Typ 1 ist als Licht erkannt, die anderen heißen F1, F2 …")
    return raus
