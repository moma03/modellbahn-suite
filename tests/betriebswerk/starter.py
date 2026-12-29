"""Nur zum Ausprobieren: das Modul allein unter /betriebswerk/, ohne Hub und ohne Bahn-Dienst.

    python3 -m tests.betriebswerk.starter --daten <ordner> --port 8192
"""
import argparse
from pathlib import Path

from betriebswerk.modul import modul
from gemeinsam import web
from gemeinsam.modul import Kontext
from hub.loks import Loks

p = argparse.ArgumentParser()
p.add_argument("--daten", type=Path, required=True)
p.add_argument("--port", type=int, default=8192)
a = p.parse_args()
(a.daten / "betriebswerk").mkdir(parents=True, exist_ok=True)
loks = Loks(a.daten / "hub")
m = modul(Kontext("betriebswerk", a.daten / "betriebswerk", loks, None))
wurzel = web.App("starter", "Starter")
wurzel.einhaengen("betriebswerk", m.app)
wurzel.route("GET", "/api/strom")(lambda anfrage: web.Mischstrom([("betriebswerk", m.strom)]))
m.starten()
try:
    web.starten(wurzel, "127.0.0.1", a.port)
finally:
    m.stoppen()
    loks.schliessen()
