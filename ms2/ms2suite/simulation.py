"""Simulierte Anlage zum Ausprobieren ohne Hardware: Gleisbox, eine MS2 als Hauptgerät oder eine im Bootloader.

Die Antworten folgen den Forschungsnotizen (GBerts clone-ms2-loco, Protokoll 2.0) und beim Bootloader dem
Mitschnitt vom 15.10.2026. Ob eine echte MS2 mit 5.6 beim Lesen genauso antwortet, zeigt erst der Test am Gerät.
"""
from __future__ import annotations

import collections
import time

from .can import Rahmen, hash_aus_uid, rahmen
from .firmware import crc_ccitt, datenstrom

UID = 0x4D530001
GLEISBOX = 0x47420001


def _zeilen(*zeilen: str) -> bytes:
    """Wie die MS2: jede Zeile mit Leerzeichen auf 8 Byte auffüllen."""
    return b"".join((z + "\n").encode("latin-1").ljust(-(-len(z + "\n") // 8) * 8, b" ") for z in zeilen)


def lok(name: str, adresse: int, typ: str, funktionen: dict[int, int], volumen: int = 64, vmax: int = 255) -> bytes:
    z = ["[lokomotive]", "lok", f" .uid=0x{adresse:x}", f" .name={name}", f" .adresse=0x{adresse:x}", f" .typ={typ}",
         " .av=15", " .bv=12", f" .volume={volumen}", " .velocity=0", " .richtung=0", f" .vmax={vmax}", " .vmin=5"]
    for n in range(16):
        z += [" .fkt", f" ..typ={funktionen.get(n, 0)}", " ..dauer=0", " ..wert=0"]
    for n in range(16, 32):
        z += [" .fkt2", f" ..typ2={funktionen.get(n, 0)}", " ..dauer2=0", " ..wert2=0"]
    return _zeilen(*z)


def beispiel_loks() -> dict[bytes, bytes]:
    loks = [("BR 218 217-8", 24, "mm2_prg", {0: 1, 1: 5, 2: 138, 4: 8}), ("E 103 113", 3, "mm2_prg", {0: 1, 3: 7}),
            ("Köf II", 44, "mm2_dil8", {0: 1}), ("BR 52 Kabine", 52, "dcc", {0: 1, 2: 5, 9: 11, 17: 134, 22: 20}),
            ("Schienenbus 798", 98, "dcc", {0: 1, 2: 138}), ("V 200 058", 20, "mm2_prg", {0: 1, 2: 5, 3: 138})]
    return {n.encode("latin-1"): lok(n, a, t, f) for n, a, t, f in loks}


def schein_firmware(typ: int = 0x0033) -> bytes:
    """Kein Märklin-Code: nur ein Kopf mit Version und Typ und ein Zählmuster."""
    return bytes([5, 6]) + typ.to_bytes(2, "big") + bytes((i * 7) & 0xFF for i in range(6000))


class SimAnlage:
    def __init__(self, loks: dict[bytes, bytes] | None = None, *, version=(5, 6), typ=0x0033, bootloader=False,
                 zentrale=False, zweite_ms2=False, stop=False, stumm=False, verfaelschen=False, verlieren=False,
                 tempo: float = 0.0):
        self.loks = beispiel_loks() if loks is None else loks
        self.version, self.typ, self.bootloader = version, typ, bootloader
        self.zentrale, self.zweite_ms2, self.stop = zentrale, zweite_ms2, stop
        self.stumm, self.verfaelschen, self.verlieren, self.tempo = stumm, verfaelschen, verlieren, tempo
        self.raus: collections.deque[Rahmen] = collections.deque()
        self.gesendet: list[Rahmen] = []
        self.frage: list[bytes] = []
        self.flash: dict[int, bytes] = {}
        self.block, self.puffer, self.lesungen = None, b"", 0
        self.hash = hash_aus_uid(UID)

    # -- Bus --------------------------------------------------------------------------------------------------
    def senden(self, r: Rahmen) -> None:
        self.gesendet.append(r)
        if r.befehl == 0x18 and not r.antwort and not r.daten:
            self._ping()
        elif r.befehl == 0x20 and not r.antwort and not self.bootloader:
            self._konfig(r)
        elif r.befehl == 0x1B and not r.antwort:
            self._boot(r)

    def empfangen(self, zeit: float) -> Rahmen | None:
        if self.raus:
            if self.tempo:
                time.sleep(self.tempo)
            return self.raus.popleft()
        time.sleep(min(zeit, 0.005))
        return None

    def schliessen(self) -> None:
        pass

    # -- Ping -------------------------------------------------------------------------------------------------
    def _melden(self, uid: int, version, typ: int) -> None:
        d = uid.to_bytes(4, "big") + bytes(version) + typ.to_bytes(2, "big")
        self.raus.append(rahmen(0x18, d, antwort=True, hash_=hash_aus_uid(uid)))

    def _ping(self) -> None:
        if self.stop:
            self.raus.append(rahmen(0x00, bytes(5), hash_=self.hash))
        self._melden(GLEISBOX, (1, 39), 0x0010)
        if not self.bootloader:
            self._melden(UID, self.version, self.typ)
        if self.zweite_ms2:
            self._melden(UID + 1, (3, 121), 0x0033)
        if self.zentrale:
            self._melden(0x43530001, (4, 2), 0xFFFF)

    # -- Lokdaten ---------------------------------------------------------------------------------------------
    def _konfig(self, r: Rahmen) -> None:
        if self.stumm:
            return
        self.frage.append(r.daten)
        if self.frage[0] == b"lokliste":
            z = ["[lokliste]", " .dv=0"]
            for i, n in enumerate(self.loks):
                z += [f" .idx={i}", " .llindex=0", f" .name={n.decode('latin-1')}", f" .crc={1000 + i}"]
            daten = _zeilen(*z)
        elif self.frage[0].rstrip(b"\0") == b"lokinfo":
            if len(self.frage) < 3:
                return
            name = b"".join(self.frage[1:3]).rstrip(b"\0")
            daten = next((d for n, d in self.loks.items() if n[:16] == name), b"")
            self.lesungen += 1
        else:
            self.frage = []
            return
        self.frage = []
        self.raus.append(rahmen(0x20, r.daten, antwort=True, hash_=self.hash))
        if not daten:
            return
        strom = datenstrom(r.hash, daten)
        if self.verfaelschen:
            strom[2] = Rahmen(strom[2].can_id, b"\xff" * 8)
        if self.verlieren:
            del strom[3]
        self.raus.extend(strom)

    # -- Bootloader -------------------------------------------------------------------------------------------
    def _boot(self, r: Rahmen) -> None:
        def antwort(uid: int, rest: bytes) -> None:
            self.raus.append(rahmen(0x1B, uid.to_bytes(4, "big") + rest, antwort=True, hash_=hash_aus_uid(uid)))

        d, u = r.daten, UID.to_bytes(4, "big")
        if not d:
            antwort(GLEISBOX, bytes([0, 1, 0, 0x10]))
        if not self.bootloader:
            return
        if not d:
            antwort(UID, bytes([0, 1]) + self.typ.to_bytes(2, "big"))
        elif r.hash & 0xFF00 == 0x0300 and len(d) == 8:
            self.puffer += d
        elif d[:4] == u and len(d) == 6 and d[4] == 0x44:
            if d[5] < 4:                                   # 0–3 nimmt der echte Bootloader nicht an
                antwort(UID, b"\xf1")
                return
            self.block, self.puffer = d[5], b""
            antwort(UID, bytes([0x44, d[5]]))
        elif d[:4] == u and len(d) == 7 and d[4] == 0x88:
            if crc_ccitt(self.puffer) != int.from_bytes(d[5:7], "big"):
                antwort(UID, b"\xf2")
                return
            self.flash[self.block] = self.puffer
            antwort(UID, b"\x88")
        elif d == bytes(4) + b"\x11" and self.flash:
            self.bootloader = False                        # startet mit dem neuen Programm
