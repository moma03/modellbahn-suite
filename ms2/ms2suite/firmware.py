"""(Übernommen aus ms2-retter.) MS2-Firmware: was die CS3 einer Mobile Station 2 anbietet – Bausteine zum Prüfen, noch ohne Senden.

Herkunft der Angaben (15.10.2026, CS3-Update 2.6.2 „cs3update_v2.61-Patch2-NH0826.btrfs“):
- Die Zuordnung Name → Datei steht so im CS3-Programm `/usr/local/bin/event` (DataSender, „ms2/ms2yver“
  → „/usr/local/cs3/update/052-ms2.bin“ …). Dieselben Paare führt die MS2-Firmware in ihrem „MS2-File-System“.
- Die drei MS2-Abbilder tragen Version und Gerätetyp im Kopf: 050 an Offset 252, 051 und 052 ganz vorn.
  Typ 0x0032 ist die erste MS2 (60653, TI), 0x0033 die 60657 mit Renesas-Prozessor (GBert: „MS2X“),
  0x0034 die überarbeitete 60657 („Neue MS2-Hardwarevariante … Markt für elektronische Bauelemente“,
  CS3-Changelog). Alle drei heißen 60657 bzw. 60653 – welche Variante eine MS2 ist, sagt erst ihre Ping-Antwort.
- Übertragung (Befehl 0x20 anfordern, 0x21 Datenstrom): zuerst Länge (4 Byte) und CRC (2 Byte), dann die
  Daten in 8-Byte-Rahmen, mit Nullen aufgefüllt. CRC-CCITT (0x1021, Start 0xFFFF) über die aufgefüllten
  Daten – nachgeprüft an den Rahmen aus GB2MS2Updater Issue #2 (ms2xver, 35 Byte, CRC 0xE487).
"""
from __future__ import annotations

from pathlib import Path
from typing import NamedTuple

from .can import Rahmen, rahmen

BEFEHL_KONFIG_ANFORDERN = 0x20
BEFEHL_KONFIG_STROM = 0x21


class Variante(NamedTuple):
    typ: int                  # Gerätekennung in der Ping-Antwort (D6–D7)
    name: str                 # so fragt die MS2 nach den Daten
    versionsname: str         # … und nach der Version
    datei: str
    kopf: int                 # Offset von Version (2 Byte) und Typ (2 Byte) in der Datei
    text: str


VARIANTEN = {
    0x0032: Variante(0x0032, "ms2", "ms2ver", "050-ms2.bin", 252, "MS2 60653 (TI-Prozessor)"),
    0x0033: Variante(0x0033, "ms2x", "ms2xver", "051-ms2.bin", 0, "MS2 60657 (Renesas-Prozessor)"),
    0x0034: Variante(0x0034, "ms2y", "ms2yver", "052-ms2.bin", 0, "MS2 60657, neue Hardware (seit der Bauteilknappheit)"),
}
GLEISBOX = Variante(0x0010, "gb2", "gb2ver", "016-gb2.bin", 6, "Gleisbox 60113/60116")

# Name, nach dem die MS2 fragt → Datei im Update-Ordner der CS3 (aus /usr/local/bin/event)
CS3_DATEIEN = {
    "ms2": "050-ms2.bin", "ms2x": "051-ms2.bin", "ms2y": "052-ms2.bin", "gb2": "016-gb2.bin", "gfp": "000-gfp.bin",
    "lokdb": "flashdb.ms2", "lang": "lang.ms2", "mfxdefs": "mfxdefs.ms2", "mfxbin": "mfxdefs.bin",
}
CS3_VERSIONEN = {
    "ms2ver": "050-ms2.bin", "ms2xver": "051-ms2.bin", "ms2yver": "052-ms2.bin", "gb2ver": "016-gb2.bin",
    "gfpver": "000-gfp.bin", "ldbver": "flashdb.ms2", "langver": "lang.ms2", "mfxver": "mfxdefs.ms2",
    "mfxbver": "mfxdefs.bin",
}


def crc_ccitt(daten: bytes, crc: int = 0xFFFF) -> int:
    for b in daten:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if crc & 0x8000 else (crc << 1) & 0xFFFF
    return crc


def aufgefuellt(daten: bytes) -> bytes:
    return daten + bytes(-len(daten) % 8)


def tausch_beheben(teile: list[bytes], crc: int) -> bytes | None:
    """Zwei benachbarte Rahmen zurücktauschen, wenn genau ein solcher Tausch die Prüfsumme stimmen lässt.

    Der CAN-Baustein des Pi (MCP2515) hat am 28.12.2026 zwei dicht folgende Rahmen vertauscht geliefert.
    """
    treffer = set()
    for i in range(len(teile) - 1):
        if teile[i] != teile[i + 1]:
            b = b"".join([*teile[:i], teile[i + 1], teile[i], *teile[i + 2:]])
            if crc_ccitt(b) == crc:
                treffer.add(b)
    return treffer.pop() if len(treffer) == 1 else None


def datenstrom(hash_: int, daten: bytes) -> list[Rahmen]:
    """Wie die CS3 eine Datei schickt: Kopf mit Länge und CRC, dann die Daten in 8-Byte-Rahmen."""
    voll = aufgefuellt(daten)
    kopf = len(daten).to_bytes(4, "big") + crc_ccitt(voll).to_bytes(2, "big")
    return [rahmen(BEFEHL_KONFIG_STROM, kopf, hash_=hash_)] + \
           [rahmen(BEFEHL_KONFIG_STROM, voll[i:i + 8], hash_=hash_) for i in range(0, len(voll), 8)]


def kopf_lesen(daten: bytes, v: Variante) -> tuple[int, int, int]:
    """Version (major, minor) und Gerätetyp aus dem Kopf eines Firmware-Abbilds."""
    k = daten[v.kopf:v.kopf + 4]
    if len(k) < 4:
        raise ValueError(f"{v.datei}: zu kurz für den Kopf an Offset {v.kopf}")
    return k[0], k[1], int.from_bytes(k[2:4], "big")


def versionstext(daten: bytes, v: Variante) -> bytes:
    """Antwort auf „ms2yver“ & Co., wie in GB2MS2Updater Issue #2 mitgeschnitten: .vhigh, .vlow, .bytes."""
    major, minor, _ = kopf_lesen(daten, v)
    return f" .vhigh={major}\n .vlow={minor}\n .bytes={len(daten)}\n".encode()


class Pruefung(NamedTuple):
    variante: Variante
    vorhanden: bool
    version: str
    typ_im_kopf: int | None
    groesse: int
    passt: bool
    hinweis: str


def pruefe_ordner(ordner: Path) -> list[Pruefung]:
    """Jedes MS2-Abbild muss in seinem Kopf genau den Gerätetyp tragen, für den die CS3 es ausgibt."""
    raus = []
    for v in [*VARIANTEN.values(), GLEISBOX]:
        pfad = ordner / v.datei
        if not pfad.exists():
            raus.append(Pruefung(v, False, "–", None, 0, False, "fehlt"))
            continue
        daten = pfad.read_bytes()
        try:
            major, minor, typ = kopf_lesen(daten, v)
        except ValueError as fehler:
            raus.append(Pruefung(v, True, "–", None, len(daten), False, str(fehler)))
            continue
        if v is GLEISBOX:                        # Gleisbox: Typ steht nicht im Kopf, nur die Version
            passt, hinweis = True, "Version aus dem Kopf (Offset 6), Typ nicht geprüft"
        else:
            passt = typ == v.typ
            hinweis = "Typ im Kopf passt" if passt else f"Typ im Kopf 0x{typ:04X} statt 0x{v.typ:04X} – nicht verwenden"
        raus.append(Pruefung(v, True, f"{major}.{minor}", None if v is GLEISBOX else typ, len(daten), passt, hinweis))
    return raus
