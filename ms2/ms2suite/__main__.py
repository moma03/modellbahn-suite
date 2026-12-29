"""Aufruf (die Weboberfläche läuft als Modul `ms2` im Hub der Suite):

    python3 -m ms2suite mitlesen --aufnahme x.log           # am laufenden Bahn-Dienst mitlesen – sendet nie
    python3 -m ms2suite mitlesen --bahn 127.0.0.1:7171
    python3 -m ms2suite mitlesen --datei x.log              # einen Mitschnitt auswerten
"""
from __future__ import annotations

import argparse
import os
import queue
import sys
import time
from pathlib import Path

from .can import Rahmen, als_candump, aus_datei
from .mitlesen import Auswertung, zeile


def _vom_dienst(ziel: str):
    """Rahmen vom Bahn-Dienst; endet, wenn die Verbindung abreißt. Belegt den Bus nicht und sendet nichts auf ihn."""
    suite = Path(os.environ.get("SUITE_PFAD") or Path(__file__).resolve().parents[2])
    sys.path.append(str(suite))
    from gemeinsam.bahn import Bahn

    host, _, port = ziel.rpartition(":")
    bahn, ein = Bahn("ms2-mitlesen", host or "127.0.0.1", int(port)), queue.Queue()

    def hoeren(m: dict) -> None:
        if m.get("typ") in ("rahmen", "verbindung"):
            ein.put(m)
    bahn.beobachten(hoeren)
    try:
        ende = time.monotonic() + 5
        while not bahn.verbunden:
            if time.monotonic() > ende:
                raise OSError(f"Kein Bahn-Dienst unter {ziel}.")
            time.sleep(0.05)
        bahn.befehl({"typ": "mithoeren", "an": True}, warten=3)
        print(f"Höre mit am Bahn-Dienst {ziel} (Ende mit Strg-C) …", file=sys.stderr, flush=True)
        while True:
            m = ein.get()
            if m["typ"] == "rahmen":
                yield Rahmen(m["id"], bytes.fromhex(m["daten"])), time.time()
            elif not m["ok"]:
                print("Verbindung zum Bahn-Dienst abgebrochen.", file=sys.stderr)
                return
    finally:
        bahn.schliessen()


def mitlesen(a) -> int:
    auswertung, log = Auswertung(), open(a.aufnahme, "a", encoding="utf-8") if a.aufnahme else None
    try:
        for r, zeit in aus_datei(a.datei) if a.datei else _vom_dienst(a.bahn):
            if log:
                log.write(als_candump(r, zeit) + "\n")
                log.flush()
            extra = auswertung.rahmen(r)
            print(zeile(r, zeit), *([extra] if extra else []), sep="\n", flush=True)
    except KeyboardInterrupt:
        pass
    except OSError as fehler:
        print(fehler, file=sys.stderr)
        return 1
    print("\n".join(auswertung.zusammenfassung()))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python3 -m ms2suite", description="MS2 Helper Suite")
    unter = ap.add_subparsers(dest="aufgabe", required=True)
    m = unter.add_parser("mitlesen", help="CAN-Bus im Klartext mitlesen – sendet nie")
    m.add_argument("--bahn", default=os.environ.get("BAHN_ADRESSE", "127.0.0.1:7171"), help="Adresse des Bahn-Dienstes")
    m.add_argument("--datei")
    m.add_argument("--aufnahme")
    return mitlesen(ap.parse_args(argv))


if __name__ == "__main__":
    sys.exit(main())
