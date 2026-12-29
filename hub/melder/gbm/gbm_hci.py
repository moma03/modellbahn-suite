#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
GBM-BLE Empfaenger ueber den rohen HCI-Socket, ohne BlueZ und ohne D-Bus.

Warum
-----
Der Empfaenger in gbm_scanner.py geht ueber bleak und damit ueber BlueZ.
Bei vielen Meldern ist das der Flaschenhals, nicht die Luft: BlueZ legt fuer
jedes gesehene Geraet ein Objekt an - auch fuer jedes Handy und jeden
Kopfhoerer in Reichweite - und schickt pro Advertising ein D-Bus-Signal.

Dieser Empfaenger liest die LE-Advertising-Reports direkt vom HCI-Socket des
Controllers und filtert in wenigen Zeilen auf die eigene Company-ID. Damit
verschiebt sich die Grenze um mindestens eine Groessenordnung.

Betrieb
-------
    sudo systemctl stop bluetooth          # BlueZ aus dem Weg raeumen
    sudo python3 gbm_hci.py --config melder.yaml

Ohne root geht es nicht: der Socket braucht CAP_NET_RAW. Dauerhaft sauberer
als sudo ist

    sudo setcap 'cap_net_raw,cap_net_admin+eip' $(readlink -f $(which python3))

Pruefen ohne Hardware
---------------------
    python3 gbm_hci.py --selftest             # Parser gegen echte Byte-Rahmen
    python3 gbm_hci.py --lasttest 100         # 100 Melder simulieren
"""

from __future__ import annotations

import argparse
import errno
import logging
import os
import struct
import sys
import time
from typing import Dict, Iterator, Optional, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gbm_scanner import (COMPANY_ID, OFFLINE_AFTER_S, Registry, Telegram,  # noqa: E402
                         backoff_delay, decode, load_config, print_event,
                         print_power, print_reboot, print_status, setup_logging)

log = logging.getLogger("gbm")

# --------------------------------------------------------------------------
# HCI-Konstanten (aus include/net/bluetooth/hci.h des Linux-Kernels)
# --------------------------------------------------------------------------

AF_BLUETOOTH = 31
BTPROTO_HCI = 1
HCI_CHANNEL_RAW = 0
HCI_CHANNEL_USER = 1

SOL_HCI = 0
HCI_FILTER = 2

HCI_COMMAND_PKT = 0x01
HCI_EVENT_PKT = 0x04

EVT_CMD_COMPLETE = 0x0E
EVT_CMD_STATUS = 0x0F
EVT_LE_META = 0x3E

LE_ADVERTISING_REPORT = 0x02
LE_EXT_ADVERTISING_REPORT = 0x0D

OGF_HOST_CTL = 0x03
OCF_RESET = 0x0003
OGF_LE_CTL = 0x08
OCF_LE_SET_SCAN_PARAMETERS = 0x000B
OCF_LE_SET_SCAN_ENABLE = 0x000C

ADDR_TYPE_NAME = {0: "public", 1: "random", 2: "public-id", 3: "random-id"}


class HciError(OSError):
    """Der Controller hat einen Befehl abgelehnt oder nicht beantwortet."""


def opcode(ogf: int, ocf: int) -> int:
    return (ogf << 10) | ocf


def parse_cmd_result(data: bytes) -> Optional[Tuple[int, int, bool]]:
    """Zerlegt Command Complete / Command Status in (Opcode, Status, ist_status_ereignis).

    Command Complete: 04 0E len ncmd op_lo op_hi status ...
    Command Status:   04 0F 04  status ncmd op_lo op_hi
    Alles andere gibt None.
    """
    if len(data) < 3 or data[0] != HCI_EVENT_PKT:
        return None
    evt, plen = data[1], data[2]
    body = data[3:3 + plen]
    if evt == EVT_CMD_COMPLETE and len(body) >= 4:
        return struct.unpack("<H", body[1:3])[0], body[3], False
    if evt == EVT_CMD_STATUS and len(body) >= 4:
        return struct.unpack("<H", body[2:4])[0], body[0], True
    return None


# --------------------------------------------------------------------------
# Rahmen zerlegen - das hier ist der Teil, der sich ohne Hardware testen laesst
# --------------------------------------------------------------------------

def parse_ad(payload: bytes) -> Dict[int, bytes]:
    """Zerlegt die AD-Struktur eines Advertisings in {Typ: Daten}.

    Aufbau je Element: [Laenge][Typ][Daten...], wobei Laenge den Typ mitzaehlt.
    Ein Laengenbyte 0 beendet die Liste regulaer - Controller fuellen den Rest
    des Puffers gern mit Nullen auf.
    """
    out: Dict[int, bytes] = {}
    i = 0
    n = len(payload)
    while i < n:
        length = payload[i]
        if length == 0:
            break
        if i + 1 + length > n:
            break                      # abgeschnitten, Rest verwerfen
        out[payload[i + 1]] = payload[i + 2:i + 1 + length]
        i += 1 + length
    return out


def format_addr(raw: bytes) -> str:
    """Die 6 Adressbytes kommen little endian ueber HCI."""
    return ":".join(f"{b:02X}" for b in reversed(raw))


def parse_hci_packet(data: bytes) -> Iterator[Tuple[str, int, int, bytes]]:
    """Liefert (Adresse, Adresstyp, RSSI, AD-Nutzdaten) je Advertising-Report.

    Alles, was kein LE Advertising Report ist, wird still verworfen - auf dem
    Socket liegen auch Command-Complete-Antworten und fremde Ereignisse.
    """
    if len(data) < 3 or data[0] != HCI_EVENT_PKT:
        return
    evt, plen = data[1], data[2]
    body = data[3:3 + plen]
    if evt != EVT_LE_META or len(body) < 2:
        return
    subevent, num_reports = body[0], body[1]
    if subevent != LE_ADVERTISING_REPORT:
        # Extended Advertising (0x0D) hat ein anderes Format. Unsere Melder
        # senden Legacy-Advertising, deshalb hier bewusst nicht behandelt.
        return

    i = 2
    for _ in range(num_reports):
        if i + 9 > len(body):
            return
        _event_type = body[i]
        addr_type = body[i + 1]
        addr = body[i + 2:i + 8]
        dlen = body[i + 8]
        i += 9
        if i + dlen + 1 > len(body):
            return
        ad_data = body[i:i + dlen]
        rssi = struct.unpack("<b", body[i + dlen:i + dlen + 1])[0]
        i += dlen + 1
        yield format_addr(addr), addr_type, rssi, ad_data


def telegram_from_ad(ad_data: bytes) -> Optional[Telegram]:
    """Holt das Melder-Telegramm aus den AD-Strukturen, sonst None."""
    mfg = parse_ad(ad_data).get(0xFF)
    if not mfg or len(mfg) < 2:
        return None
    if struct.unpack("<H", mfg[:2])[0] != COMPANY_ID:
        return None
    return decode(mfg[2:])


# --------------------------------------------------------------------------
# Rahmen bauen - fuer den Lasttest, und als lebende Dokumentation des Formats
# --------------------------------------------------------------------------

def build_adv_report(addr: str, mfg_payload: bytes, rssi: int = -60,
                     addr_type: int = 1) -> bytes:
    """Baut einen HCI LE Advertising Report, wie ihn der Controller liefert."""
    raw_addr = bytes(reversed(bytes(int(x, 16) for x in addr.split(":"))))
    mfg = struct.pack("<H", COMPANY_ID) + mfg_payload
    ad = bytes([2, 0x01, 0x04]) + bytes([len(mfg) + 1, 0xFF]) + mfg
    report = (bytes([0x03, addr_type]) + raw_addr + bytes([len(ad)]) + ad
              + struct.pack("<b", rssi))
    body = bytes([LE_ADVERTISING_REPORT, 1]) + report
    return bytes([HCI_EVENT_PKT, EVT_LE_META, len(body)]) + body


def build_mfg_payload(state: int, counter: int, uptime: int) -> bytes:
    return struct.pack("<BBBBH", 0x47, 0x01, state, counter, uptime)


def build_mfg_payload_v2(state: int, counter: int, uptime: int, boot_id: int = 0x1234,
                         flags: int = 0x02, reset_cause: int = 0x01, vraw_dv: int = 150) -> bytes:
    return struct.pack("<BBBBHHBBB", 0x47, 0x02, state, counter, uptime,
                       boot_id, flags, reset_cause, vraw_dv)


# --------------------------------------------------------------------------
# Socket
# --------------------------------------------------------------------------

class HciScanner:
    """Duenne Huelle um den HCI-Socket.

    Es werden zwei Kanaele versucht:
      USER  - exklusiver Zugriff, BlueZ fasst den Adapter nicht an. Verlangt,
              dass der Adapter vorher unten ist (hciconfig hciX down), und
              dass die Python-Version das Binden mit Kanalnummer kann.
      RAW   - klassischer Weg, funktioniert ueberall, aber BlueZ redet
              moeglicherweise mit. Deshalb bluetoothd stoppen.
    """

    def __init__(self, dev_id: int = 0, passive: bool = True,
                 interval_ms: float = 60.0, window_ms: float = 60.0):
        import socket as _socket
        self._socket = _socket
        self.dev_id = dev_id
        self.passive = passive
        self.interval = int(interval_ms / 0.625)
        self.window = int(window_ms / 0.625)
        self.sock = None
        self.channel = None

    # -- Auf- und Abbau -----------------------------------------------------
    def open(self) -> None:
        s = self._socket
        last_err = None
        for channel in (HCI_CHANNEL_USER, HCI_CHANNEL_RAW):
            try:
                sock = s.socket(AF_BLUETOOTH, s.SOCK_RAW, BTPROTO_HCI)
                try:
                    sock.bind((self.dev_id, channel))
                except TypeError:
                    # Aeltere Python-Versionen nehmen nur die Geraetenummer;
                    # das ist dann immer Kanal RAW.
                    if channel != HCI_CHANNEL_RAW:
                        sock.close()
                        continue
                    sock.bind((self.dev_id,))
                self.sock, self.channel = sock, channel
                break
            except OSError as exc:
                last_err = exc
                try:
                    sock.close()
                except Exception:
                    pass
        if self.sock is None:
            exc_cls = PermissionError if isinstance(last_err, PermissionError) else OSError
            raise exc_cls(
                getattr(last_err, "errno", None) or errno.ENODEV,
                f"HCI-Socket auf hci{self.dev_id} liess sich nicht oeffnen: {last_err}. "
                f"Als root starten, und fuer den USER-Kanal vorher "
                f"'sudo hciconfig hci{self.dev_id} down' ausfuehren."
            ) from last_err

        try:
            if self.channel == HCI_CHANNEL_RAW:
                self._set_filter()
            else:
                self._cmd_wait(OGF_HOST_CTL, OCF_RESET, b"", timeout=2.0)
            self._drain()
        except BaseException:
            self.close()
            raise

    def _set_filter(self) -> None:
        """Nur HCI-Ereignisse durchlassen, und davon nur das LE-Meta-Ereignis."""
        type_mask = 1 << HCI_EVENT_PKT
        event_mask = (1 << EVT_CMD_COMPLETE) | (1 << EVT_CMD_STATUS)
        # EVT_LE_META ist 0x3E und passt nicht mehr in die unteren 32 Bit;
        # der Kernel nimmt dafuer das hoechste Bit der zweiten Maskenhaelfte.
        flt = struct.pack("<IIIH", type_mask, event_mask, 1 << (EVT_LE_META - 32), 0)
        self.sock.setsockopt(SOL_HCI, HCI_FILTER, flt)

    def _cmd(self, ogf: int, ocf: int, params: bytes) -> None:
        pkt = struct.pack("<BHB", HCI_COMMAND_PKT, opcode(ogf, ocf), len(params)) + params
        self.sock.send(pkt)

    def _cmd_wait(self, ogf: int, ocf: int, params: bytes, timeout: float = 1.0) -> None:
        """Befehl senden und die Antwort des Controllers pruefen.

        Ein Status ungleich 0 oder ausbleibende Antwort ist ein Fehler (HciError)
        und loest in run() den Wiederholweg aus. Fremde Pakete (Advertising-
        Reports, Antworten auf andere Befehle) werden beim Warten verworfen.
        """
        self._cmd(ogf, ocf, params)
        op = opcode(ogf, ocf)
        deadline = time.monotonic() + timeout
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise HciError(errno.ETIMEDOUT, f"keine Antwort auf HCI-Befehl 0x{op:04X}")
            self.sock.settimeout(remaining)
            try:
                data = self.sock.recv(1024)
            except (TimeoutError, self._socket.timeout):
                raise HciError(errno.ETIMEDOUT, f"keine Antwort auf HCI-Befehl 0x{op:04X}")
            if not data:
                raise HciError(errno.ENETDOWN, "HCI-Socket geschlossen")
            res = parse_cmd_result(data)
            if res is None or res[0] != op:
                continue
            _op, status, is_status_evt = res
            if status != 0:
                raise HciError(errno.EIO, f"HCI-Befehl 0x{op:04X} abgelehnt, Status 0x{status:02X}")
            if not is_status_evt:
                return

    def _drain(self) -> None:
        self.sock.setblocking(False)
        try:
            while True:
                self.sock.recv(1024)
        except (BlockingIOError, OSError):
            pass
        self.sock.setblocking(True)

    def start_scan(self) -> None:
        # Ein noch laufender Scan (vorheriger Lauf) wuerde die Parameter mit
        # "Command Disallowed" ablehnen; Fehler beim Abschalten sind egal.
        try:
            self._cmd_wait(OGF_LE_CTL, OCF_LE_SET_SCAN_ENABLE, struct.pack("<BB", 0x00, 0x00))
        except HciError:
            pass
        scan_type = 0x00 if self.passive else 0x01
        # Passiv scannen: wir fordern keine Scan-Response an. Die Melder haben
        # keine, und aktives Scannen wuerde nur unnoetig Luftzeit kosten.
        self._cmd_wait(OGF_LE_CTL, OCF_LE_SET_SCAN_PARAMETERS,
                       struct.pack("<BHHBB", scan_type, self.interval, self.window, 0x01, 0x00))
        # Zweites Byte 0x00 = Duplikatfilter AUS. Das ist entscheidend: mit
        # Filter wuerden die Lebenszeichen unterdrueckt.
        self._cmd_wait(OGF_LE_CTL, OCF_LE_SET_SCAN_ENABLE, struct.pack("<BB", 0x01, 0x00))

    def stop_scan(self, quiet: bool = False) -> None:
        if self.sock is None:
            return
        try:
            self._cmd(OGF_LE_CTL, OCF_LE_SET_SCAN_ENABLE, struct.pack("<BB", 0x00, 0x00))
        except OSError:
            if not quiet:
                raise

    def close(self) -> None:
        try:
            self.stop_scan(quiet=True)
        except Exception:
            pass
        finally:
            if self.sock is not None:
                try:
                    self.sock.close()
                except OSError:
                    pass
                self.sock = None

    def packets(self, timeout: float = 1.0) -> Iterator[bytes]:
        self.sock.settimeout(timeout)
        while True:
            try:
                data = self.sock.recv(1024)
            except (TimeoutError, self._socket.timeout):
                return
            except OSError as exc:
                if exc.errno == errno.EAGAIN:
                    return
                raise                       # Adapter weg, Netz unten ... -> run() erholt sich
            if not data:
                raise HciError(errno.ENETDOWN, "HCI-Socket geschlossen")
            yield data


# --------------------------------------------------------------------------
# Betrieb
# --------------------------------------------------------------------------

class Stats:
    def __init__(self):
        self.hci_packets = 0
        self.own_telegrams = 0
        self.foreign = 0
        self.t0 = time.monotonic()

    def line(self) -> str:
        dt = max(time.monotonic() - self.t0, 1e-6)
        return (f"[{dt:7.0f}s]  HCI {self.hci_packets/dt:7.1f}/s   "
                f"eigene {self.own_telegrams/dt:7.1f}/s   "
                f"fremd {self.foreign/dt:7.1f}/s")


def _serve(scanner, registry: Registry, dev_id: int, stats_every: float) -> None:
    """Pakete lesen, bis ein Fehler auftritt (OSError) oder Strg-C kommt."""
    kanal = "USER (exklusiv)" if scanner.channel == HCI_CHANNEL_USER else "RAW"
    print(f"Scanner laeuft auf hci{dev_id}, Kanal {kanal}. Abbruch mit Strg-C.", flush=True)

    stats = Stats()
    next_check = time.monotonic() + 1.0
    next_stats = time.monotonic() + stats_every if stats_every else float("inf")
    while True:
        for data in scanner.packets(timeout=0.5):
            stats.hci_packets += 1
            for addr, _atype, rssi, ad in parse_hci_packet(data):
                tg = telegram_from_ad(ad)
                if tg is None:
                    stats.foreign += 1
                else:
                    stats.own_telegrams += 1
                    registry.feed(addr, tg, rssi)
        now = time.monotonic()
        if now >= next_check:
            registry.check_offline()
            next_check = now + 1.0
        if now >= next_stats:
            print(stats.line(), flush=True)
            next_stats = now + stats_every


def run(registry: Registry, dev_id: int, stats_every: float = 0.0,
        scanner_factory=HciScanner, sleep=time.sleep, min_stable_s: float = 30.0) -> None:
    """Dauerbetrieb: bei jedem OSError (Adapter weg, ENODEV, ENETDOWN, abgelehnter
    HCI-Befehl ...) schliessen, warten (1, 2, 5, 10, 10 ... s), neu oeffnen und
    den Scan neu starten. Endet nur mit Strg-C. Ein PermissionError beim ersten
    Start wird durchgereicht (hilfreiche Meldung in main()).

    Waehrend der Wartezeit laeuft die Ausfallueberwachung weiter, damit die
    Melder auch bei totem Adapter nach OFFLINE_AFTER_S auf unbekannt gehen.
    """
    attempt = 0
    started_once = False
    while True:
        scanner = scanner_factory(dev_id=dev_id)
        t0 = time.monotonic()
        try:
            scanner.open()
            scanner.start_scan()
            started_once = True
            _serve(scanner, registry, dev_id, stats_every)
        except PermissionError:
            if not started_once:
                raise
            err = sys.exc_info()[1]
        except OSError as exc:
            err = exc
        finally:
            scanner.close()
        if time.monotonic() - t0 >= min_stable_s:
            attempt = 0
        delay = backoff_delay(attempt)
        attempt += 1
        log.error("HCI-Fehler: %s - neuer Versuch in %.0f s", err, delay)
        rest = delay
        while rest > 0:
            registry.check_offline()
            step = min(1.0, rest)
            sleep(step)
            rest -= step


# --------------------------------------------------------------------------
# Selbsttest
# --------------------------------------------------------------------------

def selftest() -> int:
    fails = []

    def check(name, cond):
        if not cond:
            fails.append(name)

    # Ein echter Rahmen, so wie der Controller ihn liefert
    frame = build_adv_report("E1:2A:7C:04:9B:33", build_mfg_payload(0x21, 7, 1234), rssi=-72)
    reports = list(parse_hci_packet(frame))
    check("ein report", len(reports) == 1)
    addr, atype, rssi, ad = reports[0]
    check("adresse", addr == "E1:2A:7C:04:9B:33")
    check("rssi negativ", rssi == -72)
    tg = telegram_from_ad(ad)
    check("telegramm erkannt", tg is not None)
    check("zustand", tg.occupied == (True, False))
    check("zaehler", tg.counter == 7)
    check("betriebszeit", tg.uptime_s == 1234)

    # AD-Zerlegung
    ads = parse_ad(bytes([2, 0x01, 0x06, 3, 0x03, 0x0D, 0x18, 0, 0, 0]))
    check("ad flags", ads[0x01] == b"\x06")
    check("ad uuid", ads[0x03] == b"\x0d\x18")
    check("nullen beenden", len(ads) == 2)
    check("abgeschnittenes ad", parse_ad(bytes([5, 0x01, 0x02])) == {})

    # Fremdes Geraet mit anderer Company ID
    fremd = bytes([3, 0xFF, 0x4C, 0x00])       # 0x004C
    check("fremde company id verworfen", telegram_from_ad(fremd) is None)
    check("ohne mfg daten", telegram_from_ad(bytes([2, 0x01, 0x06])) is None)

    # Nicht-LE-Ereignisse
    check("command complete ignoriert",
          list(parse_hci_packet(bytes([HCI_EVENT_PKT, EVT_CMD_COMPLETE, 4, 1, 0x0C, 0x20, 0]))) == [])
    check("leerer rahmen", list(parse_hci_packet(b"")) == [])
    check("abgeschnittener report",
          list(parse_hci_packet(frame[:12])) == [])

    # Extended Advertising wird bewusst uebergangen, nicht falsch gelesen
    ext = bytes([HCI_EVENT_PKT, EVT_LE_META, 3, LE_EXT_ADVERTISING_REPORT, 1, 0])
    check("extended uebergangen", list(parse_hci_packet(ext)) == [])

    # Zwei Reports in einem Rahmen
    r1 = build_adv_report("AA:AA:AA:AA:AA:01", build_mfg_payload(0x20, 1, 10))
    r2 = build_adv_report("AA:AA:AA:AA:AA:02", build_mfg_payload(0x21, 2, 20))
    inner1, inner2 = r1[5:], r2[5:]
    body = bytes([LE_ADVERTISING_REPORT, 2]) + inner1 + inner2
    doppel = bytes([HCI_EVENT_PKT, EVT_LE_META, len(body)]) + body
    both = list(parse_hci_packet(doppel))
    check("zwei reports", len(both) == 2)
    check("zweite adresse", both[1][0] == "AA:AA:AA:AA:AA:02")

    # Version 2 durch den ganzen Pfad
    logging.getLogger("gbm").setLevel(logging.CRITICAL)
    f2 = build_adv_report("E1:2A:7C:04:9B:33",
                          build_mfg_payload_v2(0x21, 3, 40, boot_id=0xABCD, flags=0x03,
                                               reset_cause=0x04, vraw_dv=255))
    t2 = telegram_from_ad(list(parse_hci_packet(f2))[0][3])
    check("v2 ueber hci", t2 is not None and t2.boot_id == 0xABCD and t2.vraw_dv == 255
          and t2.reset_cause == 4 and t2.track_power_ok is False)

    # Command Complete / Status
    op = opcode(OGF_LE_CTL, OCF_LE_SET_SCAN_ENABLE)
    cc = lambda st: bytes([HCI_EVENT_PKT, EVT_CMD_COMPLETE, 4, 1, op & 0xFF, op >> 8, st])
    check("cmd complete geparst", parse_cmd_result(cc(0)) == (op, 0, False))
    cs = bytes([HCI_EVENT_PKT, EVT_CMD_STATUS, 4, 0x0C, 1, op & 0xFF, op >> 8])
    check("cmd status geparst", parse_cmd_result(cs) == (op, 0x0C, True))
    check("fremdes ereignis kein cmd result", parse_cmd_result(frame) is None)

    class FakeSock:
        def __init__(self, replies):
            self.replies, self.sent = list(replies), []

        def send(self, b): self.sent.append(b)
        def settimeout(self, t): pass
        def close(self): pass

        def recv(self, n):
            if not self.replies:
                raise TimeoutError()
            r = self.replies.pop(0)
            if isinstance(r, Exception):
                raise r
            return r

    def cmd_result(replies):
        sc = HciScanner()
        sc.sock = FakeSock(replies)
        try:
            sc._cmd_wait(OGF_LE_CTL, OCF_LE_SET_SCAN_ENABLE, b"\x01\x00", timeout=0.05)
            return "ok"
        except HciError as exc:
            return exc.errno

    check("status 0 ok (fremdes paket davor)", cmd_result([frame, cc(0)]) == "ok")
    check("status ungleich 0 = fehler", cmd_result([cc(0x0C)]) == errno.EIO)
    check("command status ungleich 0 = fehler", cmd_result([cs]) == errno.EIO)
    check("keine antwort = fehler", cmd_result([]) == errno.ETIMEDOUT)
    check("antwort auf anderen befehl ignoriert", cmd_result([
        bytes([HCI_EVENT_PKT, EVT_CMD_COMPLETE, 4, 1, 0x01, 0x20, 0x00])]) == errno.ETIMEDOUT)

    # Wiederanlauf in run(): Fehler beim Oeffnen, Fehler im Betrieb, dann Strg-C
    class Flaky:
        n = 0
        log_ = []

        def __init__(self, dev_id=0):
            Flaky.n += 1
            self.k = Flaky.n
            self.channel = HCI_CHANNEL_RAW

        def open(self):
            if self.k == 1:
                raise OSError(errno.ENODEV, "Adapter weg")

        def start_scan(self):
            if self.k == 2:
                raise HciError(errno.EIO, "abgelehnt")

        def packets(self, timeout=0.5):
            if self.k == 3:
                yield frame
                raise OSError(errno.ENETDOWN, "Netz unten")
            if self.k == 4:
                yield frame
                raise KeyboardInterrupt

        def close(self):
            Flaky.log_.append(self.k)

    delays = []
    got = []
    reg = Registry({}, on_event=lambda n, c, o, nd: got.append((c, o)))
    try:
        run(reg, 0, scanner_factory=Flaky, sleep=delays.append)
        beendet = False
    except KeyboardInterrupt:
        beendet = True
    check("run laeuft bis strg-c", beendet)
    check("backoff 1+2+5 s gewartet", sum(delays) == 8.0)
    check("jeder versuch geschlossen", Flaky.log_ == [1, 2, 3, 4])
    check("nach erholung wieder empfangen", len(got) >= 2)

    # PermissionError beim ersten Start geht nach oben
    class Denied(Flaky):
        def open(self):
            raise PermissionError(errno.EPERM, "nope")

    try:
        run(reg, 0, scanner_factory=Denied, sleep=lambda s: None)
        perm = False
    except PermissionError:
        perm = True
    check("permissionerror beim start", perm)

    if fails:
        print("FEHLGESCHLAGEN: " + ", ".join(fails))
        return 1
    print("Selbsttest bestanden.")
    return 0


# --------------------------------------------------------------------------
# Lasttest: so viele Melder simulieren, wie du willst
# --------------------------------------------------------------------------

def lasttest(n_melder: int, sekunden: float = 10.0, heartbeat_ms: float = 500.0,
             wechsel_pro_minute: float = 30.0) -> int:
    """Erzeugt synthetische HCI-Rahmen und schickt sie durch denselben Weg,
    den auch echte Pakete nehmen. Misst, was der Pi davon verkraftet.

    Das ersetzt keine Messung an der Antenne - die Luft ist hier nicht
    beteiligt. Es beantwortet aber die Frage, die ueber den Luftgrenzen
    liegt: schafft die Auswertung auf dem Pi die Paketrate ueberhaupt?
    """
    import random
    rnd = random.Random(1)

    adressen = [f"E1:00:00:{(i >> 16) & 0xFF:02X}:{(i >> 8) & 0xFF:02X}:{i & 0xFF:02X}"
                for i in range(n_melder)]
    mapping = {a: {"name": f"Melder {i:03d}", "kontakte": [i * 2, i * 2 + 1]}
               for i, a in enumerate(adressen)}

    ereignisse = [0]
    reg = Registry(mapping,
                   on_event=lambda *a: ereignisse.__setitem__(0, ereignisse[0] + 1),
                   on_status=None, strict=True)

    zustand = [0x20] * n_melder
    zaehler = [0] * n_melder
    # wechsel_pro_minute gilt fuer die GANZE Anlage, nicht je Melder:
    # Wahrscheinlichkeit, dass ein bestimmter Melder in einem Takt wechselt.
    p_wechsel = (wechsel_pro_minute / 60.0) * (heartbeat_ms / 1000.0) / max(n_melder, 1)

    pakete = 0
    t_start = time.monotonic()
    t_sim = 0.0
    while t_sim < sekunden:
        for i in range(n_melder):
            if rnd.random() < p_wechsel:
                zustand[i] = 0x20 | rnd.randint(0, 3)
                zaehler[i] = (zaehler[i] + 1) & 0xFF
            frame = build_adv_report(
                adressen[i],
                build_mfg_payload(zustand[i], zaehler[i], int(t_sim)),
                rssi=rnd.randint(-90, -40))
            for addr, _at, rssi, ad in parse_hci_packet(frame):
                tg = telegram_from_ad(ad)
                if tg is not None:
                    reg.feed(addr, tg, rssi)
            pakete += 1
        t_sim += heartbeat_ms / 1000.0
    dauer = time.monotonic() - t_start

    rate_soll = n_melder * (1000.0 / heartbeat_ms)
    print(f"{n_melder} Melder, Lebenszeichen alle {heartbeat_ms:.0f} ms")
    print(f"  simulierte Zeit        {sekunden:8.1f} s")
    print(f"  verarbeitete Pakete    {pakete:8d}")
    print(f"  Soll-Paketrate         {rate_soll:8.1f} /s")
    print(f"  gebrauchte Rechenzeit  {dauer:8.2f} s")
    print(f"  entspricht Auslastung  {dauer / sekunden * 100:8.1f} %")
    print(f"  Durchsatz              {pakete / dauer:8.0f} Pakete/s")
    print(f"  erzeugte Ereignisse    {ereignisse[0]:8d}")
    if dauer > sekunden:
        print("\n  Der Rechner kommt NICHT mit. Lebenszeichen verlaengern "
              "oder Melderzahl senken.")
        return 1
    reserve = sekunden / dauer
    print(f"\n  Reserve: Faktor {reserve:.0f} auf DIESEM Rechner.")
    print("  Achtung: Das ist die Rechenlast, nicht die Funkstrecke. Die")
    print("  Auswertung ist nie der begrenzende Teil - die Luftzeit auf den")
    print("  drei Advertising-Kanaelen ist es. Bei 500 ms Lebenszeichen liegt")
    print("  die praktische Grenze bei einigen hundert Meldern, bei 2 s")
    print("  entsprechend hoeher. Auf einem Pi Zero faellt die Reserve oben")
    print("  um etwa den Faktor 10 bis 20 kleiner aus als hier.")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="GBM-BLE Empfaenger ueber rohen HCI-Socket")
    ap.add_argument("--config", default="melder.yaml")
    ap.add_argument("--device", type=int, default=0, help="Nummer des HCI-Adapters")
    ap.add_argument("--strict", action="store_true")
    ap.add_argument("--stats", type=float, default=0.0,
                    help="alle N Sekunden eine Durchsatzzeile ausgeben")
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--lasttest", type=int, metavar="N",
                    help="N Melder simulieren statt zu empfangen")
    args = ap.parse_args()

    if args.selftest:
        return selftest()
    if args.lasttest:
        return lasttest(args.lasttest)

    setup_logging()

    try:
        mapping = load_config(args.config)
    except FileNotFoundError:
        print(f"Konfiguration {args.config} nicht gefunden - Lernmodus.", file=sys.stderr)
        mapping = {}

    registry = Registry(mapping, on_event=print_event, on_status=print_status,
                        strict=args.strict, on_reboot=print_reboot, on_power=print_power)
    try:
        run(registry, args.device, args.stats)
    except KeyboardInterrupt:
        pass
    except PermissionError as exc:
        print(f"Keine Berechtigung fuer den HCI-Socket ({exc}). Mit sudo starten.",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
