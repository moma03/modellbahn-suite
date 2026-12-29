"""python -m netz [--simuliert] [--port 80]  – Einstieg und Hauptschleife."""
from __future__ import annotations

import argparse
import logging
import os
import signal
import threading
from pathlib import Path

from . import VERSION, web
from .dienst import Dienst
from .tagebuch import Tagebuch

log = logging.getLogger("netz")


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="netz", description="Stellwerk-Netz: Kabel, WLAN und Notfall-Hotspot für den Pi")
    p.add_argument("--port", type=int, default=int(os.environ.get("NETZ_PORT", "80")))
    p.add_argument("--konfig", default=os.environ.get("NETZ_KONFIG", "/etc/stellwerk/netz.json"))
    p.add_argument("--interfaces", default=os.environ.get("NETZ_INTERFACES", "/etc/network/interfaces.d"))
    p.add_argument("--lauf", default=os.environ.get("NETZ_LAUF", "/run/stellwerk-netz"))
    p.add_argument("--panel", default=os.environ.get("NETZ_PANEL", "http://127.0.0.1:8080"))
    p.add_argument("--tagebuch", default=os.environ.get("NETZ_TAGEBUCH", "/var/lib/stellwerk-netz/tagebuch.log"))
    p.add_argument("--simuliert", action="store_true", help="erfundenes System, nichts wird am Rechner verändert")
    p.add_argument("--bind", default=os.environ.get("NETZ_BIND", ""))
    a = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    buch = None
    if a.simuliert:
        import tempfile
        from .sim import SimSystem
        ordner = Path(tempfile.mkdtemp(prefix="netz-sim-"))
        system = SimSystem()
        dienst = Dienst(system, ordner / "netz.json", ordner / "interfaces.d")
        log.info("Simuliert – Einstellungen in %s", ordner)
    else:
        from .system import System
        system = System(lauf=a.lauf)
        dienst = Dienst(system, Path(a.konfig), Path(a.interfaces))
        buch = Tagebuch(Path(a.tagebuch))
        buch.schreibe(f"=== stellwerk-netz {VERSION} gestartet")

    html = Path(__file__).with_name("netz.html")
    server = web.baue_server(dienst, a.port, html, a.panel, bind=a.bind)
    web.starte(server)
    log.info("stellwerk-netz %s auf Port %d", VERSION, a.port)

    ende = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: ende.set())
    while not ende.is_set():
        try:
            dienst.tick()
            if buch:
                buch.stand(dienst.stand())
        except Exception:
            log.exception("Durchlauf fehlgeschlagen")
        ende.wait(1.0)
    server.shutdown()
    system.aufraeumen()
    if buch:
        buch.schreibe("=== beendet")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
