"""Was der Hub vom Fahrpult bekommt."""
from __future__ import annotations

from gemeinsam.modul import Kontext, Modul, Seite

from .app import Fahrpult


def modul(kontext: Kontext) -> Modul:
    f = Fahrpult(kontext)
    return Modul(
        id=kontext.id, name="Fahrpult", app=f.app, symbol="lok", braucht_bahn=True, strom=f.strom,
        seiten=[Seite("pulte", "Fahrpult", "", "lok"),
                Seite("links", "Regler links", "?platz=links", "lok"),
                Seite("rechts", "Regler rechts", "?platz=rechts", "lok")],
        starten=f.starten, stoppen=f.stoppen, sichern=f.eigen.sichern, wiederherstellen=f.wiederherstellen)
