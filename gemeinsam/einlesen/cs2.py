"""Märklin CS2/CS3: `lokomotive.cs2` (CAN-Protokoll 2.0, Abschnitte 7 und 8). Aufbau wie bei der MS2."""
from __future__ import annotations

from .. import ms2_import
from . import gemein

TITEL = "Märklin CS2/CS3 (lokomotive.cs2)"


def erkennt(name: str, daten: bytes) -> bool:
    return gemein.anfang(daten).startswith("[lokomotive]")


def lesen(name: str, daten: bytes) -> list[dict]:
    text = gemein.als_text(daten)
    bloecke, block = [], None
    for zeile in text.splitlines():
        z = zeile.rstrip(" \r\0")
        if z and not z[0].isspace() and z[0] != ".":            # ein neuer Abschnitt der obersten Ebene
            block = [] if z == "lokomotive" else None
            if block is not None:
                if len(bloecke) >= gemein.MAX_LOKS:
                    raise ValueError(f"Die Datei enthält mehr als {gemein.MAX_LOKS} Fahrzeuge.")
                bloecke.append(block)
        elif block is not None and len(block) < 2000:
            block.append(z)
    if not bloecke:
        raise ValueError("In der Datei steht keine Lok (Abschnitt „lokomotive“).")
    raus = gemein.Liste()
    raus.hinweis("Die Datei nennt keine Funktionsnamen. Nur Typ 1 ist als Licht erkannt, die anderen heißen F1, F2 …")
    for b in bloecke:
        felder = ms2_import._felder("\n".join(b))
        eintrag = ms2_import._lok(felder.get("name"), felder, ms2_import._funktionsliste(felder))
        if eintrag["konfig"]["vmax"] is None and felder.get("vmax"):
            eintrag["hinweise"].append("„vmax“ ist ein Decoderwert, keine km/h; ohne Höchstgeschwindigkeit übernommen.")
        raus.dazu(eintrag)
    return raus
