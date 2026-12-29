"""Märklin-CAN-Rahmen, candump-Mitschnitte und die Sendesperre. Den Bus selbst hat der Bahn-Dienst (siehe bus.py).

Übernommen aus ms2-retter, ergänzt um Hash und Sendesperre.

Rahmen-ID (29 Bit): Prio (4) | Befehl (8) | Antwortbit | Hash (16)  →  id = befehl << 17 | antwort << 16 | hash.
Gesendet wird in der Suite nur durch einen `Waechter`, der alles ablehnt, was der Auftrag nicht braucht.
"""
from __future__ import annotations

import re
import time
from typing import Iterator, NamedTuple


class Rahmen(NamedTuple):
    can_id: int               # 29 Bit, ohne SocketCAN-Flags
    daten: bytes

    @property
    def befehl(self) -> int:
        return (self.can_id >> 17) & 0xFF

    @property
    def antwort(self) -> bool:
        return bool((self.can_id >> 16) & 1)

    @property
    def hash(self) -> int:
        return self.can_id & 0xFFFF

    def text(self) -> str:
        """Wie bei cansend: 00304711#"""
        return f"{self.can_id:08X}#{self.daten.hex().upper()}"


def rahmen(befehl: int, daten: bytes, antwort: bool = False, hash_: int = 0x4711) -> Rahmen:
    return Rahmen((befehl << 17) | (int(antwort) << 16) | hash_, bytes(daten))


CANDUMP_L = re.compile(r"(?:\((?P<zeit>[\d.]+)\)\s+)?\S*\s*(?P<id>[0-9A-Fa-f]{3,8})#(?P<daten>[0-9A-Fa-f]*)")
CANDUMP_TA = re.compile(r"\((?P<datum>[\d-]+ [\d:.]+)\)\s+\S+\s+(?P<id>[0-9A-Fa-f]{8})\s+\[(?P<dlc>\d)\]\s+(?P<daten>(?:[0-9A-Fa-f]{2}\s*)*)")


def aus_datei(pfad: str) -> Iterator[tuple[Rahmen, float]]:
    """Rahmen aus `candump -L` (… can0 00304711#) oder `candump -tA` (… can0  00304711   [0]); # leitet Kommentare ein."""
    with open(pfad, encoding="utf-8", errors="replace") as f:
        for zeile in f:
            if zeile.lstrip().startswith("#"):
                continue
            t = CANDUMP_TA.search(zeile)
            if t:
                datum, _, bruch = t["datum"].partition(".")
                zeit = time.mktime(time.strptime(datum, "%Y-%m-%d %H:%M:%S")) + float("0." + (bruch or "0"))
                yield Rahmen(int(t["id"], 16) & 0x1FFFFFFF, bytes.fromhex(t["daten"].replace(" ", ""))), zeit
                continue
            m = CANDUMP_L.search(zeile)
            if m:
                yield Rahmen(int(m["id"], 16) & 0x1FFFFFFF, bytes.fromhex(m["daten"])), float(m["zeit"] or time.time())


def als_candump(r: Rahmen, zeit: float, schnittstelle: str = "can0") -> str:
    """Eine Zeile im Format von `candump -L` – so lassen sich Mitschnitte später erneut auswerten."""
    return f"({zeit:.6f}) {schnittstelle} {r.text()}"


def hash_aus_uid(uid: int) -> int:
    """Protokoll 2.0, 1.2.4: obere XOR untere 16 Bit, Bits 7–9 fest 0b110."""
    x = (uid >> 16) ^ (uid & 0xFFFF)
    return ((x << 3) & 0xFC00) | 0x0300 | (x & 0x7F)


class Gesperrt(Exception):
    """Dieser Rahmen darf in diesem Auftrag nicht gesendet werden."""


def nur_lesen(r: Rahmen) -> bool:
    """Sicherung: nur die Ping-Frage (0x18, leer) und Konfig-Anfragen (0x20) – nie Antworten, nie Fahrbefehle."""
    return not r.antwort and ((r.befehl == 0x18 and not r.daten) or (r.befehl == 0x20 and len(r.daten) == 8))


def nur_bootloader(r: Rahmen) -> bool:
    return not r.antwort and r.befehl == 0x1B


class Waechter:
    """Bus mit Sendesperre. `aufnahme` bekommt jeden gesendeten und empfangenen Rahmen als candump-Zeile."""

    def __init__(self, bus, erlaubt, aufnahme: list | None = None):
        self.bus, self.erlaubt, self.aufnahme = bus, erlaubt, aufnahme

    def _merken(self, r: Rahmen) -> None:
        if self.aufnahme is not None:
            self.aufnahme.append(als_candump(r, time.time()))

    def senden(self, r: Rahmen) -> None:
        if not self.erlaubt(r):
            raise Gesperrt(f"Senden gesperrt: {r.text()}")
        self.bus.senden(r)
        self._merken(r)

    def empfangen(self, zeit: float) -> Rahmen | None:
        r = self.bus.empfangen(zeit)
        if r:
            self._merken(r)
        return r
