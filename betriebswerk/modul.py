"""Das Betriebswerk als Modul des Hubs. Den Bahn-Dienst braucht es nicht."""
from __future__ import annotations

from gemeinsam.modul import Kontext, Modul, Seite

from . import sicherung
from .daten import Werk
from .erkennung import Erkennung
from .server import bauen


def modul(kontext: Kontext) -> Modul:
    werk = Werk(kontext.daten, kontext.loks)
    for rest in werk.zwischen.glob("upload-*"):
        rest.unlink()
    werk.erkennung = Erkennung(werk, kontext.optionen.get("pdftotext"))
    app, strom = bauen(werk)

    def stoppen():
        strom.schliessen()
        werk.schliessen()

    return Modul(
        id="betriebswerk", name="Betriebswerk", app=app, symbol="werkzeug", strom=strom,
        seiten=[Seite("akten", "Fahrzeugakten", "", "werkzeug"), Seite("wartung", "Wartung", "#/wartung", "haken")],
        starten=werk.erkennung.starten, stoppen=stoppen,
        sichern=lambda ordner: sicherung.sichern(werk, ordner),
        wiederherstellen=lambda ordner: sicherung.wiederherstellen(werk, ordner))
