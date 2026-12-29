"""Was der Hub selbst über die Anlage weiß und befiehlt – alles über den Bahn-Dienst (gemeinsam/bahn.py)."""
from __future__ import annotations

import logging
import threading

from gemeinsam import web

log = logging.getLogger("hub.anlage")

ZEIT_STOPP = 1.0        # so lange wartet STOPP auf die Bestätigung vom Bus
ZEIT_BEFEHL = 2.0
ZEIT_LOS = 20.0         # „Fahrt frei“ nullt bei manchen Zentralen erst alle Loks
NICHT_BESTAETIGT = "STOPP nicht bestätigt – Netzteil ziehen."
OHNE_DIENST = "Der Bahn-Dienst läuft nicht."


class OhneBahn:
    """Steht da, wenn es gemeinsam/bahn.py nicht gibt: nie verbunden."""

    verbunden = False

    def beobachten(self, funktion):
        return lambda: None

    def befehl(self, m, warten=0.0):
        raise ConnectionError(OHNE_DIENST)

    def stand(self):
        return {}

    def schliessen(self):
        pass


def bahn_bauen(name: str, host: str, port: int):
    try:
        from gemeinsam.bahn import Bahn
    except ImportError as fehler:
        log.error("Ohne Bahn-Anbindung: %s", fehler)
        return OhneBahn()
    return Bahn(name, host, port)


class Anlage:
    def __init__(self, bahn, extra):
        self.bahn = bahn
        self.extra = extra                          # () → Felder, die nicht von der Bahn kommen
        self.verteiler = web.Verteiler(lambda: ("stand", self.stand()))
        self._senden = threading.Lock()
        self._gesendet: dict | None = None
        self._neu, self._ende = threading.Event(), threading.Event()
        self._abmelden = None

    def stand(self) -> dict:
        verbunden, s = False, {}
        try:
            verbunden = bool(self.bahn.verbunden)
            s = self.bahn.stand() if verbunden else {}
        except Exception:       # noqa: BLE001 – dann ist alles unbekannt
            log.exception("Bahn.stand()")
        bus = s.get("bus") or {}
        exklusiv = s.get("exklusiv")
        if not exklusiv or (isinstance(exklusiv, dict) and exklusiv.get("aktiv") is False):
            exklusiv = None
        spannung = s.get("gleisspannung")
        return {"bahn": verbunden,
                "gleisspannung": spannung if isinstance(spannung, bool) else None,
                "bus": {"name": bus.get("name") or bus.get("bus"), "ok": bus.get("ok") if verbunden else False,
                        "text": bus.get("text") if verbunden else OHNE_DIENST},
                "nur_lesen": bool(s.get("nur_lesen") or bus.get("nur_lesen")),
                "exklusiv": exklusiv, "angehalten": bool(s.get("angehalten")), **self.extra()}

    def melden(self) -> None:
        """Den Stand an alle Browser, wenn er sich geändert hat."""
        with self._senden:          # hält die Reihenfolge
            neu = self.stand()
            if neu != self._gesendet:
                self._gesendet = neu
                self.verteiler.senden("stand", neu)

    def _vom_bus(self, meldung: dict) -> None:
        """Kommt aus dem Faden der Bahn-Verbindung: nur vormerken."""
        if meldung.get("typ") not in ("lok", "zubehoer", "melder", "rahmen"):
            self._neu.set()

    def starten(self) -> None:
        self._abmelden = self.bahn.beobachten(self._vom_bus)
        threading.Thread(target=self._sender, name="hub-stand", daemon=True).start()

    def _sender(self) -> None:
        while not self._ende.is_set():
            self._neu.wait(1.0)     # auch ohne Meldung nachsehen: nichts darf stehen bleiben
            self._neu.clear()
            if not self._ende.is_set() and self.verteiler.anzahl():
                try:
                    self.melden()
                except Exception:   # noqa: BLE001
                    log.exception("Stand senden")

    def stoppen(self) -> None:
        self._ende.set()
        self._neu.set()
        self.verteiler.schliessen()
        abmelden, self._abmelden = self._abmelden, None
        if abmelden:
            abmelden()
            self.bahn.schliessen()

    # ------------------------------------------------------------ Befehle
    def _befehl(self, m: dict, zeit: float) -> None:
        try:
            if not self.bahn.verbunden:
                raise ConnectionError(OHNE_DIENST)
            self.bahn.befehl(m, warten=zeit)
        finally:
            self._neu.set()

    def stopp(self) -> None:
        """Gelungen nur, wenn der Bus bestätigt hat; sonst web.Fehler mit deutlichem Text."""
        try:
            self._befehl({"typ": "gleisspannung", "ein": False}, ZEIT_STOPP)
        except Exception as fehler:     # noqa: BLE001 – jeder Fehler heißt „nicht bestätigt“
            log.warning("STOPP: %s", fehler)
            raise web.Fehler(502, f"{NICHT_BESTAETIGT} {fehler}".strip()) from None

    def befehl(self, m: dict) -> None:
        try:
            self._befehl(m, ZEIT_LOS if m.get("typ") == "gleisspannung" else ZEIT_BEFEHL)
        except ValueError as fehler:
            raise web.Fehler(409, str(fehler)) from None
        except OSError as fehler:       # ConnectionError, TimeoutError
            raise web.Fehler(503, str(fehler) or OHNE_DIENST) from None
