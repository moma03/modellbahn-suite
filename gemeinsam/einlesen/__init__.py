"""Loks aus anderen Programmen lesen (VERTRAG.md, „Einlesen aus anderen Programmen“).

Je Format eine Datei mit `erkennt(name, daten) -> bool` und `lesen(name, daten) -> [{"konfig", "hinweise"}]`.
Erkannt wird am Inhalt. Die Liste trägt in `.hinweise`, was für die ganze Datei gilt; ein Eintrag kann
zusätzlich `"bild"` (JPEG/PNG als bytes) und `"auswaehlen": False` haben.
"""
from __future__ import annotations

from . import cs2, eigen, gemein, jmri, ms2, rocrail, tabelle, z21

FORMATE = {"eigen": eigen, "ms2": ms2, "z21": z21, "jmri": jmri, "rocrail": rocrail, "cs2": cs2, "tabelle": tabelle}


def lesen(name: str, daten: bytes) -> tuple[str, gemein.Liste]:
    """`(format, einträge)` oder ValueError mit deutschem Satz."""
    if not daten:
        raise ValueError("Die Datei ist leer.")
    if len(daten) > gemein.MAX_DATEI:
        raise ValueError("Die Datei ist zu groß.")
    try:
        for kennung, modul in FORMATE.items():
            if modul.erkennt(name, daten):
                return kennung, modul.lesen(name, daten)
    except ValueError:
        raise
    except Exception:                      # noqa: BLE001 – eine kaputte Datei ist kein Fehler des Servers
        raise ValueError("Die Datei ist beschädigt oder anders aufgebaut als erwartet.") from None
    raise ValueError("Dieses Format kenne ich nicht. Gelesen werden: " +
                     ", ".join(m.TITEL for m in FORMATE.values()) + ".")
