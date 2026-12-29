"""CanDienst: der CAN-Bus samt Bahn-Protokoll, so wie ihn der Hub-Prozess benutzt."""
from __future__ import annotations

import logging
import queue
import threading

from . import protokoll
from .kern import Kern
from .server import Server
from .treiber import treiber_aus_text

log = logging.getLogger("hub.can")


class CanDienst:
    def __init__(self, bus: str = "sim", *, nur_lesen: bool = False, gleisbox_starten: bool = False,
                 host: str = "127.0.0.1", port: int = 7171, melden=None, zeiten: dict | None = None,
                 zubehoer_versatz: int = 0, verlust: float | None = None, rbus_module: int = 0):
        self.host, self.port, self.melden = host, port, melden
        treiber = treiber_aus_text(bus, nur_lesen=nur_lesen, gleisbox_starten=gleisbox_starten,
                                   versatz=zubehoer_versatz, verlust=verlust)
        if rbus_module and hasattr(treiber, "rbus_module"):
            treiber.rbus_module = rbus_module
        if gleisbox_starten and not treiber.zentrale()["ms2"]:
            log.warning("„Gleisbox starten“ gibt es nur mit Märklin – ohne Wirkung.")
        self.kern = Kern(treiber, nur_lesen=nur_lesen, zeiten=zeiten, verteilen=self._verteilen)
        self.server: Server | None = None
        self._meldungen: queue.Queue = queue.Queue(maxsize=5000)

    def starten(self) -> None:
        """Öffnet den Port (OSError, wenn er belegt ist) und den Bus. Sendet nichts."""
        self.server = Server((self.host, self.port), self.kern)
        self.port = self.server.server_address[1]
        self.kern.mitlesen = self.server.mitlesen
        if self.melden:
            threading.Thread(target=self._melder, name="can-melden", daemon=True).start()
        threading.Thread(target=self.server.serve_forever, args=(0.2,), name="can-server", daemon=True).start()
        self.kern.starten()

    def stoppen(self) -> None:
        self.kern.stoppen()
        if self.server:
            self.server.shutdown()
            self.server.schliessen_alle()
            self.server.server_close()
            self.server = None
        if self.melden:
            self._meldungen.put(None)

    def stand(self) -> dict:
        stand = self.server.stand(self) if self.server else self.kern.stand(self)
        return {**stand, "nur_lesen": self.kern.nur_lesen}

    def befehl(self, m: dict, *, quelle: str = "hub") -> None:
        """Wirft ValueError mit deutschem Satz, wenn der Befehl abgelehnt wird."""
        self.kern.befehl(m, quelle=quelle, besitzer=self)

    def stopp(self, zeit: float = 1.0) -> bool:
        """STOPP mit Vorrang. True, wenn das Gleis ihn bestätigt hat."""
        try:
            offen = self.kern.befehl({"typ": "gleisspannung", "ein": False}, quelle="hub")
        except ValueError as f:
            log.warning("STOPP nicht möglich: %s", f)
            return False
        return offen.fertig.wait(zeit) and offen.ok

    def _verteilen(self, m: dict) -> None:
        besitzer = m.get("_besitzer")
        ohne = {k: v for k, v in m.items() if k != "_besitzer"}
        if self.server:
            self.server.verteilen(m)
        if self.melden:
            if ohne["typ"] == "exklusiv":
                ohne["meins"] = besitzer is self
            try:
                self._meldungen.put_nowait(ohne)
            except queue.Full:
                pass

    def _melder(self) -> None:
        # eigener Thread: der Rückruf darf den Dienst aufrufen, ohne ihn zu verklemmen
        while (m := self._meldungen.get()) is not None:
            try:
                self.melden(m)
            except Exception:                  # noqa: BLE001
                log.exception("Fehler im Rückruf „melden“")


__all__ = ["CanDienst", "protokoll"]
