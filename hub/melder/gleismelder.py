"""Gleisbelegtmelder GBM-BLE (Bluetooth-Broadcasts). Übernommen aus gw-gleismelder des Stellwerks.

Die Empfängerlogik ist die des Gleismelder-Projekts, unverändert kopiert nach gbm/: gbm_scanner.py
dekodiert die Pakete und hält je Melder den Zustand (Ausfall nach 3 s → alle Kanäle unbekannt, Neustart an
der Boot-ID), gbm_hci.py liest den HCI-Socket. Hier werden nur ihre Rückrufe in Meldungen übersetzt:

  {"typ": "melder", "adresse": "E1:2A:…", "kanal": 1…4, "belegt": true | false | null}
  {"typ": "melderstatus", "adresse": …, "online": …, "kanaele": n, "rssi": …, "neustarts": …,
        "gleisspannung": …, "grund": …, "verpasst": …}
  {"typ": "status", "bus": "hci0" | "simulation", "ok": …, "text": …}
"""
from __future__ import annotations

import errno
import logging
import re
import sys
import threading
import time
from pathlib import Path
from typing import Callable

_GBM = Path(__file__).resolve().parent / "gbm"
if str(_GBM) not in sys.path:
    sys.path.insert(0, str(_GBM))

import gbm_hci  # noqa: E402  (Kopie aus dem Gleismelder-Projekt)
import gbm_scanner  # noqa: E402

log = logging.getLogger("hub.melder")

ADRESSE = re.compile(r"^[0-9A-F]{2}(:[0-9A-F]{2}){5}$")
Melden = Callable[[dict], None]


def melderstatus(n: gbm_scanner.Node) -> dict:
    return {"typ": "melderstatus", "adresse": n.address, "online": n.online, "kanaele": len(n.occupied),
            "rssi": n.rssi, "neustarts": n.reboots, "gleisspannung": n.track_power_ok,
            "grund": gbm_scanner.reset_cause_text(n.reset_cause) or None, "verpasst": n.missed_changes}


def pruefe_sim(m: dict) -> dict:
    """Prüft einen Simulationsbefehl; wirft ValueError."""
    adresse = str(m.get("adresse", "")).upper()
    if not ADRESSE.match(adresse):
        raise ValueError("adresse muss eine BLE-Adresse sein, z. B. E1:2A:7C:04:9B:33")
    belegt = m.get("belegt")
    if belegt is not None and (not isinstance(belegt, list) or not 1 <= len(belegt) <= 4
                               or not all(isinstance(b, bool) for b in belegt)):
        raise ValueError("belegt muss eine Liste aus 1 bis 4 Wahrheitswerten sein")
    for feld in ("aus", "neustart", "gleisspannung"):
        if feld in m and not isinstance(m[feld], bool):
            raise ValueError(f"{feld} muss true oder false sein")
    return {"typ": "melder_sim", "adresse": adresse, "belegt": belegt, "aus": m.get("aus", False),
            "neustart": m.get("neustart", False), "gleisspannung": m.get("gleisspannung", True)}


class MelderKern:
    """Hält die Registry des Gleismelder-Empfängers und übersetzt ihre Rückrufe in Meldungen."""

    def __init__(self, bus_text: str, melden: Melden, takt_s: float | None = 0.5):
        self.melden = melden
        self.bus_text = bus_text
        self.sperre = threading.RLock()      # Registry ist nicht threadsicher: Simulation + Anfragen
        self.registry = gbm_scanner.Registry({}, on_event=self._ereignis, on_status=self._status,
                                             on_reboot=self._neustart, on_power=self._strom)
        art, _, rest = bus_text.partition(":")
        if art == "sim":
            self.bus: _Bus = SimBus(self, takt_s)
        elif art == "hci":
            self.bus = HciBus(self, int(rest or 0))
        else:
            raise ValueError(f"unbekannter Melderbus {bus_text!r} – erwartet hci:<nr> oder sim")

    # ------------------------------------------------------------ Rückrufe der Registry
    def _ereignis(self, _name: str, _kontakt: int, belegt, n: gbm_scanner.Node) -> None:
        self.melden({"typ": "melder", "adresse": n.address, "kanal": n.event_channel, "belegt": belegt})

    def _status(self, n: gbm_scanner.Node, online: bool) -> None:
        (log.info if online else log.warning)("Melder %s %s", n.address, "meldet sich" if online else "AUSGEFALLEN – Kanäle unbekannt")
        self.melden(melderstatus(n))

    def _neustart(self, n: gbm_scanner.Node) -> None:
        log.warning("Melder %s neu gestartet (%s), insgesamt %d – Kontakt an der Gleisspeisung prüfen",
                    n.address, gbm_scanner.reset_cause_text(n.reset_cause) or "Grund unbekannt", n.reboots)
        self.melden(melderstatus(n))

    def _strom(self, n: gbm_scanner.Node, ok: bool) -> None:
        log.info("Melder %s: Gleisspannung %s", n.address, "wieder da" if ok else "fehlt")
        self.melden(melderstatus(n))

    # ------------------------------------------------------------ Schnittstelle wie MaerklinKern
    def starten(self) -> None:
        self.bus.starten()

    def stoppen(self) -> None:
        self.bus.stoppen()

    def stand(self) -> dict:
        with self.sperre:
            knoten = list(self.registry.nodes.values())
            melder = [{k: v for k, v in melderstatus(n).items() if k != "typ"} | {"belegt": list(n.occupied)}
                      for n in sorted(knoten, key=lambda n: n.address)]
        return {"typ": "stand", "melder": melder, "bus": self.bus.status()}

    def befehl(self, m: dict, quelle: str = "", antwort: Melden | None = None) -> None:
        typ = m.get("typ")
        if typ == "abfrage":
            (antwort or self.melden)(self.stand())
        elif typ == "melder_sim":
            if not isinstance(self.bus, SimBus):
                raise ValueError("simulierte Melder gibt es nur mit --bus sim")
            self.bus.befehl(pruefe_sim(m))
        else:
            raise ValueError(f"unbekannter Befehl für die Gleismelder: {typ!r}")

    def ausfall_pruefen(self) -> None:
        with self.sperre:
            self.registry.check_offline()


class _Bus:
    name = "?"

    def __init__(self, kern: MelderKern):
        self.kern = kern
        self._status = {"bus": self.name, "ok": None, "text": "startet"}

    def status(self) -> dict:
        return dict(self._status)

    def setze(self, ok: bool | None, text: str) -> None:
        if (self._status["ok"], self._status["text"]) == (ok, text):
            return
        self._status.update(ok=ok, text=text)
        (log.info if ok else log.warning)("Bus %s: %s", self.name, text)
        self.kern.melden({"typ": "status", **self._status})

    def starten(self) -> None:
        raise NotImplementedError

    def stoppen(self) -> None:
        pass


class _Halt(BaseException):
    """Beendet gbm_hci.run() von innen – dort endet nur, was kein OSError ist."""


class HciBus(_Bus):
    """Läuft gbm_hci.run() in einem Faden; die Hülle um HciScanner meldet, ob gescannt wird."""

    def __init__(self, kern: MelderKern, dev_id: int, scanner=gbm_hci.HciScanner, warten_s: float = 30.0):
        self.name = f"hci{dev_id}"
        super().__init__(kern)
        self.dev_id = dev_id
        self._scanner = scanner
        self._warten = warten_s
        self._halt = threading.Event()

    def starten(self) -> None:
        threading.Thread(target=self._schleife, name="gleismelder-hci", daemon=True).start()

    def stoppen(self) -> None:
        self._halt.set()

    def _fabrik(self, dev_id: int = 0):
        return _Beobachter(self, self._scanner(dev_id=dev_id))

    def _schleife(self) -> None:
        while not self._halt.is_set():
            try:
                gbm_hci.run(self.kern.registry, self.dev_id, scanner_factory=self._fabrik,
                            sleep=lambda s: self._halt.wait(s))
            except _Halt:
                return
            except PermissionError as fehler:
                self.setze(False, f"keine Rechte für den HCI-Socket ({fehler.strerror or fehler}) – als root mit "
                                  f"CAP_NET_RAW/CAP_NET_ADMIN starten")
            except Exception as fehler:                       # unerwartet: melden, später neu
                log.exception("Empfänger abgebrochen")
                self.setze(False, f"Empfänger abgebrochen: {fehler}")
            if self._halt.wait(self._warten):
                return


class _Beobachter:
    """Hülle um HciScanner: Status nach erfolgreichem Scanstart und nach dem Schließen, Halt von außen."""

    def __init__(self, bus: HciBus, scanner):
        self.bus, self.s = bus, scanner

    @property
    def channel(self):
        return self.s.channel

    def open(self) -> None:
        if self.bus._halt.is_set():
            raise _Halt()
        try:
            self.s.open()
        except OSError as fehler:
            text = "kein Bluetooth-Adapter" if fehler.errno in (errno.ENODEV, errno.EAFNOSUPPORT) else str(fehler)
            self.bus.setze(False, f"{self.bus.name}: {text}")
            raise

    def start_scan(self) -> None:
        self.s.start_scan()
        kanal = "USER" if self.s.channel == gbm_hci.HCI_CHANNEL_USER else "RAW"
        self.bus.setze(True, f"{self.bus.name} empfängt (Kanal {kanal})")

    def packets(self, timeout: float = 1.0):
        for daten in self.s.packets(timeout=timeout):
            if self.bus._halt.is_set():
                raise _Halt()
            yield daten
        if self.bus._halt.is_set():
            raise _Halt()

    def close(self) -> None:
        self.s.close()
        if not self.bus._halt.is_set() and self.bus._status["ok"]:
            self.bus.setze(False, f"{self.bus.name} unterbrochen – startet neu")


class SimBus(_Bus):
    """Simulierte Melder ohne Bluetooth: baut echte HCI-Rahmen und schickt sie durch dieselbe Zerlegung
    (parse_hci_packet → telegram_from_ad → Registry.feed) wie der Empfänger am Adapter."""

    name = "simulation"

    def __init__(self, kern: MelderKern, takt_s: float | None = 0.5):
        super().__init__(kern)
        self.takt_s = takt_s
        self.melder: dict[str, dict] = {}
        self._halt = threading.Event()
        self._start = time.monotonic()

    def starten(self) -> None:
        self.setze(True, "simulierte Melder – kein Funk")
        if self.takt_s:
            threading.Thread(target=self._takt, name="gleismelder-sim", daemon=True).start()

    def stoppen(self) -> None:
        self._halt.set()

    def _takt(self) -> None:
        while not self._halt.wait(self.takt_s):
            self.lebenszeichen()

    def lebenszeichen(self) -> None:
        """Ein Paket je eingeschaltetem Melder (wie alle 500 ms), dann die Ausfallprüfung."""
        with self.kern.sperre:
            for adresse, m in self.melder.items():
                if m["an"]:
                    self._senden(adresse, m)
            self.kern.registry.check_offline()

    def befehl(self, b: dict) -> None:
        with self.kern.sperre:
            m = self.melder.get(b["adresse"])
            if m is None:
                m = self.melder[b["adresse"]] = {"belegt": [False, False], "zaehler": 0, "boot": 0x1000 + len(self.melder),
                                                 "start": time.monotonic(), "an": True, "strom": True}
            if b["neustart"]:
                m.update(boot=(m["boot"] * 31 + 7) & 0xFFFF, start=time.monotonic(), zaehler=0)
            if b["belegt"] is not None and b["belegt"] != m["belegt"]:
                m["belegt"] = list(b["belegt"])
                m["zaehler"] = (m["zaehler"] + 1) & 0xFF
            m["an"], m["strom"] = not b["aus"], b["gleisspannung"]
            if m["an"]:
                self._senden(b["adresse"], m)

    def _senden(self, adresse: str, m: dict) -> None:
        zustand = (len(m["belegt"]) << 4) | sum(1 << i for i, b in enumerate(m["belegt"]) if b)
        betrieb = min(65535, int(time.monotonic() - m["start"]))
        nutz = gbm_hci.build_mfg_payload_v2(zustand, m["zaehler"], betrieb, boot_id=m["boot"],
                                            flags=0x02 | (0 if m["strom"] else 0x01), reset_cause=0x01, vraw_dv=160)
        for addr, _typ, rssi, ad in gbm_hci.parse_hci_packet(gbm_hci.build_adv_report(adresse, nutz, rssi=-55)):
            tg = gbm_hci.telegram_from_ad(ad)
            if tg is not None:
                self.kern.registry.feed(addr, tg, rssi)
