"""Start: `python3 -m hub [--port 8080] [--daten ordner]` im Hauptordner.

Umgebung: HUB_HOST, HUB_PORT, HUB_DATEN, HUB_BAHN (host:port des Bahn-Dienstes), HUB_OBERFLAECHE (auto|hub|einzeln),
HUB_MODULE (Auswahl fest vorgeben), HUB_MODULPFADE, HUB_NETZ_PORT, HUB_<ID>_… (Optionen eines Moduls).
"""
import argparse
import logging
import os

from gemeinsam import web

from .dienst import bauen


def argumente(argv=None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="python3 -m hub", description="Hub der Modellbahn-Suite")
    web.args_grund(p, "HUB", 8080)
    p.add_argument("--bahn", default=os.environ.get("HUB_BAHN") or "127.0.0.1:7171", help="Bahn-Dienst (host:port)")
    p.add_argument("--oberflaeche", choices=("auto", "hub", "einzeln"), default=os.environ.get("HUB_OBERFLAECHE") or "auto",
                   help="auto: bei nur einem Modul ohne Hub-Oberfläche")
    return p.parse_args(argv)


def main(argv=None) -> None:
    a = argumente(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    host, _, port = a.bahn.rpartition(":")
    hub = bauen(a.daten, bahn_adresse=(host or "127.0.0.1", int(port)), oberflaeche=a.oberflaeche)
    hub.starten()
    try:
        web.starten(hub.app, a.host, a.port)    # kehrt nach SIGTERM/SIGINT zurück, auch beim „Neu starten“
        hub.abwarten()
    finally:
        hub.stoppen()


if __name__ == "__main__":
    main()
