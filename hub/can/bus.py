"""CAN-Rahmen, die Busse (SocketCAN, UDP, Simulation) und die Sendesperre.

Rahmen-ID (29 Bit): Prio (4) | Befehl (8) | Antwortbit | Hash (16)  →  id = befehl << 17 | antwort << 16 | hash.
Zubehör (0x0B): D0–D3 UID, D4 Stellung (0 rot, 1 grün, 2 gelb, 3 weiß), D5 Strom (1 an, 0 aus).
UID der Zubehöradressen: MM 0x3000 + (Adresse − 1), DCC 0x3800 + (Adresse − 1).

Zubehör- und Gleisspannungsrahmen sind Byte für Byte die des Stellwerks (maerklin.py, Hash 0x4711), weil sie
auf der echten Anlage erprobt sind. Lokrahmen tragen den Hash aus der eigenen UID.
"""
from __future__ import annotations

import logging
import os
import queue
import select
import socket
import struct
from typing import NamedTuple

from gemeinsam import lokformat

log = logging.getLogger("hub.can.bus")

SYSTEM, TEMPO, RICHTUNG, FUNKTION, ZUBEHOER = 0x00, 0x04, 0x05, 0x06, 0x0B
PING, BOOTLOADER, KONFIG = 0x18, 0x1B, 0x20
STOP, GO, HALT, NOTHALT = 0, 1, 2, 3
EIGENE_UID = 0x46414852
HASH_STELLWERK = 0x4711
UID_BASIS = {"mm": 0x3000, "dcc": 0x3800}
ZUBEHOER_ADRESSEN = {"mm": 1024, "dcc": 2048}


def hash_aus_uid(uid: int) -> int:
    """UID_hoch XOR UID_tief, dann Bit 7 = 0 und Bits 8, 9 = 1."""
    return (((uid >> 16) ^ (uid & 0xFFFF)) & ~0x0080) | 0x0300


HASH = hash_aus_uid(EIGENE_UID)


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
        """Wie bei cansend: 00164711#000030000101"""
        return f"{self.can_id:08X}#{self.daten.hex().upper()}"


def rahmen(befehl: int, daten: bytes, antwort: bool = False, hash_: int = HASH) -> Rahmen:
    return Rahmen((befehl << 17) | (int(antwort) << 16) | hash_, bytes(daten))


def _vier(zahl: int) -> bytes:
    return zahl.to_bytes(4, "big")


def system(unterbefehl: int, lok: int = 0) -> Rahmen:
    hash_ = HASH_STELLWERK if unterbefehl in (STOP, GO) else HASH
    return rahmen(SYSTEM, _vier(lok) + bytes([unterbefehl]), hash_=hash_)


def tempo(lok: int, wert: int | None = None) -> Rahmen:
    """Ohne Wert: Abfrage."""
    return rahmen(TEMPO, _vier(lok) + (b"" if wert is None else wert.to_bytes(2, "big")))


def richtung(lok: int, wert: int | None = None) -> Rahmen:
    return rahmen(RICHTUNG, _vier(lok) + (b"" if wert is None else bytes([wert])))


def funktion(lok: int, nr: int, wert: int | None = None) -> Rahmen:
    return rahmen(FUNKTION, _vier(lok) + bytes([nr] if wert is None else [nr, wert]))


def uid_von(protokoll: str, adresse: int) -> int:
    if protokoll not in UID_BASIS or not 1 <= adresse <= ZUBEHOER_ADRESSEN[protokoll]:
        raise ValueError(f"keine Zubehöradresse: {protokoll} {adresse}")
    return UID_BASIS[protokoll] + adresse - 1


def adresse_von(uid: int) -> tuple[str, int] | None:
    for name, basis in UID_BASIS.items():
        if basis <= uid < basis + ZUBEHOER_ADRESSEN[name]:
            return name, uid - basis + 1
    return None


def zubehoer(protokoll: str, adresse: int, stellung: int, strom: bool) -> Rahmen:
    daten = _vier(uid_von(protokoll, adresse)) + bytes([stellung, int(strom)])
    return rahmen(ZUBEHOER, daten, hash_=HASH_STELLWERK)


# Startfolge für eine Gleisbox ohne MS2/CS (aus can2lan, wie das Stellwerk)
GLEISBOX_START = (Rahmen(0x00360301, bytes([0, 0, 0, 0, 0x11])), Rahmen(0x00000301, bytes([0, 0, 0, 0, 0x08, 0x07])))


# ---------------------------------------------------------------- Sendesperre

class Gesperrt(Exception):
    """Dieser Rahmen darf nie (oder gerade nicht) gesendet werden."""


def erlaubt(r: Rahmen) -> bool:
    """Die eigenen Rahmen: System Stop/Go/Halt/Nothalt, Tempo, Richtung, Funktion, Abfragen und Zubehör."""
    d = r.daten
    if r.can_id >> 16 != r.befehl << 1 or len(d) < 4:          # nie Antworten, nie mit Prio
        return False
    nummer = int.from_bytes(d[:4], "big")
    if r.befehl == ZUBEHOER:
        return r.hash == HASH_STELLWERK and len(d) == 6 and adresse_von(nummer) is not None and d[4] <= 3 and d[5] <= 1
    ist_lok = lokformat.aus_can_id(nummer) is not None
    if r.befehl == SYSTEM:
        if len(d) != 5:
            return False
        if nummer == 0:
            return d[4] in (STOP, GO, HALT) and r.hash == (HASH if d[4] == HALT else HASH_STELLWERK)
        return ist_lok and d[4] == NOTHALT and r.hash == HASH
    if not ist_lok or r.hash != HASH:
        return False
    if r.befehl == TEMPO:
        return len(d) == 4 or (len(d) == 6 and int.from_bytes(d[4:], "big") <= 1000)
    if r.befehl == RICHTUNG:
        return len(d) == 4 or (len(d) == 5 and d[4] <= 3)
    if r.befehl == FUNKTION:
        return len(d) in (5, 6) and d[4] <= 31 and (len(d) == 5 or d[5] <= 31)
    return False


# Was die MS2 Helper Suite unter „exklusiv“ roh senden darf
PROFILE = {
    "ms2-lesen": lambda r: (r.befehl == PING and not r.daten) or (r.befehl == KONFIG and len(r.daten) == 8),
    "ms2-bootloader": lambda r: r.befehl == BOOTLOADER,
}


def erlaubt_roh(r: Rahmen, profil: str) -> bool:
    return 0 <= r.can_id < 1 << 25 and len(r.daten) <= 8 and not r.antwort and PROFILE[profil](r)


class Waechter:
    """Der einzige Weg auf den Bus."""

    def __init__(self, bus: "Bus", *, nur_lesen: bool = False, gleisbox_starten: bool = False):
        self.bus, self.nur_lesen, self.gleisbox_starten = bus, nur_lesen, gleisbox_starten

    def senden(self, r: Rahmen, profil: str | None = None) -> None:
        if profil:
            gut = erlaubt_roh(r, profil)
        else:
            gut = erlaubt(r) or (self.gleisbox_starten and r in GLEISBOX_START)
        if self.nur_lesen or not gut:
            raise Gesperrt(f"Senden gesperrt: {r.text()}")
        self.bus.senden(r)


# ---------------------------------------------------------------- Busse

class BusFehler(Exception):
    pass


class Bus:
    name = "bus"
    simulation = False

    def oeffnen(self) -> None: ...
    def senden(self, r: Rahmen) -> None: ...
    def empfangen(self, zeit: float) -> Rahmen | None: ...
    def schliessen(self) -> None: ...

    def stoerung(self) -> str | None:
        """Warum der offene Bus nicht mehr geht, oder None."""
        return None


class SocketCanBus(Bus):
    """Linux-SocketCAN, z. B. can0 am CAN-HAT. Die Schnittstelle richtet der Pi ein (250 kbit/s)."""
    FORMAT = "=IB3x8s"
    EFF, RTR, ERR = 0x80000000, 0x40000000, 0x20000000

    def __init__(self, schnittstelle: str = "can0"):
        self.name = schnittstelle
        self._sock = None

    def stoerung(self) -> str | None:
        pfad = f"/sys/class/net/{self.name}"
        if not os.path.exists(pfad):
            return f"{self.name} fehlt – CAN-HAT und dtoverlay in config.txt prüfen"
        try:
            with open(f"{pfad}/flags") as f:
                flags = int(f.read().strip(), 16)
        except (OSError, ValueError):
            return None
        return None if flags & 1 else f"{self.name} ist nicht aktiv – ip link set {self.name} up type can bitrate 250000"

    def oeffnen(self) -> None:
        if not hasattr(socket, "AF_CAN"):
            raise BusFehler("SocketCAN gibt es nur unter Linux")
        grund = self.stoerung()
        if grund:
            raise BusFehler(grund)
        s = socket.socket(socket.AF_CAN, socket.SOCK_RAW, socket.CAN_RAW)
        try:
            s.bind((self.name,))
        except OSError as f:
            s.close()
            raise BusFehler(f"{self.name}: {f.strerror or f}") from f
        self._sock = s

    def senden(self, r: Rahmen) -> None:
        try:
            self._sock.send(struct.pack(self.FORMAT, r.can_id | self.EFF, len(r.daten), r.daten.ljust(8, b"\0")))
        except (OSError, AttributeError) as f:
            raise BusFehler(f"{self.name}: senden fehlgeschlagen ({f})") from f

    def empfangen(self, zeit: float) -> Rahmen | None:
        try:
            if not select.select([self._sock], [], [], zeit)[0]:
                return None
            roh = self._sock.recv(16)
        except (OSError, ValueError, TypeError) as f:
            raise BusFehler(f"{self.name}: {f}") from f
        can_id, dlc, daten = struct.unpack(self.FORMAT, roh)
        if can_id & (self.RTR | self.ERR) or not can_id & self.EFF:
            return None
        return Rahmen(can_id & 0x1FFFFFFF, daten[:min(dlc, 8)])

    def schliessen(self) -> None:
        if self._sock:
            self._sock.close()
            self._sock = None


class UdpBus(Bus):
    """CS2/CS3 oder can2lan: CAN-Rahmen als 13-Byte-Pakete, gesendet an 15731, empfangen auf 15730."""
    FORMAT = ">IB8s"

    def __init__(self, host: str, sende_port: int = 15731, empfangs_port: int = 15730):
        self.name = f"udp:{host}"
        self.ziel = (host, sende_port)
        self.empfangs_port = empfangs_port
        self._rx = self._tx = None
        self._wartend: list[Rahmen] = []

    def oeffnen(self) -> None:
        rx = tx = None
        try:
            rx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            rx.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            rx.bind(("", self.empfangs_port))
            tx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            tx.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        except OSError as f:
            for s in (rx, tx):
                if s:
                    s.close()
            raise BusFehler(f"{self.name}: {f.strerror or f}") from f
        self._rx, self._tx, self._wartend = rx, tx, []

    def senden(self, r: Rahmen) -> None:
        try:
            self._tx.sendto(struct.pack(self.FORMAT, r.can_id, len(r.daten), r.daten.ljust(8, b"\0")), self.ziel)
        except (OSError, AttributeError) as f:
            raise BusFehler(f"{self.name}: senden fehlgeschlagen ({f})") from f

    def empfangen(self, zeit: float) -> Rahmen | None:
        if not self._wartend:
            try:
                if not select.select([self._rx], [], [], zeit)[0]:
                    return None
                paket = self._rx.recv(1300)
            except (OSError, ValueError, TypeError) as f:
                raise BusFehler(f"{self.name}: {f}") from f
            for i in range(0, len(paket) - 12, 13):            # ein Paket kann mehrere Rahmen tragen
                can_id, dlc, daten = struct.unpack(self.FORMAT, paket[i:i + 13])
                self._wartend.append(Rahmen(can_id & 0x1FFFFFFF, daten[:min(dlc, 8)]))
        return self._wartend.pop(0) if self._wartend else None

    def schliessen(self) -> None:
        for s in (self._rx, self._tx):
            if s:
                s.close()
        self._rx = self._tx = None


class SimBus(Bus):
    """Simulierte Gleisbox: merkt sich den Zustand und antwortet wie die echte. `fremd()` spielt eine MS2."""
    simulation = True
    BOX_HASH, MS2_HASH = 0x7B31, 0x775E

    def __init__(self):
        self.name = "simulation"
        self.gesendet: list[Rahmen] = []
        self.stumm = False               # antwortet nicht
        self.weg = False                 # „Schnittstelle verschwunden“
        self.unbekannt: set[int] = set()  # Loks, die die Box nicht kennt
        self.loks: dict[int, dict] = {}
        self._ein: queue.Queue[Rahmen] = queue.Queue()

    def oeffnen(self) -> None:
        self._da()

    def _da(self) -> None:
        if self.weg:
            raise BusFehler("Simulation: Schnittstelle getrennt")

    def stoerung(self) -> str | None:
        return "Simulation: Schnittstelle getrennt" if self.weg else None

    def senden(self, r: Rahmen) -> None:
        self._da()
        self.gesendet.append(r)
        log.debug("SIM gesendet %s", r.text())
        if not self.stumm:
            self._antworten(r)

    def einspeisen(self, r: Rahmen) -> None:
        self._ein.put(r)

    def empfangen(self, zeit: float) -> Rahmen | None:
        self._da()
        try:
            return self._ein.get(timeout=zeit) if zeit else self._ein.get_nowait()
        except queue.Empty:
            return None

    def _lok(self, nummer: int) -> dict:
        return self.loks.setdefault(nummer, {"tempo": 0, "richtung": 1, "funktionen": {}})

    def _antworten(self, r: Rahmen) -> None:
        d, befehl = r.daten, r.befehl
        nummer = int.from_bytes(d[:4], "big") if len(d) >= 4 else 0
        if befehl == SYSTEM and len(d) == 5:
            if d[4] == HALT:
                for l in self.loks.values():
                    l["tempo"] = 0
            elif d[4] == NOTHALT:
                self._lok(nummer)["tempo"] = 0
        elif befehl in (TEMPO, RICHTUNG, FUNKTION) and nummer not in self.unbekannt:
            lok = self._lok(nummer)
            if befehl == TEMPO:
                if len(d) == 6:
                    lok["tempo"] = int.from_bytes(d[4:], "big")
                else:
                    d += lok["tempo"].to_bytes(2, "big")
            elif befehl == RICHTUNG:
                if len(d) == 5:
                    neu = 3 - lok["richtung"] if d[4] == 3 else d[4] or lok["richtung"]
                    if neu != lok["richtung"]:
                        lok["richtung"], lok["tempo"] = neu, 0
                else:
                    d += bytes([lok["richtung"]])
            elif len(d) == 6:
                lok["funktionen"][d[4]] = d[5]
            elif len(d) == 5:
                d += bytes([lok["funktionen"].get(d[4], 0)])
        self._ein.put(rahmen(befehl, d, True, self.BOX_HASH))

    def fremd(self, r: Rahmen) -> None:
        """Ein Befehl einer MS2: erst ihr Rahmen, dann die Antwort der Box."""
        r = rahmen(r.befehl, r.daten, False, self.MS2_HASH)
        self._ein.put(r)
        if not self.stumm:
            self._antworten(r)


def bus_aus_text(text: str) -> Bus:
    """'can:can0', 'udp:<host>[:sendeport:empfangsport]' oder 'sim'."""
    art, _, rest = text.partition(":")
    if art == "can":
        return SocketCanBus(rest or "can0")
    if art == "udp" and rest:
        teile = rest.split(":")
        return UdpBus(teile[0], *(int(p) for p in teile[1:3]))
    if art == "sim" and not rest:
        return SimBus()
    raise ValueError(f"unbekannter Bus {text!r} – erwartet can:can0, udp:<host> oder sim")
