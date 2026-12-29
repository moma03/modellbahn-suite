"""Ersatz für `gemeinsam.bahn.Bahn` in Tests: ohne Dienst, ohne Threads.

    bahn = BahnAttrappe()                    # verbunden, leerer Stand
    bahn.melde({"typ": "lok", …})            # wie eine Meldung des Dienstes; Beobachter laufen sofort
    bahn.befehle                             # was das Modul geschickt hat
    bahn.ablehnen = "Satz"                   # befehl(…, warten>0) wirft ValueError
    bahn.verbinden(False)                    # Dienst weg: befehl wirft ConnectionError
"""
from __future__ import annotations

import copy

from gemeinsam.bahn import einarbeiten

LEER = {"typ": "stand", "zubehoer": [], "loks": [], "gleisspannung": None,
        "bus": {"name": "simulation", "ok": True, "text": "simulation aktiv", "nur_lesen": False},
        "exklusiv": {"aktiv": False, "profil": None, "grund": "", "meins": False}}


class BahnAttrappe:
    def __init__(self, verbunden: bool = True):
        self.verbunden = verbunden
        self.befehle: list[dict] = []
        self.ablehnen: str | None = None
        self._stand = copy.deepcopy(LEER) if verbunden else {}
        self._beobachter: list = []

    def beobachten(self, funktion):
        self._beobachter.append(funktion)
        return lambda: funktion in self._beobachter and self._beobachter.remove(funktion)

    def stand(self) -> dict:
        return copy.deepcopy(self._stand)

    def befehl(self, m: dict, warten: float = 0.0, *, gilt=None) -> None:
        if not self.verbunden:
            raise ConnectionError("Der Bahn-Dienst läuft nicht.")
        if gilt and not gilt():
            return
        self.befehle.append(copy.deepcopy(m))
        if warten and self.ablehnen:
            raise ValueError(self.ablehnen)

    def melde(self, m: dict) -> None:
        einarbeiten(self._stand, copy.deepcopy(m))
        for funktion in list(self._beobachter):
            funktion(copy.deepcopy(m))

    def verbinden(self, ok: bool) -> None:
        self.verbunden = ok
        self._stand = {}
        self.melde({"typ": "verbindung", "ok": ok})
        if ok:
            self.melde(copy.deepcopy(LEER))

    def schliessen(self) -> None:
        self.verbunden = False
