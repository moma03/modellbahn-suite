"""TCP-Server des Bahn-Protokolls. Jeder Kunde hat eine eigene Warteschlange und einen eigenen Schreib-Thread:
ein langsamer oder toter Kunde hält weder den Bus noch die anderen auf."""
from __future__ import annotations

import logging
import queue
import socket
import socketserver
import threading

from . import protokoll
from .kern import OHNE_ANTWORT, Kern
from .melder import Melder

_MELDUNGEN = ("melder", "melderstatus", "melderbus")

log = logging.getLogger("hub.can.server")


class Kunde:
    def __init__(self, sock: socket.socket, name: str, platz: int = 2000):
        self.sock, self.name = sock, name
        self.mithoeren = self.tot = False
        self.rolle = None
        self.schlange: queue.Queue = queue.Queue(maxsize=platz)
        threading.Thread(target=self._schreiben, name="can-kunde", daemon=True).start()

    def schicke(self, m: dict) -> None:
        if self.tot:
            return
        try:
            self.schlange.put_nowait(protokoll.kodiere(m))
        except queue.Full:                      # liest nicht mehr: weg damit
            self.tot = True
            log.warning("%s liest nicht mit – getrennt", self.name)
            self.trennen()

    def trennen(self) -> None:
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def schliessen(self) -> None:
        self.trennen()
        while True:
            try:
                self.schlange.put_nowait(None)
                return
            except queue.Full:
                try:
                    self.schlange.get_nowait()
                except queue.Empty:
                    pass

    def _schreiben(self) -> None:
        while (roh := self.schlange.get()) is not None:
            try:
                self.sock.sendall(roh)
            except OSError:
                self.trennen()
                return


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, adresse: tuple[str, int], kern: Kern, name: str = "hub"):
        self.kern, self.name = kern, name
        self.kunden: set[Kunde] = set()       # geschützt durch kern.sperre
        self.melder = Melder()
        super().__init__(adresse, _Griff)

    def verteilen(self, m: dict) -> None:
        """Wird vom Kern unter seiner Sperre gerufen; blockiert nie."""
        besitzer = m.pop("_besitzer", None)
        for k in self.kunden:
            k.schicke({**m, "meins": k is besitzer} if m["typ"] == "exklusiv" else m)

    def stand(self, kunde) -> dict:
        with self.kern.sperre:
            kern, melder = self.kern.stand(kunde), self.melder.stand()
            return {**kern, **melder, "melder": melder["melder"] + kern["melder"]}

    def melder_getrennt(self, kunde) -> None:
        for m in self.melder.getrennt(kunde):
            self.kern.verteilen(m)

    def _an_melder(self, m: dict) -> None:
        """Vom Melder-Prozess: merken und verteilen. An ihn: die Befehle seiner Simulation."""
        ziele = [k for k in self.kunden if k.rolle == "melder"]
        if not ziele:
            raise ValueError("Der Melder-Prozess läuft nicht.")
        for k in ziele:
            k.schicke({k_: v for k_, v in m.items() if k_ != "nr_befehl"})

    def mitlesen(self, r) -> None:
        with self.kern.sperre:
            hoerer = [k for k in self.kunden if k.mithoeren]
            for k in hoerer:
                k.schicke({"typ": "rahmen", "id": r.can_id, "daten": r.daten.hex()})

    def behandeln(self, kunde: Kunde, m: dict) -> None:
        nummer = m.get("nr_befehl")
        dazu = {} if nummer is None else {"nr_befehl": nummer}
        fehler = lambda text: kunde.schicke({"typ": "fehler", "text": text, "befehl": m, **dazu})
        try:
            typ = m.get("typ")
            if typ == "mithoeren" and self.kern.treiber.zentrale()["ms2"]:
                kunde.mithoeren = bool(m.get("an"))
            elif typ in _MELDUNGEN:
                if kunde.rolle != "melder":
                    raise ValueError("Gleismelder meldet nur der Melder-Prozess.")
                with self.kern.sperre:
                    for meldung in self.melder.aufnehmen(m, kunde):
                        self.kern.verteilen(meldung)
            elif typ == "melder_sim":
                with self.kern.sperre:
                    self._an_melder(m)
            else:
                with self.kern.sperre:
                    offen = self.kern.befehl(m, quelle=kunde.name, besitzer=kunde)
                    if m.get("typ") == "abfrage":
                        kunde.schicke(self.stand(kunde))
                    if offen:                       # erst die Antwort vom Gleis zählt
                        offen.danach(lambda ok: fehler(offen.fehler or OHNE_ANTWORT) if not ok else
                                     dazu and kunde.schicke({"typ": "ok", **dazu}))
                        return
        except ValueError as f:
            fehler(str(f))
            return
        if dazu:
            kunde.schicke({"typ": "ok", **dazu})

    def schliessen_alle(self) -> None:
        with self.kern.sperre:
            for k in list(self.kunden):
                k.trennen()


class _Griff(socketserver.BaseRequestHandler):
    def handle(self) -> None:
        server: Server = self.server
        sock = self.request
        wer = f"{self.client_address[0]}:{self.client_address[1]}"
        kunde = Kunde(sock, wer)
        gemeldet = False                 # erst mit „hallo“ – eine Gesundheitsprüfung verbindet nur kurz, still
        with server.kern.sperre:         # Stand und Anmeldung in einem: nichts geht verloren
            kunde.schicke({**protokoll.hallo("gateway", server.name), "zentrale": server.kern.treiber.zentrale()})
            kunde.schicke(server.stand(kunde))
            server.kunden.add(kunde)
        leser = protokoll.ZeilenLeser(fehler=lambda text: log.warning("%s: %s", kunde.name, text))
        try:
            while daten := sock.recv(4096):
                for m in leser.futtern(daten):
                    if m.get("typ") == "hallo":
                        kunde.rolle = m.get("rolle")
                        kunde.name = f"{str(m.get('name') or m.get('rolle') or 'unbekannt')[:40]}@{self.client_address[0]}"
                        if not gemeldet:
                            log.info("verbunden: %s", kunde.name)
                            gemeldet = True
                        continue
                    try:
                        server.behandeln(kunde, m)
                    except Exception:    # noqa: BLE001 – eine kaputte Nachricht trennt niemanden
                        log.exception("%s: Nachricht nicht verarbeitet", kunde.name)
        except OSError:
            pass
        finally:
            with server.kern.sperre:
                server.kunden.discard(kunde)
                server.kern.getrennt(kunde)
                server.melder_getrennt(kunde)
            kunde.schliessen()
            log.log(logging.INFO if gemeldet else logging.DEBUG, "getrennt: %s", kunde.name)
