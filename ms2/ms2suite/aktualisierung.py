"""Firmware einer MS2 im Bootloader aktualisieren – mit Prüfungen vor dem ersten geschriebenen Block.

Die MS2 muss im Bootloader sein (Drehgeber beim Einstecken gedrückt halten, Display bleibt dunkel).
Zuerst immer die Probe: Sie wählt nur einen Block und schreibt nichts. Schreiben geht nur mit genau der
Datei und der MS2, für die die Probe geklappt hat.
"""
from __future__ import annotations

import hashlib
import time
from pathlib import Path
from typing import Callable, NamedTuple

from .can import rahmen
from .firmware import VARIANTEN, kopf_lesen
from .flashen import BEFEHL, HASH, Abbruch, Flasher

ERPROBT = {0x0033}                         # an echter Hardware bespielt (15.10.2026)
MIN_BYTES, MAX_BYTES = 4 * 1024, 252 * 1024   # Blocknummern 4…255 zu je 1 KiB


class Abbild(NamedTuple):
    datei: str
    typ: int
    version: str
    groesse: int
    sha256: str
    daten: bytes


def abbild_lesen(pfad: Path) -> Abbild:
    daten = pfad.read_bytes()
    if not MIN_BYTES <= len(daten) <= MAX_BYTES:
        raise Abbruch(f"{pfad.name}: Größe {len(daten)} Byte passt nicht zu einer MS2-Firmware")
    for v in VARIANTEN.values():
        if v.kopf == 0 and v.datei == pfad.name:
            major, minor, typ = kopf_lesen(daten, v)
            if typ != v.typ:
                raise Abbruch(f"{pfad.name}: Kopf nennt Typ 0x{typ:04X} statt 0x{v.typ:04X}")
            return Abbild(pfad.name, typ, f"{major}.{minor}", len(daten), hashlib.sha256(daten).hexdigest(), daten)
    raise Abbruch(f"{pfad.name}: keine Firmware für die 60657 (erwartet 051-ms2.bin oder 052-ms2.bin)")


def abbilder(ordner: Path) -> list[Abbild]:
    raus = []
    for v in VARIANTEN.values():
        if (Path(ordner) / v.datei).is_file():
            try:
                raus.append(abbild_lesen(Path(ordner) / v.datei))
            except Abbruch:
                pass
    return raus


def bootloader_suchen(bus, dauer: float = 1.5) -> tuple[int, int]:
    """UID und Typ der einen MS2 im Bootloader. Die Gleisbox antwortet auch, sie bleibt außen vor."""
    bus.senden(rahmen(BEFEHL, b"", hash_=HASH))
    ende, ms2 = time.monotonic() + dauer, {}
    while time.monotonic() < ende:
        r = bus.empfangen(max(0.0, ende - time.monotonic()))
        if r and r.befehl == BEFEHL and r.antwort and len(r.daten) == 8:
            typ = int.from_bytes(r.daten[6:8], "big")
            if 0x0030 <= typ <= 0x003F:
                ms2[int.from_bytes(r.daten[:4], "big")] = typ
    if not ms2:
        raise Abbruch("Keine MS2 im Bootloader gefunden. Drehgeber gedrückt halten und die MS2 dabei einstecken.")
    if len(ms2) > 1:
        raise Abbruch("Mehrere MS2 im Bootloader. Bitte nur eine anstecken.")
    return next(iter(ms2.items()))


def probe(bus, abbild: Abbild, melden: Callable[[str], None], *, suchen: float = 1.5, **zeiten) -> int:
    uid, typ = bootloader_suchen(bus, suchen)
    if typ != abbild.typ:
        raise Abbruch(f"MS2 {uid:08X} ist Typ 0x{typ:04X}, {abbild.datei} ist für 0x{abbild.typ:04X}. Nichts geschrieben.")
    Flasher(bus, uid, typ, abbild.daten, protokoll=melden, **zeiten).probe()
    return uid


def schreiben(bus, uid: int, abbild: Abbild, melden: Callable[[str], None], *, suchen: float = 1.5, **zeiten) -> None:
    gefunden, typ = bootloader_suchen(bus, suchen)
    if gefunden != uid or typ != abbild.typ:
        raise Abbruch(f"Jetzt antwortet MS2 {gefunden:08X}, die Probe war für {uid:08X}. Nichts geschrieben.")
    Flasher(bus, uid, typ, abbild.daten, protokoll=melden, **zeiten).flashen()
