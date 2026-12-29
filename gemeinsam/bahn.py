"""`Bahn`: die Verbindung eines Moduls zum Bahn-Dienst (`python3 -m hub.can`), Bahn-Protokoll aus VERTRAG.md.

    bahn = Bahn("fahrpult")                       # verbindet sich im Hintergrund, immer wieder
    abmelden = bahn.beobachten(funktion)          # jede Meldung, dazu {"typ": "verbindung", "ok": bool}
    bahn.befehl({"typ": "halt"}, warten=3)        # ValueError (Satz des Dienstes) oder ConnectionError

Die Beobachter laufen nacheinander in einem eigenen Thread; sie dürfen `befehl` (auch mit `warten`) und
`stand` rufen. Die Meldungen nicht verändern: alle Beobachter bekommen dasselbe dict.
"""
from __future__ import annotations

import copy
import itertools
import json
import logging
import queue
import socket
import threading

log = logging.getLogger("suite.bahn")

PORT = 7171
MAX_ZEILE = 4 << 20
_NICHT_DA = "Der Bahn-Dienst läuft nicht."


def einarbeiten(stand: dict, m: dict) -> None:
    """Eine Meldung in den letzten bekannten Stand übernehmen."""
    typ = m.get("typ")
    if typ == "stand":
        stand.clear()
        stand.update(m)
    elif not stand:
        return
    elif typ == "gleisspannung":
        stand["gleisspannung"] = m.get("ein")
        if "angehalten" in m:
            stand["angehalten"] = m["angehalten"]
    elif typ == "status":
        stand["bus"] = {"name": m.get("bus"), "ok": m.get("ok"), "text": m.get("text"),
                        "nur_lesen": bool(m.get("nur_lesen"))}
        if not m.get("ok"):
            stand["gleisspannung"] = None
            stand["angehalten"] = False
            stand["railcom"] = []
    elif typ == "exklusiv":
        stand["exklusiv"] = {k: m.get(k) for k in ("aktiv", "profil", "grund", "meins")}
    elif typ in ("lok", "zubehoer"):
        liste = stand.setdefault("loks" if typ == "lok" else "zubehoer", [])
        schluessel = (m.get("protokoll"), m.get("adresse"))
        liste[:] = [e for e in liste if (e.get("protokoll"), e.get("adresse")) != schluessel] + [m]
    elif typ in ("melder", "melderstatus"):
        liste = stand.setdefault("melder", [])
        eintrag = next((e for e in liste if e.get("adresse") == m.get("adresse")), None)
        if eintrag is None:
            eintrag = {"adresse": m.get("adresse"), "belegt": []}
            liste.append(eintrag)
        if typ == "melderstatus":
            eintrag.update({k: v for k, v in m.items() if k not in ("typ", "belegt")})
            if isinstance(m.get("belegt"), list):
                eintrag["belegt"] = list(m["belegt"])
        elif isinstance(m.get("kanal"), int) and 1 <= m["kanal"] <= 8:
            belegt = eintrag["belegt"]
            belegt.extend([None] * (m["kanal"] - len(belegt)))
            belegt[m["kanal"] - 1] = m.get("belegt")
    elif typ in ("railcom", "block"):
        liste = stand.setdefault("railcom" if typ == "railcom" else "bloecke", [])
        felder = ("protokoll", "adresse") if typ == "railcom" else ("melder",)
        liste[:] = [e for e in liste if any(e.get(f) != m.get(f) for f in felder)]
        if typ == "railcom" or m.get("loks") is not None:           # null: unbekannt
            liste.append(m)
    elif typ == "melderbus":
        stand["melderbus"] = {k: m.get(k) for k in ("bus", "ok", "text")}


class Bahn:
    def __init__(self, name: str, host: str = "127.0.0.1", port: int = PORT, *, wiederholen: float = 1.0):
        self.name, self.ziel, self._wiederholen = name, (host, port), wiederholen
        self._sock: socket.socket | None = None
        self._schreiben = threading.Lock()
        self._sperre = threading.Lock()                  # Stand, Beobachter, Wartende
        self._stand: dict = {}
        self._beobachter: list = []
        self._warten: dict[int, list] = {}
        self._nummer = itertools.count(1)
        self._meldungen: queue.Queue = queue.Queue()
        self._halt = threading.Event()
        threading.Thread(target=self._verteilen, name=f"bahn-{name}-melden", daemon=True).start()
        threading.Thread(target=self._schleife, name=f"bahn-{name}", daemon=True).start()

    @property
    def verbunden(self) -> bool:
        return self._sock is not None

    def stand(self) -> dict:
        """Der letzte bekannte Stand (Kopie), leer ohne Verbindung."""
        with self._sperre:
            return copy.deepcopy(self._stand)

    def beobachten(self, funktion):
        with self._sperre:
            self._beobachter.append(funktion)

        def abmelden():
            with self._sperre:
                if funktion in self._beobachter:
                    self._beobachter.remove(funktion)
        return abmelden

    def befehl(self, m: dict, warten: float = 0.0, *, gilt=None) -> None:
        """Ohne `warten` nur abschicken. Sonst bis zur Antwort: ValueError, wenn der Dienst ablehnt,
        ConnectionError, wenn er fehlt oder schweigt.

        `gilt()` wird unmittelbar vor dem Senden in der Sendereihenfolge gefragt; False: der Befehl ist
        überholt und wird stillschweigend nicht gesendet."""
        if warten <= 0:
            self._schicke(m, gilt)
            return
        nummer = next(self._nummer)
        eintrag = [threading.Event(), None]
        with self._sperre:
            self._warten[nummer] = eintrag
        try:
            if not self._schicke({**m, "nr_befehl": nummer}, gilt):
                return
            if not eintrag[0].wait(warten):
                raise ConnectionError("Der Bahn-Dienst antwortet nicht.")
            antwort = eintrag[1]
            if antwort is None:
                raise ConnectionError("Die Verbindung zum Bahn-Dienst ist abgebrochen.")
            if antwort.get("typ") != "ok":
                raise ValueError(str(antwort.get("text") or "Der Bahn-Dienst hat abgelehnt."))
        finally:
            with self._sperre:
                self._warten.pop(nummer, None)

    def schliessen(self) -> None:
        self._halt.set()
        self._trennen(self._sock)
        self._meldungen.put(None)

    # ------------------------------------------------------------ intern

    @staticmethod
    def _trennen(sock) -> None:
        if sock:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def _schicke(self, m: dict, gilt=None) -> bool:
        sock = self._sock
        if not sock:
            raise ConnectionError(_NICHT_DA)
        roh = json.dumps(m, ensure_ascii=False).encode() + b"\n"
        try:
            with self._schreiben:
                if gilt and not gilt():
                    return False
                sock.sendall(roh)
        except OSError:
            self._trennen(sock)
            raise ConnectionError(_NICHT_DA) from None
        return True

    def _empfangen(self, m: dict) -> None:
        if m.get("typ") == "hallo":
            return
        with self._sperre:
            if m.get("typ") in ("ok", "fehler") and "nr_befehl" in m:
                eintrag = self._warten.get(m["nr_befehl"])
                if eintrag:
                    eintrag[1] = m
                    eintrag[0].set()
                return
            einarbeiten(self._stand, copy.deepcopy(m))
        self._meldungen.put(m)

    def _verteilen(self) -> None:
        while (m := self._meldungen.get()) is not None:
            with self._sperre:
                alle = list(self._beobachter)
            for funktion in alle:
                try:
                    funktion(m)
                except Exception:          # noqa: BLE001 – ein Beobachter darf die anderen nicht mitreißen
                    log.exception("Beobachter der Bahn")

    def _schleife(self) -> None:
        while not self._halt.is_set():
            try:
                sock = socket.create_connection(self.ziel, timeout=3)
            except OSError:
                self._halt.wait(self._wiederholen)
                continue
            sock.settimeout(None)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
            self._sock = sock
            puffer = b""
            try:
                self._schicke({"typ": "hallo", "protokoll": "stellwerk-gateway", "version": 1,
                               "rolle": self.name, "name": self.name})
                self._meldungen.put({"typ": "verbindung", "ok": True})
                while not self._halt.is_set() and (daten := sock.recv(65536)):
                    *zeilen, puffer = (puffer + daten).split(b"\n")
                    if len(puffer) > MAX_ZEILE:
                        break
                    for zeile in zeilen:
                        try:
                            m = json.loads(zeile)
                        except (ValueError, RecursionError):
                            continue
                        if isinstance(m, dict):
                            self._empfangen(m)
            except OSError:
                pass
            finally:
                self._sock = None
                sock.close()
                with self._sperre:
                    self._stand.clear()
                    for eintrag in self._warten.values():
                        eintrag[0].set()
                self._meldungen.put({"typ": "verbindung", "ok": False})
            self._halt.wait(self._wiederholen)
