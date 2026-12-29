"""Treiber für DCC-EX über Netz (TCP 2560) oder USB (seriell 115200), Textbefehle in <…>.
Fakten aus https://dcc-ex.com/reference/.

Anmeldung und Lebenszeichen sind reine Anfragen: <s>, <Q> und <t Lok> (Zustand erfragen).
Das Öffnen der seriellen Schnittstelle startet einen Arduino in der Regel neu (Gleis dann aus).
"""
from __future__ import annotations

import os
import re
import select
import socket
import threading
import time
from collections import deque

from gemeinsam import lokformat

from . import bus as can
from .treiber import Abgelehnt, Befehl, FremdeZentrale

_FRAGEN = re.compile(r"<(s|Q|t \d+)>")
_NACHRICHT = re.compile(rb"<([^<>]*)>")


class _Tcp:
    def __init__(self, host: str, port: int):
        self.sock = socket.create_connection((host, port), timeout=2)
        self.sock.settimeout(1.0)          # ein hängendes Senden hält STOPP nicht ewig auf

    def senden(self, daten: bytes) -> None:
        self.sock.sendall(daten)

    def empfangen(self, zeit: float) -> bytes | None:
        if not select.select([self.sock], [], [], zeit)[0]:
            return None
        daten = self.sock.recv(4096)
        if not daten:
            raise OSError("Verbindung getrennt")
        return daten

    def schliessen(self) -> None:
        self.sock.close()


class _Seriell:
    def __init__(self, pfad: str):
        import termios
        self.fd = os.open(pfad, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        try:
            a = termios.tcgetattr(self.fd)
            a[0], a[1], a[3] = 0, 0, 0                              # roh: nichts umsetzen, kein Echo
            a[2] = termios.CS8 | termios.CREAD | termios.CLOCAL
            a[4] = a[5] = termios.B115200
            a[6][termios.VMIN], a[6][termios.VTIME] = 0, 0
            termios.tcsetattr(self.fd, termios.TCSANOW, a)
        except (OSError, termios.error) as f:
            os.close(self.fd)
            raise OSError(f"keine serielle Schnittstelle ({f})") from f

    def senden(self, daten: bytes) -> None:
        ende = time.monotonic() + 1.0
        while daten:
            if not select.select([], [self.fd], [], max(ende - time.monotonic(), 0))[1]:
                raise OSError("Schnittstelle nimmt nichts an")
            daten = daten[os.write(self.fd, daten):]

    def empfangen(self, zeit: float) -> bytes | None:
        if not select.select([self.fd], [], [], zeit)[0]:
            return None
        daten = os.read(self.fd, 4096)
        if not daten:
            raise OSError("Schnittstelle getrennt")
        return daten

    def schliessen(self) -> None:
        os.close(self.fd)


class DccEx(FremdeZentrale):
    art = "dccex"
    protokolle = ("dcc",)
    funktion_max = 28              # nur F0–F28 meldet <l …> zurück
    zeiten = {"antwort_stopp": 0.4}
    versuche_stopp = 1

    def __init__(self, ziel: str, *, nur_lesen: bool = False, versatz: int = 0, verlust: float = 7.0):
        super().__init__(nur_lesen=nur_lesen, versatz=versatz)
        self.ziel, self.verlust = ziel, verlust
        self.seriell = ziel.startswith("/")
        self.name = f"dccex:{ziel}"
        self._leitung: _Tcp | _Seriell | None = None
        self._puffer = b""
        self._wartend: deque[str] = deque()
        self._zuletzt = self._gemeldet = 0.0
        self._soll: dict[int, tuple[int, int]] = {}
        self._senden = threading.RLock()           # Befehle und Lebenszeichen kommen aus zwei Threads

    def zentrale(self) -> dict:
        return {"art": "dccex", "name": "DCC-EX (nachgebaut)" if self.simulation else "DCC-EX", "protokolle": ["dcc"],
                "funktion_max": self.funktion_max, "stopp_bestaetigt": True, "railcom": "nein",
                "rueckmelder": True, "ms2": False, "simulation": self.simulation}

    def pruefen(self, b: dict) -> None:
        super().pruefen(b)
        if b["typ"] == "zubehoer":
            if b["stellung"] > 1:
                raise Abgelehnt("DCC-EX kennt je Adresse nur Rot und Grün (Stellung 0 oder 1).")
            if b["protokoll"] != "dcc":
                raise Abgelehnt("DCC-EX schaltet nur DCC-Zubehör.")
            if not 1 <= b["adresse"] + self.versatz <= 2044:
                raise Abgelehnt("Diese Zubehöradresse liegt mit dem Versatz außerhalb des Bereichs.")

    def braucht_stand(self, b: Befehl) -> bool:
        return b.art == "tempo" and bool(b.wert)

    # ------------------------------------------------------------ Verbindung

    def _schreiben(self, text: str) -> None:
        if self.nur_lesen and not all(_FRAGEN.fullmatch(t) for t in re.findall(r"<[^<>]*>", text)):
            raise can.Gesperrt(f"Senden gesperrt: {text}")
        try:
            with self._senden:
                self._leitung.senden(text.encode("ascii"))
        except (OSError, AttributeError) as f:
            raise can.BusFehler(f"{self.name}: senden fehlgeschlagen ({f})") from f

    def oeffnen(self) -> None:
        try:
            if self.seriell:
                self._leitung = _Seriell(self.ziel)
            else:
                host, _, port = self.ziel.partition(":")
                self._leitung = _Tcp(host, int(port or 2560))
        except (OSError, ValueError) as f:
            raise can.BusFehler(f"{self.name}: {getattr(f, 'strerror', None) or f}") from f
        self._puffer = b""
        self._wartend.clear()
        self._soll.clear()
        jetzt = time.monotonic()
        ende = jetzt + (min(5.0, self.verlust) if self.seriell else min(1.0, self.verlust))
        nochmal = 0.0
        while not self._wartend:                        # erst eine Antwort heißt „verbunden“
            if time.monotonic() >= nochmal:             # ein Arduino startet beim Öffnen erst neu
                nochmal = time.monotonic() + 1.0
                self._schreiben("<s><Q>")
            self._lesen(0.05)
            if time.monotonic() >= ende and not self._wartend:
                self.schliessen()
                raise can.BusFehler(f"{self.name}: DCC-EX antwortet nicht")
        self._zuletzt = self._gemeldet = time.monotonic()

    def schliessen(self) -> None:
        if self._leitung:
            try:
                self._leitung.schliessen()
            except OSError:
                pass
            self._leitung = None

    def beenden(self) -> None:
        if self.attrappe:
            self.attrappe.beenden()

    def stoerung(self) -> str | None:
        if self._leitung and time.monotonic() - self._zuletzt > self.verlust:
            return f"{self.name}: keine Antwort mehr von DCC-EX"
        return None

    def takt(self) -> None:
        jetzt = time.monotonic()
        if self._leitung and jetzt - self._gemeldet >= min(2.0, self.verlust / 3):
            self._gemeldet = jetzt
            self._lebenszeichen()

    def _lebenszeichen(self) -> None:
        self._schreiben("<s>")

    def _lesen(self, zeit: float) -> None:
        try:
            daten = self._leitung.empfangen(zeit)
        except (OSError, ValueError, TypeError, AttributeError) as f:
            raise can.BusFehler(f"{self.name}: {f}") from f
        if daten:
            self._puffer += daten
            ende = 0
            for m in _NACHRICHT.finditer(self._puffer):
                self._wartend.append(m[1].decode("ascii", "replace"))
                ende = m.end()
            self._puffer = self._puffer[ende:][-512:]
            self._zuletzt = time.monotonic()

    def empfangen(self, zeit: float) -> str | None:
        if not self._wartend:
            self._lesen(zeit)
        return self._wartend.popleft() if self._wartend else None

    # ------------------------------------------------------------ Senden

    def befehle(self, b: Befehl, stand: dict | None = None) -> str:
        a = b.art
        if a == "stop":
            return "<0>"
        if a == "go":
            return "<1>"
        if a == "halt":
            return "<!><#>"                             # <#> fragt sonst niemand: die Antwort zeigt, der Halt ist durch
        if a == "zubehoer":                             # den Impuls macht die Zentrale selbst
            return f"<a {b.adresse + self.versatz} {b.wert}>" if b.strom else ""
        cab = lokformat.aus_can_id(b.lok)[1]
        richtung = (stand or {}).get("richtung")
        dir_ = 0 if richtung == 2 else 1
        if a == "nothalt":
            self._soll.pop(b.lok, None)
            return f"<t {cab} -1 {dir_}><t {cab}>"
        if a == "tempo":
            schritt = (b.wert * 126 + 999) // 1000
            if richtung is None:                        # nur Anhalten geht ohne bekannte Richtung
                assert not b.wert
                schritt = -1
            self._soll[b.lok] = (b.wert, schritt)
            return f"<t {cab} {schritt} {dir_}><t {cab}>"
        if a == "richtung":                             # der Kern hat vorher angehalten
            self._soll[b.lok] = (0, 0)
            return f"<t {cab} 0 {1 if b.wert == 1 else 0}><t {cab}>"
        if a == "funktion":
            return f"<F {cab} {b.nr} {b.wert}><t {cab}>"
        return f"<t {cab}>"

    def senden(self, b: Befehl, stand: dict | None = None) -> str:
        text = self.befehle(b, stand)
        if text:
            self._schreiben(text)
        return text or "-"

    def notstopp(self) -> None:
        if not self.nur_lesen and self._leitung:
            try:
                self._schreiben("<0>")
            except can.BusFehler:
                pass

    # ------------------------------------------------------------ Empfangen

    def auswerten(self, kern, text: str) -> None:
        teile = text.split()
        if not teile:
            return
        kopf = teile[0]
        with kern.sperre:
            if kopf in ("p0", "p1") and teile[1:2] != ["PROG"]:
                ein = kopf == "p1"
                kern.e_strom(ein, abbrechen=not ein and kern.gleisspannung is True)
            elif kopf == "#":                           # Antwort auf <!><#>
                kern.e_alle_halt()
            elif kopf == "l" and len(teile) >= 5:
                self._lok(kern, teile[1:5])
            elif kopf in ("Q", "q") and len(teile) == 2 and teile[1].isdigit():
                kern.e_melder(f"dccex:{int(teile[1])}", 1, kopf == "Q")

    def _lok(self, kern, werte: list[str]) -> None:
        try:
            cab, _, byte, bits = (int(w) for w in werte)
        except ValueError:
            return
        if not 1 <= cab <= lokformat.ADRESSEN["dcc"] or not 0 <= byte <= 255:
            return
        nummer = lokformat.can_id({"protokoll": "dcc", "adresse": cab})
        schritt = max((byte & 0x7F) - 1, 0)
        soll = self._soll.get(nummer)
        tempo = soll[0] if soll and schritt == max(soll[1], 0) else round(schritt * 1000 / 126)
        kern.e_lok(nummer, tempo, 1 if byte & 0x80 else 2, {n: bits >> n & 1 for n in range(29)})
