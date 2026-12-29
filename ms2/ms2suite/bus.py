"""Der CAN-Bus über den Bahn-Dienst: dieselben Methoden wie früher der SocketCAN-Bus (senden, empfangen, schliessen).

Solange ein `BahnBus` offen ist, gehört der Bus der Suite allein (`exklusiv`, im Hintergrund erneuert). Geht diese
Zusage oder die Verbindung verloren, wirft jeder weitere Aufruf `Verloren` – der Auftrag bricht ab, statt mit
Lücken weiterzumachen. Welche Rahmen hinaus dürfen, prüft zusätzlich `can.Waechter` davor.
"""
from __future__ import annotations

import queue
import threading
import time

from .can import Rahmen

PROFILE = {"sichern": "ms2-lesen", "liste": "ms2-lesen", "probe": "ms2-bootloader", "schreiben": "ms2-bootloader"}
GRUENDE = {"sichern": "MS2-Sicherung", "liste": "MS2-Lokliste", "probe": "MS2-Probe", "schreiben": "MS2-Firmware schreiben"}
SEKUNDEN, ERNEUERN, WARTEN = 20.0, 4.0, 3.0


class Verloren(OSError):
    """Der Bus steht der Suite nicht mehr zur Verfügung."""


class BahnBus:
    def __init__(self, bahn, art: str, *, sekunden: float = SEKUNDEN, erneuern: float = ERNEUERN):
        self.bahn, self.erneuern = bahn, erneuern
        self._zusage = {"typ": "exklusiv", "profil": PROFILE[art], "grund": GRUENDE[art], "sekunden": sekunden}
        self._ein: queue.Queue[Rahmen] = queue.Queue()
        self._verloren: str | None = None
        self._bestaetigt = False
        self._zu = threading.Event()
        self._abmelden = bahn.beobachten(self._hoeren)
        try:
            bahn.befehl({"typ": "mithoeren", "an": True}, warten=WARTEN)
            bahn.befehl(self._zusage, warten=WARTEN)
        except (ValueError, ConnectionError) as fehler:
            self._aufraeumen()
            raise OSError(str(fehler)) from None
        self._takt = threading.Thread(target=self._erneuern, name="ms2-exklusiv", daemon=True)
        self._takt.start()

    def _hoeren(self, m: dict) -> None:
        typ = m.get("typ")
        if typ == "rahmen":
            try:
                self._ein.put(Rahmen(int(m["id"]) & 0x1FFFFFFF, bytes.fromhex(m["daten"])))
            except (KeyError, TypeError, ValueError):
                pass
        elif typ == "exklusiv":
            if m.get("aktiv") and m.get("meins"):
                self._bestaetigt = True
            elif self._bestaetigt:
                self._verlieren("Die Suite hat den Bus nicht mehr für sich allein.")
        elif typ == "verbindung" and not m.get("ok"):
            self._verlieren("Die Verbindung zum Bahn-Dienst ist abgebrochen.")
        elif typ == "status" and not m.get("ok"):
            self._verlieren(f"Der CAN-Bus ist gestört: {m.get('text')}.")

    def _verlieren(self, grund: str) -> None:
        self._verloren = self._verloren or grund

    def _pruefen(self) -> None:
        if self._verloren:
            raise Verloren(self._verloren)

    def _erneuern(self) -> None:
        while not self._zu.wait(self.erneuern):
            if self._verloren:                 # nie still neu belegen: dazwischen kann jemand anderes gesendet haben
                return
            try:
                self.bahn.befehl(self._zusage, warten=WARTEN)
            except (ValueError, ConnectionError) as fehler:
                self._verlieren(str(fehler))

    def senden(self, r: Rahmen) -> None:
        self._pruefen()
        try:
            self.bahn.befehl({"typ": "rahmen", "id": r.can_id, "daten": r.daten.hex()}, warten=WARTEN)
        except (ValueError, ConnectionError) as fehler:
            self._verlieren(str(fehler))
            self._pruefen()

    def empfangen(self, zeit: float) -> Rahmen | None:
        ende = time.monotonic() + zeit
        while True:
            self._pruefen()
            try:
                return self._ein.get(timeout=max(0.0, min(0.1, ende - time.monotonic())))
            except queue.Empty:
                if time.monotonic() >= ende:
                    return None

    def _aufraeumen(self) -> None:
        self._abmelden()
        for m in ({**self._zusage, "sekunden": 0}, {"typ": "mithoeren", "an": False}):
            try:
                self.bahn.befehl(m, warten=WARTEN)
            except (ValueError, ConnectionError):
                pass                           # nicht (mehr) unsere Zusage oder keine Verbindung: dann ist sie ohnehin frei

    def schliessen(self) -> None:
        self._zu.set()
        self._takt.join(WARTEN + 1)
        self._aufraeumen()
