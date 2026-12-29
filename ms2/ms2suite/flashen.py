"""(Übernommen aus ms2-retter, dort am 15.10.2026 erprobt.) Firmware in den Bootloader einer MS2 schieben – so wie es eine Zentrale tut (Befehl 0x1B).

Ablauf (GBerts gb2-update für die 60653, am Bootloader einer 60657 am 15.10.2026 beobachtet):
  Abfrage      0x1B, leer                     → jeder Bootloader antwortet 0x1B/A: UID, Version, Typ
  Block wählen 0x1B, UID 44 nr                → Antwort UID 44 nr (bestätigt) oder UID F1/F2 (abgelehnt)
  Daten        0x1B, Hash 0x0300 + Teil, 8 Byte je Rahmen, 128 Rahmen je 1-KiB-Block
  Block-CRC    0x1B, UID 88 crc (CRC-CCITT, Start 0xFFFF, über den ganzen Block)
                                              → Antwort UID 88 (geschrieben) oder UID F1/F2
  Ende         0x1B, 00000000 F5, dann 00000000 11 (alle Bootloader starten)

Geschrieben wird vom letzten Block zum ersten: Der erste trägt Version und Gerätetyp und kommt zuletzt.
Bricht etwas ab, bleibt das Programm unvollständig und die MS2 im Bootloader – wie vorher.

Blocknummern: Bild-Block n heißt im Protokoll 4 + n, wie bei GBert für die 60653. Am 15.10.2026 an
einer 60657 (Typ 0x0033) nachgeprüft: Blöcke 0–3 lehnt ihr Bootloader schon beim Wählen mit 0xF1 ab,
obwohl das Bild (bei 0xFFFC0000 gelinkt) dort Code hat – die 4 ist also Protokoll, nicht Flash.
Passt dazu: In GB2MS2Updater Issue #2 prüft eine 60657 den Kopf in „Block 4“ und lehnt das falsche
Abbild mit 0xF2 ab.
"""
from __future__ import annotations

import time
from typing import Callable

from .can import Rahmen, rahmen
from .firmware import crc_ccitt

BEFEHL = 0x1B
HASH = 0x4711
BLOCK = 1024
STARTBLOCK = 4            # Protokoll-Blocknummer des ersten Bild-Blocks


class Abbruch(Exception):
    pass


def bloecke(bild: bytes, groesse: int = BLOCK) -> list[bytes]:
    """In Blöcke teilen, den letzten mit 0xFF auffüllen (gelöschter Flash)."""
    voll = bild + b"\xff" * (-len(bild) % groesse)
    return [voll[i:i + groesse] for i in range(0, len(voll), groesse)]


class Flasher:
    def __init__(self, bus, uid: int, typ: int, bild: bytes, *, startblock: int = STARTBLOCK, pause: float = 0.02,
                 warten: float = 5.0, protokoll: Callable[[str], None] = print, versuche: int = 3):
        self.bus, self.uid, self.typ = bus, uid, typ
        self.bloecke = bloecke(bild)
        self.startblock, self.pause, self.warten = startblock, pause, warten
        self.protokoll, self.versuche = protokoll, versuche
        self.uid_bytes = uid.to_bytes(4, "big")

    def _senden(self, r: Rahmen) -> None:
        self.bus.senden(r)
        if self.pause:
            time.sleep(self.pause)

    def _antwort(self, passt: Callable[[bytes], bool], was: str) -> bytes:
        """Auf eine Bootloader-Antwort dieser MS2 warten; F1/F2 heißt abgelehnt."""
        ende = time.monotonic() + self.warten
        while time.monotonic() < ende:
            r = self.bus.empfangen(max(0.0, ende - time.monotonic()))
            if not r or r.befehl != BEFEHL or not r.antwort or r.daten[:4] != self.uid_bytes:
                continue
            d = r.daten
            if len(d) == 5 and d[4] in (0xF1, 0xF2, 0xF3):
                raise Abbruch(f"{was}: abgelehnt mit 0x{d[4]:02X}")
            if passt(d):
                return d
        raise Abbruch(f"{was}: keine Antwort in {self.warten:.0f} s")

    def abfragen(self) -> tuple[int, int, int]:
        self._senden(rahmen(BEFEHL, b"", hash_=HASH))
        d = self._antwort(lambda d: len(d) == 8, "Bootloader-Abfrage")
        major, minor, typ = d[4], d[5], int.from_bytes(d[6:8], "big")
        self.protokoll(f"Bootloader UID {self.uid:08X}: Version {major}.{minor}, Typ 0x{typ:04X}")
        if typ != self.typ:
            raise Abbruch(f"Gerätetyp 0x{typ:04X}, erwartet 0x{self.typ:04X} – falsche Firmware, nichts geschrieben")
        return major, minor, typ

    def waehlen(self, nr: int) -> None:
        self._senden(rahmen(BEFEHL, self.uid_bytes + bytes([0x44, nr]), hash_=HASH))
        self._antwort(lambda d: len(d) == 6 and d[4] == 0x44 and d[5] == nr, f"Block {nr} wählen")

    def schreiben(self, nr: int, block: bytes) -> None:
        for teil in range(len(block) // 8):
            self._senden(rahmen(BEFEHL, block[teil * 8:teil * 8 + 8], hash_=0x0300 + teil))
        crc = crc_ccitt(block)
        self._senden(rahmen(BEFEHL, self.uid_bytes + bytes([0x88]) + crc.to_bytes(2, "big"), hash_=HASH))
        self._antwort(lambda d: len(d) == 5 and d[4] == 0x88, f"Block {nr} (CRC 0x{crc:04X})")

    def probe(self) -> None:
        """Nur abfragen und den letzten Block wählen – es werden keine Daten geschrieben."""
        self.abfragen()
        nr = self.startblock + len(self.bloecke) - 1
        self.waehlen(nr)
        self.protokoll(f"Block {nr} gewählt und bestätigt – Probe fertig, nichts geschrieben")

    def flashen(self) -> None:
        self.abfragen()
        gesamt = len(self.bloecke)
        beginn = time.monotonic()
        for i in reversed(range(gesamt)):
            nr = self.startblock + i
            for versuch in range(1, self.versuche + 1):
                try:
                    self.waehlen(nr)
                    self.schreiben(nr, self.bloecke[i])
                    break
                except Abbruch as fehler:
                    if versuch == self.versuche:
                        raise
                    self.protokoll(f"  {fehler} – Versuch {versuch + 1}")
            fertig = gesamt - i
            if fertig % 8 == 0 or i == 0:
                dauer = time.monotonic() - beginn
                self.protokoll(f"  {fertig}/{gesamt} Blöcke, noch etwa {dauer / fertig * (gesamt - fertig):.0f} s")
        self._senden(rahmen(BEFEHL, bytes(4) + b"\xf5", hash_=HASH))
        time.sleep(0.002)
        self._senden(rahmen(BEFEHL, bytes(4) + b"\x11", hash_=HASH))
        self.protokoll("Alle Blöcke geschrieben, Ende markiert, Start gesendet")
