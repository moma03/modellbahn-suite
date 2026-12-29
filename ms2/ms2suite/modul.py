"""Die MS2 Helper Suite als Modul des Hubs: Seite und Schnittstelle unter /ms2/ (Vertrag: VERTRAG.md).

Startoptionen (HUB_MS2_<NAME>):
  update_erlauben  1 gibt das Schreiben von Firmware frei (ab Werk aus)
  simulation       1 oder bootloader: eigene simulierte MS2, ganz ohne Bahn-Dienst
  firmware         Ordner mit 051-ms2.bin / 052-ms2.bin (sonst <Daten>/firmware)
"""
from __future__ import annotations

import shutil
from pathlib import Path

from gemeinsam import web
from gemeinsam.modul import Kontext, Modul, Seite

from . import simulation
from .auftraege import Ablehnung, Auftraege
from .bus import BahnBus

SEITE = Path(__file__).with_name("seite.html")
MAX_ANFRAGE = 4096


def _an(wert) -> bool:
    return str(wert or "").strip().lower() not in ("", "0", "nein", "false", "aus", "off")


def auftraege(kontext: Kontext) -> Auftraege:
    daten, optionen = Path(kontext.daten), kontext.optionen
    if _an(optionen.get("simulation")):
        daten = daten / "simulation"      # nie mit echten Sicherungen vermischen
        firmware = daten / "firmware"
        firmware.mkdir(parents=True, exist_ok=True)
        (firmware / "051-ms2.bin").write_bytes(simulation.schein_firmware())
        anlage = simulation.SimAnlage(bootloader=str(optionen["simulation"]).strip().lower() == "bootloader", tempo=0.0005)
        return Auftraege(lambda art: anlage, daten, firmware, update_erlaubt=True, simulation=True,
                         zeiten=dict(suchen=0.3, warten=3), flash_zeiten=dict(suchen=0.3, pause=0.0005, warten=1))
    return Auftraege(lambda art: BahnBus(kontext.bahn, art), daten, Path(optionen.get("firmware") or daten / "firmware"),
                     update_erlaubt=_an(optionen.get("update_erlauben")))


def _app(suite: Auftraege) -> web.App:
    app = web.App("ms2", "MS2")

    def route(methode: str, muster: str):
        def merken(funktion):
            def gesichert(anfrage):
                try:
                    return funktion(anfrage)
                except Ablehnung as a:
                    raise web.Fehler(a.status, str(a)) from None
                except KeyError:
                    raise web.Fehler(404, "Nicht gefunden.") from None
            app.route(methode, muster)(gesichert)
            return funktion
        return merken

    route("GET", "/")(lambda a: SEITE)
    route("GET", "/api/stand")(lambda a: suite.stand())
    route("GET", "/api/firmware")(lambda a: suite.firmware_liste())
    route("GET", "/api/vergleich")(lambda a: suite.archiv.vergleichen(a.query["alt"], a.query["neu"]))

    @route("GET", "/api/sicherungen/<kennung>")
    def sicherung(anfrage):
        k = anfrage.teile["kennung"]
        if k.endswith(".zip"):
            return web.Antwort(200, suite.archiv.als_zip(k[:-4]), {
                "Content-Type": "application/zip", "Content-Disposition": f'attachment; filename="MS2-{k}"'})
        return suite.archiv.ansehen(k)

    for pfad, auftrag in (("/api/sichern", suite.sichern), ("/api/update/probe", suite.update_probe),
                          ("/api/update/schreiben", suite.update_schreiben)):
        def starten(anfrage, auftrag=auftrag):
            d = anfrage.json(MAX_ANFRAGE)
            if not isinstance(d, dict):
                raise web.Fehler(400, "Ungültige Anfrage.")
            auftrag(d)
            return web.Antwort(202, {"ok": True})
        route("POST", pfad)(starten)
    return app


def modul(kontext: Kontext) -> Modul:
    suite = auftraege(kontext)
    daten = Path(kontext.daten)

    def sichern(ziel: Path) -> None:
        # Sicherungen erscheinen erst fertig (umbenannt); halbe (.neu-…), Simulation und Firmware bleiben außen vor
        shutil.copytree(daten, ziel, dirs_exist_ok=True, ignore=shutil.ignore_patterns(".neu-*", "simulation", "firmware"))

    def wiederherstellen(quelle: Path) -> None:
        quelle = Path(quelle)
        fremd = [p.name for p in quelle.iterdir() if p.name != "sicherungen" and not p.name.startswith(".")]
        if fremd or (quelle / "sicherungen").is_file():
            raise ValueError("Das ist keine Sicherung der MS2 Helper Suite.")
        if (quelle / "sicherungen").is_dir():          # Vorhandenes wird nie überschrieben, Fehlendes kommt dazu
            ziel = daten / "sicherungen"
            ziel.mkdir(parents=True, exist_ok=True)
            for p in (quelle / "sicherungen").iterdir():
                if p.is_dir() and not p.name.startswith(".") and not (ziel / p.name).exists():
                    neben = ziel / f".neu-{p.name}"
                    shutil.rmtree(neben, ignore_errors=True)
                    shutil.copytree(p, neben)
                    neben.rename(ziel / p.name)

    def beschaeftigt() -> str | None:
        a = suite.auftrag                             # Sichern darf unterbrochen werden, Schreiben nicht
        if a and a["laeuft"] and a["art"] == "schreiben":
            return "Die Firmware wird gerade geschrieben – nicht unterbrechen."
        return None

    m = Modul("ms2", "MS2", _app(suite), [Seite("ms2", "MS2", "", "ms2")], symbol="ms2", beschaeftigt=beschaeftigt,
              braucht_bahn=not suite.simulation, sichern=sichern, wiederherstellen=wiederherstellen)
    m.auftraege = suite
    return m
