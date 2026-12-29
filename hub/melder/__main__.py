"""`python3 -m hub.melder`: Gleismelder empfangen und dem Bahn-Dienst melden (Rolle „melder“)."""
from __future__ import annotations

import argparse
import logging
import os
import signal
import threading

from gemeinsam.bahn import Bahn

from .gleismelder import MelderKern

log = logging.getLogger("hub.melder")


class Melderdienst:
    """Verbindet den Empfänger mit dem Bahn-Dienst. Nach jedem (Neu-)Verbinden geht der ganze Stand hinüber."""

    def __init__(self, bus: str = "sim", host: str = "127.0.0.1", port: int = 7171, *, takt_s: float | None = 0.5):
        self.sperre = threading.Lock()
        self.kern = MelderKern(bus, self._melden, takt_s=takt_s)
        self.bahn = Bahn("melder", host, port)
        self.bahn.beobachten(self._vom_dienst)

    def starten(self) -> None:
        self.kern.starten()

    def stoppen(self) -> None:
        self.kern.stoppen()
        self.bahn.schliessen()

    def _melden(self, m: dict) -> None:
        if m["typ"] == "status":
            m = {**m, "typ": "melderbus"}             # „status“ meint am Bahn-Dienst den CAN-Bus
        try:
            self.bahn.befehl(m)
        except ConnectionError:
            pass                                      # kommt mit dem Stand nach dem Verbinden

    def _vom_dienst(self, m: dict) -> None:
        if m.get("typ") == "verbindung" and m["ok"]:
            stand = self.kern.stand()
            self._melden({"typ": "status", **stand["bus"]})
            for n in stand["melder"]:
                self._melden({"typ": "melderstatus", **n})
                for i, belegt in enumerate(n["belegt"]):
                    self._melden({"typ": "melder", "adresse": n["adresse"], "kanal": i + 1,
                                  "belegt": belegt if n["online"] else None})
        elif m.get("typ") == "melder_sim":
            try:
                self.kern.befehl(m)
            except ValueError as f:
                log.warning("%s", f)


def main(argv: list[str] | None = None) -> None:
    u = os.environ.get
    ap = argparse.ArgumentParser(prog="python3 -m hub.melder", description="Gleismelder GBM-BLE → Bahn-Dienst")
    ap.add_argument("--bus", default=u("MELDER_BUS", "hci:0"), help="hci:0 (Bluetooth, root) · sim (MELDER_BUS)")
    ap.add_argument("--host", default=u("BAHN_HOST", "127.0.0.1"), help="Bahn-Dienst")
    ap.add_argument("--port", type=int, default=u("BAHN_PORT", "7171"))
    a = ap.parse_args(argv)
    logging.basicConfig(level=u("MELDER_LOG", "INFO").upper(), format="%(asctime)s %(name)s %(levelname)s %(message)s")
    ende = threading.Event()
    for s in (signal.SIGTERM, signal.SIGINT):
        signal.signal(s, lambda *_: ende.set())
    dienst = Melderdienst(a.bus, a.host, a.port)
    dienst.starten()
    log.info("Gleismelder: %s, Bahn-Dienst %s:%d", a.bus, a.host, a.port)
    ende.wait()
    dienst.stoppen()


if __name__ == "__main__":
    main()
