"""Nachgebaute Zentralen für `sim:z21`, `sim:dccex` und die Tests: sie sprechen die echten Bytes über die
Schleife 127.0.0.1 (DCC-EX auch über ein Pseudo-Terminal).

Beide sind absichtlich ungünstig: Sie merken sich Lok-Tempi über Halt und Strom-aus hinweg. Vergisst der
Dienst vor „Fahrt frei“ eine Null, fährt hier eine Lok los (`faehrt()`).

`stumm`: hört und antwortet nicht. `verliere(anfang, mal)`: die nächsten `mal` Nachrichten, die so beginnen,
gehen verloren. `weg`: wie abgesteckt. `fremd()`: ein zweiter Fahrregler.
"""
from __future__ import annotations

import os
import select
import socket
import struct
import threading

from gemeinsam import lokformat

from .z21 import saetze, satz, xbus


class _Attrappe:
    def __init__(self):
        self.sperre = threading.RLock()
        self.gesendet: list = []          # was angekommen ist
        self.stumm = self.weg = False
        self.strom = False
        self._verluste: list[list] = []
        self._ende = threading.Event()

    def verliere(self, anfang, mal: int = 1) -> None:
        with self.sperre:
            self._verluste.append([anfang, mal])

    def _verloren(self, nachricht) -> bool:
        if self.stumm or self.weg:
            return True
        for v in self._verluste:
            if v[1] > 0 and nachricht.startswith(v[0]):
                v[1] -= 1
                return True
        return False

    def beenden(self) -> None:
        self._ende.set()
        self._thread.join(2)


class AttrappeZ21(_Attrappe):
    def __init__(self, port: int = 0, firmware: int = 0x0143):
        super().__init__()
        self.firmware, self.nothalt = firmware, False
        self.loks: dict[int, dict] = {}       # Adresse → {"rv": RVVVVVVV, "f": Bits F0–F31}
        self.weichen: dict[int, int] = {}
        self.kunden: dict[tuple, dict] = {}
        self.rbus = [bytearray(10), bytearray(10)]
        self.can: dict[tuple, bool] = {}      # (Netz, Modul, Port) → belegt
        self.railcom: dict[int, tuple] = {}   # Adresse → (kmh, Güte)
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._sock.bind(("127.0.0.1", port))
        self.port = self._sock.getsockname()[1]
        self._thread = threading.Thread(target=self._laufen, name="attrappe-z21", daemon=True)
        self._thread.start()

    def _laufen(self) -> None:
        with self._sock:
            while not self._ende.is_set():
                try:
                    if not select.select([self._sock], [], [], 0.05)[0]:
                        continue
                    paket, wer = self._sock.recvfrom(2048)
                except OSError:
                    continue
                with self.sperre:
                    for s in saetze(paket):
                        if not self._verloren(s):
                            self.gesendet.append(s)
                            self._satz(s, wer)

    def faehrt(self) -> list[int]:
        with self.sperre:
            return [a for a, l in self.loks.items() if self.strom and not self.nothalt and l["rv"] & 0x7F > 1]

    def lok(self, adresse: int) -> dict:
        return self.loks.setdefault(adresse, {"rv": 0x80, "f": 0})

    def _an(self, wer, paket: bytes) -> None:
        if not self._verloren(paket):
            try:
                self._sock.sendto(paket, wer)
            except OSError:
                pass

    def _rundruf(self, paket: bytes, flag: int = 1, lok: int | None = None) -> None:
        for wer, k in list(self.kunden.items()):
            if k["flags"] & flag and (lok is None or lok in k["abos"]):
                self._an(wer, paket)

    def _info(self, adresse: int) -> bytes:
        l = self.lok(adresse)
        f = l["f"]
        db4 = (f & 1) << 4 | (f >> 1 & 0x0F)
        ah = adresse >> 8 | (0xC0 if adresse >= 128 else 0)
        return xbus(0xEF, ah, adresse & 0xFF, 4, l["rv"], db4, f >> 5 & 0xFF, f >> 13 & 0xFF, f >> 21 & 0xFF,
                    f >> 29 & 0x07)

    def _zentralstatus(self) -> int:
        return (0 if self.strom else 0x02) | (0x01 if self.nothalt else 0)

    def _rbus_satz(self, gruppe: int) -> bytes:
        return satz(0x80, bytes([gruppe]) + bytes(self.rbus[gruppe]))

    def _can_satz(self, schluessel, typ: int, wert1: int, wert2: int = 0) -> bytes:
        netz, modul, port = schluessel
        return satz(0xC4, struct.pack("<HHBBHH", netz, modul, port, typ, wert1, wert2))

    def _railcom_satz(self, adresse: int) -> bytes:
        kmh, guete = self.railcom[adresse]
        return satz(0x88, struct.pack("<HIHBBBBB", adresse, 1, 0, 0, 0x05 | (0x02 if kmh > 255 else 0),
                                      kmh & 0xFF, guete, 0))

    def _fahren(self, adresse: int, rv: int) -> None:
        l = self.lok(adresse)
        if l["rv"] != rv:
            l["rv"] = rv
            self._rundruf(self._info(adresse), lok=adresse)

    def _schalten(self, ein: bool) -> None:
        self.strom = ein
        if ein:
            self.nothalt = False
        self._rundruf(xbus(0x61, int(ein)))

    def _satz(self, s: bytes, wer) -> None:
        header, d = int.from_bytes(s[2:4], "little"), s[4:]
        if header == 0x30:
            self.kunden.pop(wer, None)
            return
        kunde = self.kunden.setdefault(wer, {"flags": 0, "abos": []})
        if header == 0x50:
            kunde["flags"] = int.from_bytes(d[:4], "little")
        elif header == 0x85:
            self._an(wer, satz(0x84, bytes(12) + bytes([self._zentralstatus(), 0, 0, 0x7B])))
        elif header == 0x1A:
            self._an(wer, satz(0x1A, struct.pack("<II", 0x201, self.firmware)))
        elif header == 0x81 and d[0] < 2:
            self._an(wer, self._rbus_satz(d[0]))
        elif header == 0xC4:
            for schluessel, belegt in self.can.items():
                self._an(wer, self._can_satz(schluessel, 1, 0x1100 if belegt else 0x0100))
        elif header == 0x89:
            adresse = int.from_bytes(d[1:3], "little") or next(iter(self.railcom), 0)
            if adresse in self.railcom:
                self._an(wer, self._railcom_satz(adresse))
        elif header == 0x40:
            self._xbus(d[:-1], kunde, wer)

    def _xbus(self, x: bytes, kunde: dict, wer) -> None:
        adresse = lambda i: (x[i] & 0x3F) << 8 | x[i + 1]
        if x[:2] == b"\x21\x80":
            self._schalten(False)
        elif x[:2] == b"\x21\x81":
            self._schalten(True)
        elif x[:2] == b"\x21\x24":
            self._an(wer, xbus(0x62, 0x22, self._zentralstatus()))
        elif x[0] == 0x80:
            self.nothalt = True
            self._rundruf(xbus(0x81, 0))
        elif x[:2] == b"\xe3\xf0":
            a = adresse(2)
            if a in kunde["abos"]:
                kunde["abos"].remove(a)
            kunde["abos"] = [*kunde["abos"], a][-16:]
            self._an(wer, self._info(a))
        elif x[:2] == b"\xe4\x13":
            self._fahren(adresse(2), x[4])
        elif x[0] == 0x92 and self.firmware >= 0x0143:
            self._fahren(adresse(1), self.lok(adresse(1))["rv"] & 0x80 | 1)
        elif x[:2] == b"\xe4\xf8":
            a, bit = adresse(2), 1 << (x[4] & 0x3F)
            l = self.lok(a)
            neu = l["f"] | bit if x[4] >> 6 == 1 else l["f"] & ~bit
            if neu != l["f"]:
                l["f"] = neu
                self._rundruf(self._info(a), lok=a)
        elif x[0] == 0x53:
            fadr = x[1] << 8 | x[2]
            if x[3] & 8:
                self.weichen[fadr] = 1 + (x[3] & 1)
                self._rundruf(xbus(0x43, x[1], x[2], self.weichen[fadr]))
        elif x[0] == 0x43:
            self._an(wer, xbus(0x43, x[1], x[2], self.weichen.get(x[1] << 8 | x[2], 0)))
        else:
            self._an(wer, xbus(0x61, 0x82))

    # ------------------------------------------------------------ von außen

    def fremd(self, b: dict) -> None:
        """Ein anderer Fahrregler (geprüfter Protokollbefehl)."""
        with self.sperre:
            typ = b["typ"]
            adresse = lokformat.aus_can_id(b["lok"])[1] if "lok" in b else 0
            if typ == "gleisspannung":
                self._schalten(b["ein"])
            elif typ == "halt":
                self._xbus(b"\x80", {}, None)
            elif typ == "lok_tempo":
                schritt = (b["tempo"] * 126 + 999) // 1000
                self._fahren(adresse, self.lok(adresse)["rv"] & 0x80 | (schritt + 1 if schritt else 0))
            elif typ == "lok_richtung":
                self._fahren(adresse, 0x80 if b["richtung"] == 1 else 0)
            elif typ == "lok_funktion":
                self._xbus(bytes([0xE4, 0xF8, adresse >> 8, adresse & 0xFF, int(b["an"]) << 6 | b["nr"]]), {}, None)
            elif typ == "lok_nothalt":
                self._fahren(adresse, self.lok(adresse)["rv"] & 0x80 | 1)
            elif typ == "zubehoer":
                fadr = b["adresse"] - 1
                self._xbus(bytes([0x53, fadr >> 8, fadr & 0xFF, 0x88 | b["stellung"] & 1]), {}, None)

    def melde_rbus(self, modul: int, eingang: int, belegt: bool) -> None:
        with self.sperre:
            gruppe, i = divmod(modul - 1, 10)
            bit = 1 << (eingang - 1)
            self.rbus[gruppe][i] = self.rbus[gruppe][i] | bit if belegt else self.rbus[gruppe][i] & ~bit
            self._rundruf(self._rbus_satz(gruppe), 2)

    def melde_can(self, netz: int, modul: int, port: int, belegt: bool) -> None:
        with self.sperre:
            self.can[(netz, modul, port)] = belegt
            self._rundruf(self._can_satz((netz, modul, port), 1, 0x1100 if belegt else 0x0100), 0x00080000)

    def melde_can_loks(self, netz: int, modul: int, port: int, loks: list[tuple[int, str | None]]) -> None:
        werte = [a | {"vor": 0x8000, "zurueck": 0xC000, None: 0}[r] for a, r in loks] + [0]
        with self.sperre:
            for i in range(0, len(werte), 2):
                self._rundruf(self._can_satz((netz, modul, port), 0x11 + i // 2, werte[i],
                                             werte[i + 1] if i + 1 < len(werte) else 0), 0x00080000)

    def melde_loconet(self, typ: int, rueckmelder: int, info: bytes) -> None:
        with self.sperre:
            self._rundruf(satz(0xA4, bytes([typ]) + rueckmelder.to_bytes(2, "little") + info), 0x08000000)

    def melde_railcom(self, adresse: int, kmh: int, guete: int) -> None:
        with self.sperre:
            self.railcom[adresse] = (kmh, guete)
            for wer, k in list(self.kunden.items()):
                if k["flags"] & 4 and adresse in k["abos"]:
                    self._an(wer, self._railcom_satz(adresse))


class AttrappeDccEx(_Attrappe):
    def __init__(self, port: int = 0, seriell: bool = False):
        super().__init__()
        self.loks: dict[int, list] = {}       # Adresse → [Tempo-Byte, Funktionsbits]
        self.weichen: dict[int, int] = {}
        self.sensoren: dict[int, bool] = {}
        self._kunden: dict = {}               # Socket oder fd → Puffer
        self._server = self._pty = None
        if seriell:
            import tty
            haupt, neben = os.openpty()
            tty.setraw(neben)
            self.pfad, self._pty = os.ttyname(neben), neben
            self._kunden[haupt] = b""
            self.port = 0
        else:
            self._server = socket.create_server(("127.0.0.1", port))
            self.port = self._server.getsockname()[1]
        self._thread = threading.Thread(target=self._laufen, name="attrappe-dccex", daemon=True)
        self._thread.start()

    def faehrt(self) -> list[int]:
        with self.sperre:
            return [a for a, l in self.loks.items() if self.strom and l[0] & 0x7F > 1]

    def lok(self, adresse: int) -> list:
        return self.loks.setdefault(adresse, [0x80, 0])

    def _laufen(self) -> None:
        try:
            while not self._ende.is_set():
                lauscht = [self._server] if self._server else []
                try:
                    bereit = select.select([*lauscht, *self._kunden], [], [], 0.05)[0]
                except (OSError, ValueError):
                    continue
                for q in bereit:
                    if q is self._server:
                        with self.sperre:
                            self._kunden[q.accept()[0]] = b""
                        continue
                    try:
                        daten = os.read(q, 4096) if isinstance(q, int) else q.recv(4096)
                    except OSError:
                        daten = b""
                    with self.sperre:
                        if not daten:
                            self._weg(q)
                            continue
                        *ganz, rest = (self._kunden[q] + daten).split(b">")
                        self._kunden[q] = rest
                        for teil in ganz:
                            text = teil[teil.find(b"<") + 1:].decode("ascii", "replace")
                            if not self._verloren(text):
                                self.gesendet.append(f"<{text}>")
                                self._befehl(text.split(), q)
        finally:
            for q in list(self._kunden):
                self._weg(q)
            if self._server:
                self._server.close()
            if self._pty is not None:
                os.close(self._pty)

    def _weg(self, q) -> None:
        if self._kunden.pop(q, None) is not None:
            os.close(q) if isinstance(q, int) else q.close()

    def trennen(self) -> None:
        with self.sperre:
            for q in [q for q in self._kunden if not isinstance(q, int)]:
                q.shutdown(socket.SHUT_RDWR)

    def _an(self, q, text: str) -> None:
        if not self._verloren(text):
            try:
                os.write(q, f"<{text}>\n".encode()) if isinstance(q, int) else q.sendall(f"<{text}>\n".encode())
            except OSError:
                pass

    def _alle(self, text: str) -> None:
        for q in list(self._kunden):
            self._an(q, text)

    def _zustand(self, cab: int) -> str:
        byte, f = self.lok(cab)
        return f"l {cab} 0 {byte} {f}"

    def _setzen(self, cab: int, feld: int, wert: int) -> None:
        if self.lok(cab)[feld] != wert:
            self.lok(cab)[feld] = wert
            self._alle(self._zustand(cab))

    def _befehl(self, t: list[str], q) -> None:
        if not t:
            return
        if t == ["#"]:
            self._an(q, "# 50")
        elif t == ["s"]:
            self._an(q, "iDCC-EX V-5.0.0 / ATTRAPPE")
            self._an(q, f"p{int(self.strom)}")
        elif t == ["Q"]:
            for nr, belegt in self.sensoren.items():
                self._an(q, f"{'Q' if belegt else 'q'} {nr}")
        elif t in (["0"], ["1"]):
            self.strom = t == ["1"]
            self._alle(f"p{t[0]}")
        elif t == ["!"]:
            for cab in list(self.loks):
                self._setzen(cab, 0, self.loks[cab][0] & 0x80 | 1)
        elif t[0] == "t" and len(t) == 2:
            self._an(q, self._zustand(int(t[1])))
        elif t[0] == "t" and len(t) == 4:
            cab, schritt, richtung = int(t[1]), int(t[2]), int(t[3])
            self._setzen(cab, 0, richtung << 7 | (1 if schritt < 0 else schritt + 1 if schritt else 0))
        elif t[0] == "F" and len(t) == 4:
            cab, bit = int(t[1]), 1 << int(t[2])
            self._setzen(cab, 1, self.lok(cab)[1] | bit if t[3] == "1" else self.lok(cab)[1] & ~bit)
        elif t[0] == "a" and len(t) == 3:
            self.weichen[int(t[1])] = int(t[2])
        else:
            self._an(q, "X")

    def fremd(self, b: dict) -> None:
        with self.sperre:
            typ = b["typ"]
            cab = lokformat.aus_can_id(b["lok"])[1] if "lok" in b else 0
            if typ == "gleisspannung":
                self._befehl([str(int(b["ein"]))], None)
            elif typ == "halt":
                self._befehl(["!"], None)
            elif typ == "lok_tempo":
                schritt = (b["tempo"] * 126 + 999) // 1000
                self._befehl(["t", str(cab), str(schritt), str(self.lok(cab)[0] >> 7)], None)
            elif typ == "lok_richtung":
                self._befehl(["t", str(cab), "0", "1" if b["richtung"] == 1 else "0"], None)
            elif typ == "lok_funktion":
                self._befehl(["F", str(cab), str(b["nr"]), str(int(b["an"]))], None)
            elif typ == "lok_nothalt":
                self._befehl(["t", str(cab), "-1", str(self.lok(cab)[0] >> 7)], None)
            elif typ == "zubehoer":
                self._befehl(["a", str(b["adresse"]), str(b["stellung"])], None)

    def melde_sensor(self, nr: int, belegt: bool) -> None:
        with self.sperre:
            self.sensoren[nr] = belegt
            self._alle(f"{'Q' if belegt else 'q'} {nr}")
