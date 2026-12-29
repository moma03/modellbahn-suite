#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
GBM-BLE Empfaenger fuer den Raspberry Pi.

Hoert passiv auf die Advertising-Pakete der Melder, wandelt sie in
Belegt-/Frei-Ereignisse um und reicht sie an eine frei waehlbare Senke weiter.

    python3 gbm_scanner.py --config melder.yaml

Voraussetzungen:  pip install bleak pyyaml
Der Pi braucht eingebautes Bluetooth (Zero W, 3, 4, 5). Kein Pairing, keine
Verbindung, kein Dienst auf dem Melder - es werden nur Broadcasts mitgelesen.

Selbsttest ohne Hardware:   python3 gbm_scanner.py --selftest
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import queue
import struct
import sys
import threading
import time
from dataclasses import dataclass
from typing import Callable, Dict, Optional

log = logging.getLogger("gbm")

COMPANY_ID = 0xFFFF          # SIG-Reservierung fuer Tests und Eigenbau
MAGIC = 0x47                 # 'G'
VERSION_1 = 0x01
VERSION_2 = 0x02
VERSION = VERSION_1          # Abwaertskompatibel: alter Name
LEN_V1 = 6                   # Nutzdaten ohne die 2 Byte Company ID
LEN_V2 = 11
PAYLOAD_LEN = LEN_V1

OFFLINE_AFTER_S = 3.0        # ohne Lebenszeichen gilt ein Melder als weg
                             # (der Melder sendet alle 500 ms)
MAX_UNKNOWN_NODES = 256      # Lernmodus: so viele fremde Melder merken wir uns

# Wiederholabstaende nach einem Fehler des Funkadapters (s), danach bleibt es
# beim letzten Wert.
BACKOFF_S = (1, 2, 5, 10)

FLAG_TRACK_POWER_MISSING = 0x01
FLAG_VRAW_MEASURED = 0x02

RESET_CAUSES = ((0x01, "Einschalten/Unterspannung"), (0x02, "Reset-Pin"),
                (0x04, "Watchdog"), (0x08, "Software"), (0x10, "CPU-Lockup"),
                (0x80, "sonstige"))


def backoff_delay(attempt: int) -> float:
    """Wartezeit vor dem Wiederholversuch Nummer `attempt` (0 = erster)."""
    return float(BACKOFF_S[min(max(attempt, 0), len(BACKOFF_S) - 1)])


def reset_cause_text(bits: Optional[int]) -> str:
    if bits is None:
        return ""
    names = [n for b, n in RESET_CAUSES if bits & b]
    return ", ".join(names) if names else "unbekannt"


# --------------------------------------------------------------------------
# Paketdekodierung
# --------------------------------------------------------------------------

@dataclass(frozen=True)
class Telegram:
    """Ein dekodiertes Melderpaket. Felder ab Version 2 sind bei v1 None."""
    version: int
    channels: int
    occupied: tuple           # (bool, ...) je Kanal
    counter: int              # Aenderungszaehler des Melders
    uptime_s: int
    boot_id: Optional[int] = None
    reset_cause: Optional[int] = None
    vraw_dv: Optional[int] = None          # Gleisspannung in 0,1 V, 255 = ueber 25,4 V
    track_power_ok: Optional[bool] = None
    vraw_measured: Optional[bool] = None


def decode(mfg_data: bytes) -> Optional[Telegram]:
    """Dekodiert die Manufacturer-Specific-Data OHNE die Company ID.

    Gibt None zurueck, wenn das Paket nicht zu diesem Protokoll gehoert -
    in der Luft liegt viel fremdes Zeug, das ist der Normalfall. Zu lange
    Pakete werden akzeptiert (Zusatzbytes ignoriert), zu kurze und unbekannte
    Versionen verworfen.
    """
    if len(mfg_data) < 2 or mfg_data[0] != MAGIC:
        return None
    version = mfg_data[1]
    if version == VERSION_1:
        if len(mfg_data) < LEN_V1:
            return None
    elif version == VERSION_2:
        if len(mfg_data) < LEN_V2:
            return None
    else:
        return None

    state, counter, uptime = struct.unpack("<BBH", mfg_data[2:LEN_V1])
    n = (state >> 4) & 0x0F
    if not 1 <= n <= 4:
        return None
    occupied = tuple(bool(state & (1 << i)) for i in range(n))
    if version == VERSION_1:
        return Telegram(version=1, channels=n, occupied=occupied,
                        counter=counter, uptime_s=uptime)

    boot_id, flags, reset, vraw = struct.unpack("<HBBB", mfg_data[6:LEN_V2])
    return Telegram(
        version=2, channels=n, occupied=occupied, counter=counter,
        uptime_s=uptime, boot_id=boot_id, reset_cause=reset,
        vraw_dv=vraw,
        track_power_ok=not (flags & FLAG_TRACK_POWER_MISSING),
        vraw_measured=bool(flags & FLAG_VRAW_MEASURED),
    )


# --------------------------------------------------------------------------
# Melderzustand
# --------------------------------------------------------------------------

@dataclass
class Node:
    address: str
    name: str
    contacts: list                     # Meldernummern je Kanal
    occupied: tuple = ()               # gehaltener Zustand je Kanal: True/False/None (unbekannt)
    counter: Optional[int] = None
    last_seen: float = 0.0
    online: bool = False
    rssi: Optional[int] = None
    missed_changes: int = 0
    stale_packets: int = 0
    event_channel: int = 0             # Kanal (1..4) des gerade gemeldeten Ereignisses
    uptime_s: Optional[int] = None
    reboots: int = 0
    boot_id: Optional[int] = None
    reset_cause: Optional[int] = None
    vraw_dv: Optional[int] = None
    track_power_ok: Optional[bool] = None
    vraw_measured: Optional[bool] = None


# occupied ist True (belegt), False (frei) oder None (unbekannt).
EventSink = Callable[[str, int, Optional[bool], "Node"], None]
StatusSink = Callable[["Node", bool], None]
RebootSink = Callable[["Node"], None]
PowerSink = Callable[["Node", bool], None]


class Registry:
    """Haelt die bekannten Melder und erzeugt daraus Ereignisse.

    Sicherheitsregel fuer das Stellwerk: "unbekannt" darf nie wie "frei"
    aussehen. Faellt ein Melder aus, werden deshalb alle seine Kanaele
    unbekannt (on_event mit occupied=None); der gehaltene Zustand ist dann
    ebenfalls unbekannt, sodass nach der Rueckkehr jeder Kanal neu gemeldet
    wird.
    """

    def __init__(self, mapping: Dict[str, dict], on_event: EventSink,
                 on_status: Optional[StatusSink] = None, strict: bool = False,
                 on_reboot: Optional[RebootSink] = None,
                 on_power: Optional[PowerSink] = None,
                 max_unknown: int = MAX_UNKNOWN_NODES):
        self.nodes: Dict[str, Node] = {}
        self.on_event = on_event
        self.on_status = on_status
        self.on_reboot = on_reboot
        self.on_power = on_power
        self.strict = strict            # True: unbekannte Adressen ignorieren
        self.max_unknown = max_unknown  # Obergrenze im Lernmodus
        self._unknown_count = 0
        self._cap_warned = False
        for addr, cfg in mapping.items():
            a = addr.upper()
            self.nodes[a] = Node(address=a,
                                 name=cfg.get("name", a),
                                 contacts=list(cfg.get("kontakte", [])))

    # -- Neustarterkennung --------------------------------------------------
    @staticmethod
    def _is_reboot(node: Node, tg: Telegram) -> bool:
        # v2: die Boot-ID ist massgebend, auch bei 0 -> 0. Gleiche ID mit
        # kleinerer Betriebszeit ist ein verspaetetes Paket, kein Neustart.
        if tg.boot_id is not None and node.boot_id is not None:
            return tg.boot_id != node.boot_id
        # v1 (oder v2 ohne bekannte Boot-ID): die Betriebszeit saettigt, sie
        # laeuft also nie rueckwaerts.
        if node.uptime_s is not None and tg.uptime_s < node.uptime_s:
            return True
        # v1: Zähler springt zurück, obwohl die Betriebszeit nicht gewachsen ist
        # (Neustart innerhalb derselben Sekunde, 0 -> 0).
        if (tg.boot_id is None and node.counter is not None
                and node.uptime_s is not None and tg.uptime_s <= node.uptime_s
                and ((tg.counter - node.counter) & 0xFF) > 128):
            return True
        return False

    # -- Eingang ------------------------------------------------------------
    def feed(self, address: str, tg: Telegram, rssi: Optional[int] = None) -> None:
        a = address.upper()
        node = self.nodes.get(a)
        if node is None:
            if self.strict:
                return
            if self._unknown_count >= self.max_unknown:
                # Gefaelschte Beacons duerfen den Speicher nicht endlos fuellen.
                if not self._cap_warned:
                    self._cap_warned = True
                    log.warning("Lernmodus: mehr als %d unbekannte Melder, "
                                "weitere werden ignoriert", self.max_unknown)
                return
            # Unbekannter Melder: aufnehmen, Kontaktnummern noch offen.
            node = Node(address=a, name=f"unbekannt {a}", contacts=[])
            self.nodes[a] = node
            self._unknown_count += 1

        node.last_seen = time.monotonic()
        node.rssi = rssi
        if not node.online:
            node.online = True
            if self.on_status:
                self.on_status(node, True)

        # Neustart erkennen, BEVOR der Aenderungszaehler ausgewertet wird.
        reboot = self._is_reboot(node, tg)
        if reboot:
            node.reboots += 1
            node.counter = None              # Zaehlerbasis verwerfen
        elif ((node.counter is not None and ((tg.counter - node.counter) & 0xFF) > 128)
              or (tg.boot_id is not None and tg.boot_id == node.boot_id
                  and node.uptime_s is not None and tg.uptime_s < node.uptime_s)):
            # Veraltetes Paket (verspaetet eingetroffen, gleicher Start): sein
            # Zustand ist aelter als der gehaltene und wird ignoriert.
            node.stale_packets += 1
            return

        node.uptime_s = tg.uptime_s
        if tg.version >= 2:
            node.boot_id = tg.boot_id
            node.reset_cause = tg.reset_cause
            node.vraw_dv = tg.vraw_dv
            node.vraw_measured = tg.vraw_measured
        if reboot and self.on_reboot:
            self.on_reboot(node)

        if tg.track_power_ok is not None:
            prev = node.track_power_ok
            node.track_power_ok = tg.track_power_ok
            if self.on_power and ((prev is not None and prev != tg.track_power_ok)
                                  or (prev is None and not tg.track_power_ok)):
                self.on_power(node, tg.track_power_ok)

        if node.counter is not None and tg.counter != node.counter:
            # Differenz > 1 heisst: ein Wechsel ist unterwegs verloren gegangen.
            # Der Zustand im Paket ist trotzdem der aktuelle, es fehlt uns also
            # nichts ausser der Zwischenstufe.
            delta = (tg.counter - node.counter) & 0xFF
            if delta > 1:
                node.missed_changes += delta - 1

        # Nur echte Aenderungen gegenueber dem gehaltenen Zustand melden. Der
        # gehaltene Zustand ist anfangs und nach Ausfall unbekannt (None),
        # daher meldet das erste Paket alle Kanaele; ein Neustart allein nicht.
        held = node.occupied
        changed = [i for i in range(tg.channels)
                   if i >= len(held) or held[i] != tg.occupied[i]]
        node.occupied = tg.occupied
        node.counter = tg.counter

        for i in changed:
            contact = node.contacts[i] if i < len(node.contacts) else -1
            node.event_channel = i + 1
            self.on_event(node.name, contact, tg.occupied[i], node)

    # -- Ausfallueberwachung ------------------------------------------------
    def check_offline(self) -> None:
        now = time.monotonic()
        for node in self.nodes.values():
            if node.online and now - node.last_seen > OFFLINE_AFTER_S:
                node.online = False
                node.counter = None
                held = node.occupied
                node.occupied = tuple(None for _ in held)   # alles unbekannt
                if self.on_status:
                    self.on_status(node, False)
                for i, state in enumerate(held):
                    if state is None:
                        continue
                    contact = node.contacts[i] if i < len(node.contacts) else -1
                    node.event_channel = i + 1
                    self.on_event(node.name, contact, None, node)


# --------------------------------------------------------------------------
# Senken
# --------------------------------------------------------------------------

def print_event(name: str, contact: int, occupied: Optional[bool], node: Node) -> None:
    ts = time.strftime("%H:%M:%S")
    if occupied is None:
        zustand = "UNBEKANNT"
    else:
        zustand = "BELEGT   " if occupied else "frei     "
    rssi = f"{node.rssi:4d} dBm" if node.rssi is not None else "   -    "
    # Ohne Kontaktnummer (Lernmodus) den Kanal zeigen: so ordnet man beim
    # Anlernen jeden Kanal seinem Abschnitt zu.
    wo = f"Kontakt {contact:<4d}" if contact >= 0 else f"Kanal {node.event_channel}   "
    print(f"{ts}  {name:<20s} {wo} {zustand}   {rssi}", flush=True)


def print_status(node: Node, online: bool) -> None:
    ts = time.strftime("%H:%M:%S")
    wort = "erreichbar" if online else "AUSGEFALLEN"
    print(f"{ts}  {node.name:<20s} -- {wort}", flush=True)


def print_reboot(node: Node) -> None:
    """Ein Melder, der staendig neu startet, hat ein Kontaktproblem am Gleis.

    Deshalb ist diese Meldung bei vielen Meldern die wertvollste Diagnose:
    sie zeigt auf die Stelle, an der die Speisung aussetzt.
    """
    ts = time.strftime("%H:%M:%S")
    ursache = reset_cause_text(node.reset_cause)
    zusatz = f" ({ursache})" if ursache else ""
    print(f"{ts}  {node.name:<20s} -- Neustart{zusatz}, insgesamt {node.reboots}", flush=True)


def print_power(node: Node, ok: bool) -> None:
    ts = time.strftime("%H:%M:%S")
    wort = "Gleisspannung wieder da" if ok else "Gleisspannung fehlt"
    print(f"{ts}  {node.name:<20s} -- {wort}", flush=True)


class _Frame:
    """Minimale Rahmenklasse, falls python-can nicht installiert ist."""

    def __init__(self, arbitration_id: int, data: bytes, is_extended_id: bool = True):
        self.arbitration_id = arbitration_id
        self.data = data
        self.is_extended_id = is_extended_id


class MaerklinCanSink:
    """Optional: Ereignisse als S88-Event in den Maerklin-CAN-Bus schieben.

    ACHTUNG - vor dem Produktiveinsatz gegen die eigene CAN-Anbindung pruefen.
    Maerklin dokumentiert das CAN-Protokoll zwar oeffentlich (cs2CAN-Protokoll
    2.0), die Byte-Belegung von Kommando 0x11 steht dort aber nicht im Detail.
    Die hier verwendete Belegung ist die in der Community gebraeuchliche:

        CAN-ID  = (0x11 << 17) | (1 << 16) | hash     (-> 0x0023xxxx)
        DLC 8:  Byte 0..3 Geraetekennung (UID)
                Byte 4..5 Kontaktkennung
                Byte 6    alter Zustand
                Byte 7    neuer Zustand

    Die ID stimmt mit mitgeschnittenen S88-Ereignisrahmen ueberein (0x0023xxxx).
    Trotzdem: einmal mit candump mithoeren, waehrend ein echter s88 einen
    Kontakt schaltet, und die Belegung vergleichen.

    Senden laeuft ueber eine Warteschlange und einen Hintergrundthread mit
    mindestens `min_gap_s` Abstand zwischen den Rahmen, damit ein Schwung
    gleichzeitiger Ereignisse (alle Melder starten nach Stromausfall neu) den
    Sendepuffer nicht ueberlaeuft. Fehler von bus.send (ENOBUFS, Netz weg) werden
    protokolliert und nie nach oben gereicht.

    Unbekannt (occupied=None) wird fail-safe als BELEGT gesendet. Mit
    unknown_as_occupied=False gaelte unbekannt als frei - nicht empfohlen.
    """

    def __init__(self, channel: str = "can0", device_uid: int = 0x47424D00,
                 unknown_as_occupied: bool = True, bus=None,
                 min_gap_s: float = 0.003, queue_size: int = 4096):
        if bus is None:
            import can  # python-can, nur importieren wenn wirklich benutzt
            bus = can.interface.Bus(channel=channel, interface="socketcan")
        try:
            import can as _can
            self._msg = _can.Message
        except ImportError:
            self._msg = _Frame
        self.bus = bus
        self.uid = device_uid
        self.hash = (((device_uid >> 16) ^ (device_uid & 0xFFFF)) & 0xFF7F) | 0x0300
        self.unknown_as_occupied = unknown_as_occupied
        self.min_gap_s = min_gap_s
        self.send_errors = 0
        self.dropped = 0
        self._last: Dict[int, int] = {}
        self._warned: set = set()
        self._last_err_log = 0.0
        self._q: queue.Queue = queue.Queue(maxsize=queue_size)
        self._thread = threading.Thread(target=self._worker, name="can-sink", daemon=True)
        self._thread.start()

    def __call__(self, name: str, contact: int, occupied: Optional[bool], node: Node) -> None:
        if not isinstance(contact, int) or not 0 <= contact <= 0xFFFF:
            key = (name, contact)
            if key not in self._warned:
                self._warned.add(key)
                if contact == -1:
                    log.warning("CAN: %s hat keine Kontaktnummer (-1), Ereignisse "
                                "werden nicht gesendet", name)
                else:
                    log.warning("CAN: Kontaktnummer %r von %s ausserhalb 0..65535, "
                                "wird nicht gesendet", contact, name)
            return
        if occupied is None:
            new = 1 if self.unknown_as_occupied else 0
        else:
            new = 1 if occupied else 0
        old = self._last.get(contact, 1 - new)
        self._last[contact] = new
        data = struct.pack(">IHBB", self.uid, contact, old, new)
        can_id = (0x11 << 17) | (1 << 16) | self.hash
        try:
            self._q.put_nowait(self._msg(arbitration_id=can_id, data=data,
                                         is_extended_id=True))
        except queue.Full:
            self.dropped += 1
            log.error("CAN: Warteschlange voll, Ereignis fuer Kontakt %d verworfen", contact)

    def _worker(self) -> None:
        last_send = 0.0
        while True:
            msg = self._q.get()
            try:
                if msg is None:
                    return
                wait = self.min_gap_s - (time.monotonic() - last_send)
                if wait > 0:
                    time.sleep(wait)
                try:
                    self.bus.send(msg)
                except Exception as exc:        # ENOBUFS, Netz weg, Bus-off ...
                    self.send_errors += 1
                    now = time.monotonic()
                    if now - self._last_err_log > 1.0:
                        self._last_err_log = now
                        log.error("CAN: Senden fehlgeschlagen: %s", exc)
                last_send = time.monotonic()
            finally:
                self._q.task_done()

    def flush(self, timeout: float = 2.0) -> bool:
        """Wartet, bis die Warteschlange abgearbeitet ist (v. a. fuer Tests)."""
        end = time.monotonic() + timeout
        while self._q.unfinished_tasks and time.monotonic() < end:
            time.sleep(0.002)
        return self._q.unfinished_tasks == 0

    def close(self) -> None:
        self._q.put(None)
        self._thread.join(timeout=2.0)
        try:
            self.bus.shutdown()
        except Exception:
            pass


# --------------------------------------------------------------------------
# Hauptschleife
# --------------------------------------------------------------------------

async def _sleep_checking(registry: Registry, seconds: float) -> None:
    """Warten, ohne die Ausfallueberwachung anzuhalten."""
    end = time.monotonic() + seconds
    while True:
        registry.check_offline()
        rest = end - time.monotonic()
        if rest <= 0:
            return
        await asyncio.sleep(min(1.0, rest))


async def _run_once(registry: Registry) -> None:
    from bleak import BleakScanner

    def detection(device, adv):
        raw = adv.manufacturer_data.get(COMPANY_ID)
        if not raw:
            return
        tg = decode(bytes(raw))
        if tg is not None:
            registry.feed(device.address, tg, adv.rssi)

    scanner = BleakScanner(detection_callback=detection)
    await scanner.start()
    print("Scanner laeuft. Abbruch mit Strg-C.", flush=True)
    try:
        while True:
            await asyncio.sleep(1.0)
            registry.check_offline()
    finally:
        try:
            await scanner.stop()
        except Exception as exc:
            log.warning("Scanner liess sich nicht sauber stoppen: %s", exc)


async def run(registry: Registry, min_stable_s: float = 30.0) -> None:
    """Scanner dauerhaft betreiben; bei Fehlern (Adapter weg, BlueZ neu
    gestartet ...) mit Wartezeit neu starten. Endet nur mit Strg-C."""
    attempt = 0
    while True:
        t0 = time.monotonic()
        try:
            await _run_once(registry)
        except (asyncio.CancelledError, KeyboardInterrupt):
            raise
        except Exception as exc:
            if time.monotonic() - t0 >= min_stable_s:
                attempt = 0
            delay = backoff_delay(attempt)
            attempt += 1
            log.error("Scanner-Fehler: %s - neuer Versuch in %.0f s", exc, delay)
            await _sleep_checking(registry, delay)


def load_config(path: str) -> Dict[str, dict]:
    import yaml
    with open(path, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f) or {}
    return {k.upper(): v for k, v in (cfg.get("melder") or {}).items()}


def setup_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(message)s",
                        datefmt="%H:%M:%S")


# --------------------------------------------------------------------------
# Selbsttest - prueft die Dekodierung und die Ereignislogik ohne Hardware
# --------------------------------------------------------------------------

def selftest() -> int:
    def pkt(state: int, counter: int, uptime: int) -> bytes:
        return struct.pack("<BBBBH", MAGIC, VERSION_1, state, counter, uptime)

    def pkt2(state: int, counter: int, uptime: int, boot: int = 0x1234,
             flags: int = 0x02, reset: int = 0x01, vraw: int = 150) -> bytes:
        return struct.pack("<BBBBHHBBB", MAGIC, VERSION_2, state, counter,
                           uptime, boot, flags, reset, vraw)

    fails = []
    logging.getLogger("gbm").setLevel(logging.CRITICAL)

    def check(name, cond):
        if not cond:
            fails.append(name)

    # Dekodierung v1
    tg = decode(pkt(0x21, 7, 1234))          # 2 Kanaele, Kanal 1 belegt
    check("dekodiert", tg is not None)
    check("kanalzahl", tg.channels == 2)
    check("zustand", tg.occupied == (True, False))
    check("zaehler", tg.counter == 7)
    check("betriebszeit", tg.uptime_s == 1234)
    check("v1 hat keine v2-felder", tg.boot_id is None and tg.vraw_dv is None
          and tg.track_power_ok is None and tg.reset_cause is None)

    check("fremdpaket verworfen", decode(b"\x01\x02\x03\x04\x05\x06") is None)
    check("kurzes paket verworfen", decode(b"\x47\x01") is None)
    check("leeres paket verworfen", decode(b"") is None)

    bad_version = bytearray(pkt(0x10, 0, 0))
    bad_version[1] = 0x99
    check("falsche version verworfen", decode(bytes(bad_version)) is None)

    bad_channels = bytearray(pkt(0x10, 0, 0))
    bad_channels[2] = 0x90            # 9 Kanaele gibt es nicht
    check("unplausible kanalzahl verworfen", decode(bytes(bad_channels)) is None)

    # Dekodierung v2
    t2 = decode(pkt2(0x41, 9, 300, boot=0xBEEF, flags=0x03, reset=0x05, vraw=255))
    check("v2 dekodiert", t2 is not None and t2.version == 2)
    check("v2 kanaele", t2.channels == 4 and t2.occupied == (True, False, False, False))
    check("v2 boot id", t2.boot_id == 0xBEEF)
    check("v2 vraw 255", t2.vraw_dv == 255)
    check("v2 reset bits", t2.reset_cause == 0x05)
    check("v2 gleisspannung fehlt", t2.track_power_ok is False)
    check("v2 vraw gemessen", t2.vraw_measured is True)
    t2b = decode(pkt2(0x20, 0, 0, flags=0x00))
    check("v2 gleisspannung ok", t2b.track_power_ok is True and t2b.vraw_measured is False)
    check("v2 zu kurz verworfen", decode(pkt2(0x20, 0, 0)[:-1]) is None)
    check("v2 mit zusatzbytes akzeptiert", decode(pkt2(0x20, 0, 0) + b"\xAA\xBB") is not None)
    check("v1 mit zusatzbytes akzeptiert", decode(pkt(0x20, 0, 0) + b"\xAA") is not None)
    check("unbekannte version 3 verworfen", decode(b"\x47\x03" + bytes(12)) is None)
    check("reset text", reset_cause_text(0x04) == "Watchdog"
          and reset_cause_text(0x05) == "Einschalten/Unterspannung, Watchdog")

    # Ereignislogik (v1)
    events, status = [], []
    reg = Registry(
        {"AA:BB:CC:DD:EE:FF": {"name": "Bahnhof 1", "kontakte": [11, 12]}},
        on_event=lambda n, c, o, nd: events.append((n, c, o)),
        on_status=lambda nd, on: status.append((nd.name, on)),
    )
    A = "AA:BB:CC:DD:EE:FF"
    reg.feed("aa:bb:cc:dd:ee:ff", decode(pkt(0x20, 1, 1)))   # beide frei
    check("erstmeldung meldet beide kanaele", len(events) == 2)
    check("online gemeldet", status == [("Bahnhof 1", True)])

    events.clear()
    reg.feed(A, decode(pkt(0x20, 1, 2)))   # Lebenszeichen, nichts neu
    check("lebenszeichen erzeugt kein ereignis", events == [])

    reg.feed(A, decode(pkt(0x21, 2, 3)))   # Kanal 1 belegt
    check("belegtmeldung", events == [("Bahnhof 1", 11, True)])

    events.clear()
    reg.feed(A, decode(pkt(0x22, 5, 4)))   # Kanal1 frei, Kanal2 belegt
    check("zwei wechsel erkannt", sorted(events) == [("Bahnhof 1", 11, False), ("Bahnhof 1", 12, True)])
    node = reg.nodes[A]
    check("verlorene wechsel gezaehlt", node.missed_changes == 2)

    # E6: veraltetes Paket (Zaehler weit zurueck, Betriebszeit nicht rueckwaerts)
    events.clear()
    reg.feed(A, decode(pkt(0x21, 3, 4)))   # delta = 254 > 128, Zeit nicht gewachsen
    check("v1 zaehler zurueck bei gleicher zeit = neustart", node.reboots == 1)
    node.reboots = 0

    # Neustart v1: Betriebszeit faellt zurueck, Zustand unveraendert
    events.clear()
    reboots = []
    reg.on_reboot = lambda nd: reboots.append(nd.name)
    node.counter = 5
    node.uptime_s = 4
    node.occupied = (False, True)
    reg.feed(A, decode(pkt(0x20, 0, 0)))   # frisch gestartet, Kanal 2 jetzt frei
    check("neustart erkannt", reboots == ["Bahnhof 1"])
    check("neustart gezaehlt", node.reboots == 1)
    check("nur echte aenderung nach neustart", events == [("Bahnhof 1", 12, False)])

    # Neustart ohne Zustandsaenderung: nichts melden
    events.clear()
    reboots.clear()
    reg.feed(A, decode(pkt(0x20, 0, 5)))
    reg.feed(A, decode(pkt(0x20, 0, 1)))   # uptime 5 -> 1: Neustart
    check("neustart ohne aenderung meldet nichts", events == [] and reboots == ["Bahnhof 1"])

    # Alter Ueberlauf-Sonderfall ist abgeschafft: Sprung 65000 -> 100 ist ein Neustart
    reboots.clear()
    reg.feed(A, decode(pkt(0x20, 0, 65000)))
    reboots.clear()
    reg.feed(A, decode(pkt(0x20, 0, 100)))
    check("rueckwaertssprung ist immer neustart", reboots == ["Bahnhof 1"])

    # E1: Ausfall -> unbekannt
    status.clear()
    events.clear()
    node.last_seen -= OFFLINE_AFTER_S + 1
    reg.check_offline()
    check("ausfall gemeldet", status == [("Bahnhof 1", False)])
    check("ausfall setzt alle kanaele unbekannt",
          events == [("Bahnhof 1", 11, None), ("Bahnhof 1", 12, None)])
    check("gehaltener zustand unbekannt", node.occupied == (None, None))
    events.clear()
    node.last_seen -= OFFLINE_AFTER_S + 1
    reg.check_offline()
    check("zweiter check meldet nicht doppelt", events == [])
    reg.feed(A, decode(pkt(0x20, 3, 200)))
    check("rueckkehr meldet alle kanaele neu",
          sorted(events) == [("Bahnhof 1", 11, False), ("Bahnhof 1", 12, False)])

    # ---- Version 2 ----
    ev2, rb2, pw2 = [], [], []
    reg3 = Registry(
        {A: {"name": "V2", "kontakte": [1, 2]}},
        on_event=lambda n, c, o, nd: ev2.append((c, o)),
        on_reboot=lambda nd: rb2.append((nd.boot_id, nd.reset_cause)),
        on_power=lambda nd, ok: pw2.append(ok))
    n3 = reg3.nodes[A]
    reg3.feed(A, decode(pkt2(0x20, 1, 0, boot=0x1111)))
    check("v2 erstpaket", len(ev2) == 2 and rb2 == [])
    check("v2 felder am node", n3.boot_id == 0x1111 and n3.vraw_dv == 150
          and n3.reset_cause == 1 and n3.track_power_ok is True and n3.vraw_measured is True)
    check("v2 kein ereignis fuer power ok beim start", pw2 == [])

    # Neustart ueber Boot-ID bei Betriebszeit 0 -> 0
    ev2.clear()
    reg3.feed(A, decode(pkt2(0x20, 0, 0, boot=0x2222, reset=0x04)))
    check("boot-id-neustart 0->0", rb2 == [(0x2222, 0x04)])
    check("neustart zaehlt", n3.reboots == 1)
    check("neustart ohne aenderung emittiert nichts", ev2 == [])

    # Gleiche Boot-ID, kleinere Betriebszeit: veraltet, kein Neustart
    reg3.feed(A, decode(pkt2(0x20, 0, 50, boot=0x2222)))
    rb2.clear()
    ev2.clear()
    sp = n3.stale_packets
    reg3.feed(A, decode(pkt2(0x21, 0, 3, boot=0x2222)))
    check("v2 gleiche boot-id + kleinere zeit = stale, kein neustart",
          rb2 == [] and n3.stale_packets == sp + 1 and ev2 == []
          and n3.occupied == (False, False) and n3.uptime_s == 50)
    # Neue Boot-ID bei hoeherer Betriebszeit: Neustart
    reg3.feed(A, decode(pkt2(0x20, 0, 900, boot=0x3333)))
    check("v2 neue boot-id + hoehere zeit = neustart", len(rb2) == 1 and n3.reboots == 2)
    reg3.feed(A, decode(pkt2(0x20, 0, 50, boot=0x2222)))
    reg3.feed(A, decode(pkt2(0x20, 0, 50, boot=0x2222)))
    rb2.clear()

    # Saettigung: 65535 -> 65535 kein Neustart
    reg3.feed(A, decode(pkt2(0x20, 0, 65535, boot=0x2222)))
    rb2.clear()
    reg3.feed(A, decode(pkt2(0x20, 0, 65535, boot=0x2222)))
    check("saettigung ist kein neustart", rb2 == [])

    # E6 stale in v2: gleiche Boot-ID, Zaehler weit zurueck, Zeit gleich
    reg3.feed(A, decode(pkt2(0x21, 10, 65535, boot=0x2222)))   # Kanal 1 belegt
    ev2.clear()
    seen = n3.last_seen
    n3.last_seen -= 5
    reg3.feed(A, decode(pkt2(0x20, 9, 65535, boot=0x2222)))   # delta 255 -> veraltet
    check("stale ignoriert zustand", ev2 == [] and n3.occupied == (True, False))
    check("stale zaehlt", n3.stale_packets == sp + 2)
    check("stale aktualisiert last_seen", n3.last_seen > seen - 5)
    check("zaehlerbasis bleibt nach stale", n3.counter == 10)

    # Gleisspannung
    reg3.feed(A, decode(pkt2(0x21, 10, 65535, boot=0x2222, flags=0x03)))
    check("power fehlt gemeldet", pw2 == [False])
    reg3.feed(A, decode(pkt2(0x21, 10, 65535, boot=0x2222, flags=0x03)))
    check("power nur bei aenderung", pw2 == [False])
    reg3.feed(A, decode(pkt2(0x21, 10, 65535, boot=0x2222, flags=0x02)))
    check("power wieder da", pw2 == [False, True])

    # Lernmodus begrenzt
    reg4 = Registry({}, on_event=lambda *a: None, max_unknown=3)
    for i in range(10):
        reg4.feed(f"11:22:33:44:55:{i:02X}", decode(pkt(0x10, 0, 0)))
    check("lernmodus begrenzt", len(reg4.nodes) == 3)

    # unbekannter Melder
    reg2 = Registry({}, on_event=lambda *a: None, strict=True)
    reg2.feed("11:22:33:44:55:66", decode(pkt(0x10, 0, 0)))
    check("strict ignoriert unbekannte", reg2.nodes == {})

    # Backoff
    check("backoff", [backoff_delay(i) for i in range(6)] == [1, 2, 5, 10, 10, 10])

    # ---- CAN-Senke mit Fake-Bus ----
    class FakeBus:
        def __init__(self, fail=False):
            self.fail, self.sent, self.times = fail, [], []

        def send(self, msg):
            self.times.append(time.monotonic())
            if self.fail:
                raise OSError(105, "No buffer space available")
            self.sent.append(msg)

    logging.getLogger("gbm").setLevel(logging.CRITICAL)
    dummy = Node(address="X", name="X", contacts=[])
    bus = FakeBus()
    sink = MaerklinCanSink(bus=bus)
    for c in range(8):
        sink("X", c, True, dummy)
    sink("X", 3, None, dummy)
    sink("X", 4, False, dummy)
    sink("X", -1, True, dummy)
    sink("X", -1, True, dummy)
    sink("X", 70000, True, dummy)
    sink("X", 65535, True, dummy)
    sink("X", 0, True, dummy)
    check("can flush", sink.flush())
    check("can anzahl", len(bus.sent) == 8 + 2 + 2)       # -1 und 70000 uebersprungen
    gaps = [b - a for a, b in zip(bus.times, bus.times[1:])]
    check("can abstand >= 3 ms", gaps and min(gaps) >= 0.003)
    check("can id", bus.sent[0].arbitration_id & 0xFFFF0000 == 0x00230000)
    check("unbekannt als belegt", bus.sent[8].data[7] == 1 and bus.sent[8].data[6] == 1)
    check("frei gesendet", bus.sent[9].data[7] == 0 and bus.sent[9].data[6] == 1)
    check("kontakt 65535 ok", bus.sent[10].data[4:6] == b"\xff\xff")
    check("kontaktnummer wird einmal gewarnt", len([w for w in sink._warned]) == 2)
    sink.close()
    fbus = FakeBus(fail=True)
    fsink = MaerklinCanSink(bus=fbus)
    try:
        for c in range(5):
            fsink("X", c, True, dummy)
        ok = fsink.flush()
        raised = False
    except Exception:
        ok, raised = False, True
    check("senden-fehler nicht propagiert", ok and not raised)
    check("fehler gezaehlt, thread lebt", fsink.send_errors == 5 and fsink._thread.is_alive())
    fgaps = [b - a for a, b in zip(fbus.times, fbus.times[1:])]
    check("abstand auch bei fehlern", fgaps and min(fgaps) >= 0.003)
    fsink.close()
    flag_sink = MaerklinCanSink(bus=FakeBus(), unknown_as_occupied=False)
    flag_sink("X", 1, None, dummy)
    flag_sink.flush()
    check("flag unknown_as_occupied=False sendet frei", flag_sink.bus.sent[0].data[7] == 0)
    flag_sink.close()

    if fails:
        print("FEHLGESCHLAGEN: " + ", ".join(fails))
        return 1
    print("Selbsttest bestanden.")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="GBM-BLE Empfaenger")
    ap.add_argument("--config", default="melder.yaml", help="Zuordnung Adresse -> Meldernummer")
    ap.add_argument("--strict", action="store_true",
                    help="unbekannte Melderadressen ignorieren statt anzuzeigen")
    ap.add_argument("--selftest", action="store_true", help="Logik ohne Hardware pruefen")
    args = ap.parse_args()

    if args.selftest:
        return selftest()

    setup_logging()
    try:
        mapping = load_config(args.config)
    except FileNotFoundError:
        print(f"Konfiguration {args.config} nicht gefunden - starte im Lernmodus, "
              f"alle gefundenen Melder werden angezeigt.", file=sys.stderr)
        mapping = {}

    registry = Registry(mapping, on_event=print_event, on_status=print_status,
                        strict=args.strict, on_reboot=print_reboot,
                        on_power=print_power)
    try:
        asyncio.run(run(registry))
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
