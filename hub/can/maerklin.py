"""Treiber für Märklin: Gleisbox am CAN oder CS2/CS3 im Netz. Rahmen, Sendesperre und Busse stehen in bus.py."""
from __future__ import annotations

import time

from gemeinsam import lokformat

from . import bus as can
from .treiber import Befehl, Treiber

_SYSTEM = {"go": can.GO, "stop": can.STOP, "halt": can.HALT}


class Maerklin(Treiber):
    def __init__(self, bus: can.Bus, *, nur_lesen: bool = False, gleisbox_starten: bool = False, versatz: int = 0):
        self.versatz = versatz
        self.waechter = can.Waechter(bus, nur_lesen=nur_lesen, gleisbox_starten=gleisbox_starten)
        self._gestartet = bool(nur_lesen or not gleisbox_starten)

    @property
    def bus(self) -> can.Bus:
        return self.waechter.bus        # es gibt nur den einen Weg auf den Bus, auch zum Lesen

    @property
    def name(self) -> str:
        return self.bus.name

    @property
    def simulation(self) -> bool:
        return self.bus.simulation

    def zentrale(self) -> dict:
        art, name = "maerklin", "Märklin CS2/CS3" if isinstance(self.bus, can.UdpBus) else "Märklin Gleisbox (CAN)"
        if self.bus.simulation:
            art, name = "sim", "Simulation (Märklin)"
        return {"art": art, "name": name, "protokolle": list(lokformat.PROTOKOLLE), "funktion_max": 31,
                "stopp_bestaetigt": True, "railcom": "nein", "rueckmelder": False, "ms2": True,
                "simulation": self.bus.simulation}

    def oeffnen(self) -> None:
        self.bus.oeffnen()

    def nach_oeffnen(self) -> None:
        if not self._gestartet:                        # einmalig, nur mit --gleisbox-starten
            self._gestartet = True
            for r in can.GLEISBOX_START:
                self.waechter.senden(r)
                time.sleep(0.1)

    def schliessen(self) -> None:
        self.bus.schliessen()

    def stoerung(self) -> str | None:
        return self.bus.stoerung()

    def rahmen(self, b: Befehl) -> can.Rahmen:
        a = b.art
        if a in _SYSTEM:
            return can.system(_SYSTEM[a])
        if a == "nothalt":
            return can.system(can.NOTHALT, b.lok)
        if a == "tempo":
            return can.tempo(b.lok, b.wert)
        if a == "richtung":
            return can.richtung(b.lok, b.wert)
        if a == "funktion":
            return can.funktion(b.lok, b.nr, b.wert)
        if a == "zubehoer":
            return can.zubehoer(b.protokoll, b.adresse + self.versatz, b.wert, b.strom)
        if a == "frage_tempo":
            return can.tempo(b.lok)
        if a == "frage_richtung":
            return can.richtung(b.lok)
        return can.funktion(b.lok, b.nr)

    def pruefen(self, b: dict) -> None:
        if b["typ"] == "zubehoer" and self.versatz:
            try:
                can.uid_von(b["protokoll"], b["adresse"] + self.versatz)
            except ValueError:
                from .treiber import Abgelehnt
                raise Abgelehnt("Diese Zubehöradresse liegt mit dem Versatz außerhalb des Bereichs.") from None

    def senden(self, b: Befehl, stand: dict | None = None) -> can.Rahmen:
        r = self.rahmen(b)
        self.waechter.senden(r)
        return r

    def senden_roh(self, r: can.Rahmen, profil: str) -> can.Rahmen:
        self.waechter.senden(r, profil)
        return r

    def empfangen(self, zeit: float) -> can.Rahmen | None:
        return self.bus.empfangen(zeit)

    def pause(self, gesendet, abstand: float) -> float:
        return 0 if gesendet.befehl in (can.PING, can.BOOTLOADER, can.KONFIG) else abstand   # Rohrahmen ohne Pause

    def auswerten(self, kern, r: can.Rahmen) -> None:
        d, befehl, antwort = r.daten, r.befehl, r.antwort
        kern.mitlesen(r)
        if len(d) < 4 or (not antwort and r.hash == can.HASH):
            return                                      # das eigene Echo sagt nichts
        nummer = int.from_bytes(d[:4], "big")
        with kern.sperre:
            if befehl == can.ZUBEHOER:
                if len(d) >= 6 and d[5] and d[4] <= 3:  # „Strom aus“ ändert nichts an der Stellung
                    ziel = can.adresse_von(nummer)
                    if ziel and ziel[1] - self.versatz >= 1:
                        kern.e_zubehoer(ziel[0], ziel[1] - self.versatz, d[4])
                return
            if befehl == can.SYSTEM:
                if len(d) >= 5:
                    sub = d[4]
                    if nummer:
                        if sub == can.NOTHALT and lokformat.aus_can_id(nummer) is not None:
                            kern.e_nothalt(nummer, antwort)
                    elif sub in (can.STOP, can.GO):
                        kern.e_spannung(sub == can.GO, antwort)
                    elif sub == can.HALT:
                        kern.e_halt(antwort)
                return
            if befehl not in (can.TEMPO, can.RICHTUNG, can.FUNKTION) or lokformat.aus_can_id(nummer) is None:
                return                                  # Abfrage oder Echo einer unbekannten Lok
            if befehl == can.TEMPO and len(d) == 6:
                wert = int.from_bytes(d[4:], "big")
                if wert <= 1000:
                    kern.e_tempo(nummer, wert, antwort)
            elif befehl == can.RICHTUNG and len(d) == 5:
                kern.e_richtung(nummer, d[4], antwort)
            elif befehl == can.FUNKTION and len(d) == 6 and d[4] <= 31:
                kern.e_funktion(nummer, d[4], int(bool(d[5])), antwort)

    def sim(self, m: dict) -> None:
        """Nur in der Simulation: eine MS2 spielen."""
        typ, fremd = m["typ"], self.bus.fremd
        if typ == "gleisspannung":
            fremd(can.system(can.GO if m["ein"] else can.STOP))
        elif typ == "halt":
            fremd(can.system(can.HALT))
        elif typ == "lok_tempo":
            fremd(can.tempo(m["lok"], m["tempo"]))
        elif typ == "lok_richtung":
            fremd(can.richtung(m["lok"], m["richtung"]))
        elif typ == "lok_funktion":
            fremd(can.funktion(m["lok"], m["nr"], int(m["an"])))
        elif typ == "lok_nothalt":
            fremd(can.system(can.NOTHALT, m["lok"]))
        elif typ == "zubehoer":
            fremd(can.zubehoer(m["protokoll"], m["adresse"], m["stellung"], True))
        else:
            from .treiber import Abgelehnt
            raise Abgelehnt("Das kann eine MS2 nicht.")
