#!/usr/bin/env python3
"""Alles auf diesem Rechner ohne Hardware: Bahn-Dienst (sim), Melder (sim) und Hub. Daten in daten/lokal/ (--daten).

    python3 docker/alles-lokal.py                     alles
    python3 docker/alles-lokal.py --nur stellwerk     nur dieses Modul (ohne Hub-Oberfläche)
"""
from __future__ import annotations

import argparse
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

SUITE = Path(__file__).resolve().parents[1]


def frei(port: int) -> bool:
    try:
        socket.create_connection(("127.0.0.1", port), 0.3).close()
        return False
    except OSError:
        return True


def main() -> int:
    ap = argparse.ArgumentParser(description="Bahn-Dienst, Melder und Hub lokal mit Simulation starten")
    ap.add_argument("--zentrale", default="sim", choices=("sim", "sim:z21", "sim:dccex"),
                   help="welche Anlage simuliert wird")
    ap.add_argument("--nur", help="Module, durch Komma getrennt (stellwerk, fahrpult, betriebswerk, gleisplan, ms2)")
    ap.add_argument("--port", type=int, default=8080, help="Port des Hubs")
    ap.add_argument("--bahn-port", type=int, default=7171, help="Port des Bahn-Dienstes")
    ap.add_argument("--daten", type=Path, default=SUITE / "daten" / "lokal", help="Datenordner")
    a = ap.parse_args()

    if not frei(a.port):
        print(f"Port {a.port} ist belegt – läuft schon ein Hub? Anderen Port mit --port wählen.")
        return 1
    daten = a.daten.resolve()
    umgebung = {**os.environ, "BAHN_BUS": a.zentrale, "BAHN_NUR_LESEN": "0", "MELDER_BUS": "sim",
                "BAHN_HOST": "127.0.0.1", "BAHN_PORT": str(a.bahn_port)}
    if a.nur:
        umgebung["HUB_MODULE"] = a.nur

    befehle = {}
    if frei(a.bahn_port):
        befehle["bahn"] = ["hub.can"]
        befehle["melder"] = ["hub.melder"]
    else:
        print(f"Port {a.bahn_port} ist belegt – Bahn-Dienst und Melder werden nicht gestartet, "
              "der Hub nutzt den, der dort schon läuft.")
    befehle["hub"] = ["hub", "--port", str(a.port), "--daten", str(daten), "--bahn", f"127.0.0.1:{a.bahn_port}"]

    laufend: dict[str, subprocess.Popen] = {}
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        for name, befehl in befehle.items():
            if not (SUITE / Path(*befehl[0].split("."))).is_dir():
                print(f"{name}: {befehl[0]} fehlt – übersprungen.")
                continue
            laufend[name] = subprocess.Popen([sys.executable, "-m", *befehl], cwd=SUITE, env=umgebung)
        print(f"\n  http://127.0.0.1:{a.port}/   (Strg+C beendet alles)\n")
        while "hub" in laufend:
            for name, p in list(laufend.items()):
                if p.poll() is not None:
                    del laufend[name]
                    if name == "hub" and p.returncode == 0:      # „Hub neu starten“
                        laufend[name] = subprocess.Popen(p.args, cwd=SUITE, env=umgebung)
                    else:
                        print(f"{name} hat sich beendet (Ausgang {p.returncode}).")
            time.sleep(0.5)
        return 1
    except KeyboardInterrupt:
        return 0
    finally:
        for p in laufend.values():
            p.terminate()
        for p in laufend.values():
            try:
                p.wait(30)
            except subprocess.TimeoutExpired:
                p.kill()


if __name__ == "__main__":
    sys.exit(main())
