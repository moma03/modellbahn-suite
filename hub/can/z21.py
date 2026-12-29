"""Treiber für Roco/Fleischmann Z21 (Z21 LAN Protokoll 1.13, UDP 21105).

Anmeldung und Lebenszeichen sind reine Anfragen: LAN_SET_BROADCASTFLAGS, LAN_SYSTEMSTATE_GETDATA,
LAN_GET_HWINFO, LAN_RMBUS_GETDATA, LAN_CAN_DETECTOR (Abfrage), LAN_RAILCOM_GETDATA, LAN_X_GET_LOCO_INFO;
beim Beenden LAN_LOGOFF. Dauerhafte Einstellungen der Z21 (Lok-/Weichenformat, CVs) werden nie geschrieben.
"""
from __future__ import annotations

import select
import socket
import struct
import time
from collections import OrderedDict, deque

from gemeinsam import lokformat

from . import bus as can
from .treiber import Abgelehnt, Befehl, FremdeZentrale

# Header (little endian)
HWINFO, LOGOFF, XBUS, FLAGS = 0x1A, 0x30, 0x40, 0x50
RBUS, RBUS_FRAGE, STATUS, STATUS_FRAGE = 0x80, 0x81, 0x84, 0x85
RAILCOM, RAILCOM_FRAGE, LOCONET_MELDER, CAN_MELDER = 0x88, 0x89, 0xA4, 0xC4
# Schalten, Fahren, R-Bus, RailCom; dazu CAN- und LocoNet-Melder
BROADCAST = 0x00000001 | 0x00000002 | 0x00000004 | 0x00080000 | 0x08000000
ABOS = 16                      # mehr Loks merkt sich die Z21 je Kunde nicht
_NUR_FRAGEN = {HWINFO, LOGOFF, FLAGS, RBUS_FRAGE, STATUS_FRAGE, RAILCOM_FRAGE, CAN_MELDER}


def satz(header: int, daten: bytes = b"") -> bytes:
    return struct.pack("<HH", 4 + len(daten), header) + daten


def xbus(*bytes_) -> bytes:
    xor = 0
    for b in bytes_:
        xor ^= b
    return satz(XBUS, bytes([*bytes_, xor]))


def saetze(paket: bytes):
    """Ein UDP-Paket kann mehrere Datensätze tragen."""
    while len(paket) >= 4:
        laenge = int.from_bytes(paket[:2], "little")
        if not 4 <= laenge <= len(paket):
            return
        yield paket[:laenge]
        paket = paket[laenge:]


def adresse_bytes(adresse: int) -> tuple[int, int]:
    return (adresse >> 8) | (0xC0 if adresse >= 128 else 0), adresse & 0xFF


def stufe(tempo: int) -> int:
    """0–1000 → 0–126 Fahrstufen; wer fahren soll, bekommt mindestens Stufe 1."""
    return (tempo * 126 + 999) // 1000


def fahrbyte(richtung: int, schritt: int, nothalt: bool = False) -> int:
    """RVVVVVVV bei 128 Fahrstufen: 0 Halt, 1 Nothalt, 2–127 Stufe 1–126; R = 1 vorwärts."""
    v = 1 if nothalt else schritt + 1 if schritt else 0
    return (0x80 if richtung == 1 else 0) | v


def get_lok_info(adresse: int) -> bytes:
    return xbus(0xE3, 0xF0, *adresse_bytes(adresse))


def lok_info(x: bytes) -> dict | None:
    """LAN_X_LOCO_INFO ohne XOR, `x[0]` = 0xEF. Stufen sind auf 0–126 bzw. ihre eigene Höchststufe bezogen."""
    if len(x) < 6:
        return None
    adresse = ((x[1] & 0x3F) << 8) | x[2]
    art, v, richtung = x[3] & 0x07, x[4] & 0x7F, 1 if x[4] & 0x80 else 2
    if art == 4:
        schritt, hoechste = max(v - 1, 0), 126
    elif art == 2:                                      # 28 Stufen: VVVV und halbe Stufe V5
        vier = v & 0x0F
        schritt, hoechste = 0 if vier < 2 else (vier - 2) * 2 + 1 + (v >> 4 & 1), 28
    else:
        schritt, hoechste = max((v & 0x0F) - 1, 0), 14
    funktionen = {}
    if len(x) > 5:
        f = x[5]
        funktionen.update({0: f >> 4 & 1, 1: f & 1, 2: f >> 1 & 1, 3: f >> 2 & 1, 4: f >> 3 & 1})
    for i, erste in ((6, 5), (7, 13), (8, 21), (9, 29)):
        if len(x) > i:
            funktionen.update({erste + n: x[i] >> n & 1 for n in range(8 if erste < 29 else 3)})
    return {"adresse": adresse, "mm": bool(x[3] & 0x10), "schritt": schritt, "hoechste": hoechste,
            "richtung": richtung, "funktionen": funktionen}


class Z21(FremdeZentrale):
    art = "z21"
    protokolle = ("mm", "dcc")
    zeiten = {"antwort_stopp": 0.25, "zubehoer_abstand": 0.05}      # Spec 5.2.1: 50 ms zwischen zwei Weichen
    versuche_stopp = 3             # UDP verliert Pakete: STOPP viermal in einer Sekunde
    versuche_ruhig = 2
    halt_ist_zustand = True        # LAN_X_SET_STOP gilt, bis „Spannung ein“ kommt
    go_erst_nach_halt = True       # sonst führe nach verlorenen Paketen ein gemerktes Tempo wieder los
    go_nullt_alle = True

    def __init__(self, host: str, port: int = 21105, *, nur_lesen: bool = False, versatz: int = 0,
                 verlust: float = 7.0, rbus_module: int = 0):
        super().__init__(nur_lesen=nur_lesen, versatz=versatz)
        self.ziel, self.verlust, self.rbus_module = (host, port), verlust, rbus_module
        self.name = f"z21:{host}"
        self.firmware: int | None = None       # BCD, 0x0143 = 1.43
        self._sock: socket.socket | None = None
        self._wartend: deque[bytes] = deque()
        self._zuletzt = self._gemeldet = 0.0
        self._abos: OrderedDict[int, None] = OrderedDict()     # Loknummern, deren Änderungen die Z21 meldet
        self._vergessen: list[int] = []
        self._soll: dict[int, tuple[int, int]] = {}            # Lok → (befohlenes Tempo, gesendete Stufe)
        self._protokoll: dict[int, str] = {}                    # Adresse → mm/dcc, wie zuletzt befohlen
        self._weichen: dict[int, str] = {}                      # FAdr → Protokoll
        self._rbus_bekannt: set[int] = set()
        self._can: dict[str, dict[int, tuple]] = {}             # CAN-Abschnitt → Liste der Loks in Teilen
        self._loconet: dict[str, set] = {}

    # ------------------------------------------------------------ Fähigkeiten

    def zentrale(self) -> dict:
        return {"art": "z21", "name": "Z21 (nachgebaut)" if self.simulation else "Z21", "protokolle": ["mm", "dcc"],
                "funktion_max": self.funktion_max, "stopp_bestaetigt": True, "railcom": "block",
                "rueckmelder": True, "ms2": False, "funktion_max_je": {"mm": 4}, "simulation": self.simulation}

    def funktion_hoechste(self, protokoll: str) -> int:
        return 4 if protokoll == "mm" else self.funktion_max

    def pruefen(self, b: dict) -> None:
        super().pruefen(b)
        if b["typ"] == "zubehoer":
            if b["stellung"] > 1:
                raise Abgelehnt("Die Z21 kennt je Adresse nur Rot und Grün (Stellung 0 oder 1).")
            if not 0 <= b["adresse"] - 1 + self.versatz <= 2047:
                raise Abgelehnt("Diese Zubehöradresse liegt mit dem Versatz außerhalb des Bereichs.")

    def impuls_s(self, ms: int) -> float:
        return max(ms, 100) / 1000

    def braucht_stand(self, b: Befehl) -> bool:
        return b.art == "tempo" and bool(b.wert)        # der Fahrbefehl setzt immer auch die Richtung

    # ------------------------------------------------------------ Verbindung

    def _roh_senden(self, paket: bytes) -> None:
        if self.nur_lesen and any(not self._ist_frage(s) for s in saetze(paket)):
            raise can.Gesperrt(f"Senden gesperrt: {paket.hex(' ')}")
        try:
            self._sock.send(paket)
        except ConnectionRefusedError:
            pass                                        # niemand da: das merkt die Frist
        except (OSError, AttributeError) as f:
            raise can.BusFehler(f"{self.name}: senden fehlgeschlagen ({f})") from f

    @staticmethod
    def _ist_frage(s: bytes) -> bool:
        header = int.from_bytes(s[2:4], "little")
        return header in _NUR_FRAGEN or header == XBUS and s[4:6] in (b"\xe3\xf0", b"\x21\x24")

    def oeffnen(self) -> None:
        try:
            self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            self._sock.connect(self.ziel)
        except OSError as f:
            self.schliessen()
            raise can.BusFehler(f"{self.name}: {f.strerror or f}") from f
        self._wartend.clear()
        self._soll.clear()
        self._anmelden()
        self._roh_senden(satz(HWINFO) + satz(RBUS_FRAGE, b"\0") + satz(RBUS_FRAGE, b"\1")
                         + satz(CAN_MELDER, b"\x00\x00\xd0"))
        for nummer in self._abos:
            self._roh_senden(get_lok_info(lokformat.aus_can_id(nummer)[1]))
        ende = time.monotonic() + min(1.0, self.verlust)
        while not self._wartend:                        # erst eine Antwort heißt „verbunden“
            if not self._lesen(max(ende - time.monotonic(), 0)) and time.monotonic() >= ende:
                self.schliessen()
                raise can.BusFehler(f"{self.name}: die Z21 antwortet nicht")
        self._zuletzt = self._gemeldet = time.monotonic()

    def _anmelden(self) -> None:
        self._roh_senden(satz(FLAGS, BROADCAST.to_bytes(4, "little")) + satz(STATUS_FRAGE))

    def schliessen(self) -> None:
        if self._sock:
            try:
                self._sock.send(satz(LOGOFF))
            except OSError:
                pass
            self._sock.close()
            self._sock = None

    def beenden(self) -> None:
        if self.attrappe:
            self.attrappe.beenden()

    def stoerung(self) -> str | None:
        if self._sock and time.monotonic() - self._zuletzt > self.verlust:
            return f"{self.name}: keine Antwort mehr von der Z21"
        return None

    def takt(self) -> None:
        jetzt = time.monotonic()
        if self._sock and jetzt - self._gemeldet >= min(2.0, self.verlust / 3):
            self._gemeldet = jetzt
            self._anmelden()                            # auch die Broadcast-Wahl kann verloren gegangen sein
            frage = satz(RAILCOM_FRAGE, b"\x01\x00\x00")            # reihum die nächste Lok
            for nummer in [n for n, (tempo, _) in list(self._soll.items()) if tempo][-4:]:   # die fahrenden öfter
                adresse = lokformat.aus_can_id(nummer)[1]
                frage += satz(RAILCOM_FRAGE, b"\x01" + adresse.to_bytes(2, "little"))
            self._roh_senden(frage)

    def _lesen(self, zeit: float) -> bool:
        try:
            if not select.select([self._sock], [], [], zeit)[0]:
                return False
            paket = self._sock.recv(2048)
        except ConnectionRefusedError:
            time.sleep(min(zeit, 0.05))
            return False
        except (OSError, ValueError, TypeError) as f:
            raise can.BusFehler(f"{self.name}: {f}") from f
        self._wartend.extend(saetze(paket))
        self._zuletzt = time.monotonic()
        return True

    def empfangen(self, zeit: float) -> bytes | None:
        if not self._wartend:
            self._lesen(zeit)
        return self._wartend.popleft() if self._wartend else None

    # ------------------------------------------------------------ Senden

    def _abo(self, nummer: int) -> None:
        self._abos[nummer] = None
        self._abos.move_to_end(nummer)
        while len(self._abos) > ABOS:
            self._vergessen.append(self._abos.popitem(last=False)[0])

    def null_reihenfolge(self, nummern: list[int]) -> list[int]:
        """Die zuletzt benutzten Loks zum Schluss: so bleiben ihre Meldungen abonniert."""
        rang = {n: i for i, n in enumerate(self._abos)}
        return sorted(nummern, key=lambda n: rang.get(n, -1))

    def pakete(self, b: Befehl, stand: dict | None = None) -> bytes:
        a = b.art
        if a == "stop":
            return xbus(0x21, 0x80)
        if a == "go":
            return xbus(0x21, 0x81)
        if a == "halt":
            return xbus(0x80) + xbus(0x21, 0x24)        # die Status-Antwort zeigt: es ist angekommen
        if a == "zubehoer":
            fadr = b.adresse - 1 + self.versatz
            self._weichen[fadr] = b.protokoll
            return xbus(0x53, fadr >> 8, fadr & 0xFF, 0x80 | (8 if b.strom else 0) | b.wert)
        protokoll, adresse = lokformat.aus_can_id(b.lok)
        self._protokoll[adresse] = protokoll
        self._abo(b.lok)
        frage, ah_al = get_lok_info(adresse), adresse_bytes(adresse)
        richtung = (stand or {}).get("richtung")
        if a == "tempo" or a == "nothalt":
            if a == "nothalt" or richtung is None:      # nur Anhalten geht ohne bekannte Richtung
                assert a == "nothalt" or not b.wert
                self._soll.pop(b.lok, None)
                if richtung is None and not b.wiederholt:
                    return xbus(0x92, *ah_al) + frage   # LAN_X_SET_LOCO_E_STOP, ab Firmware 1.43
                return xbus(0xE4, 0x13, *ah_al, fahrbyte(richtung or 1, 0, True)) + frage
            self._soll[b.lok] = (b.wert, stufe(b.wert))
            return xbus(0xE4, 0x13, *ah_al, fahrbyte(richtung, stufe(b.wert))) + frage
        if a == "richtung":                             # der Kern hat vorher angehalten
            self._soll[b.lok] = (0, 0)
            return xbus(0xE4, 0x13, *ah_al, fahrbyte(b.wert, 0)) + frage
        if a == "funktion":
            return xbus(0xE4, 0xF8, *ah_al, (b.wert << 6) | b.nr) + frage
        return frage + satz(RAILCOM_FRAGE, b"\x01" + adresse.to_bytes(2, "little"))

    def senden(self, b: Befehl, stand: dict | None = None) -> bytes:
        paket = self.pakete(b, stand)
        self._roh_senden(paket)
        return paket

    def notstopp(self) -> None:
        if not self.nur_lesen:                          # auch ohne Verbindung: ein Paket kostet nichts
            try:
                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                    s.setblocking(False)
                    s.sendto(xbus(0x21, 0x80), self.ziel)
            except OSError:
                pass

    # ------------------------------------------------------------ Empfangen

    def _nummer(self, adresse: int, mm: bool = False) -> int | None:
        protokoll = self._protokoll.get(adresse) or ("mm" if mm and adresse <= 255 else "dcc")
        if not 1 <= adresse <= lokformat.ADRESSEN[protokoll]:
            return None
        return lokformat.can_id({"protokoll": protokoll, "adresse": adresse})

    def _tempo(self, nummer: int, schritt: int, hoechste: int) -> int:
        soll = self._soll.get(nummer)
        if soll and hoechste == 126:
            # MM rechnet die Z21 auf die Stufen des Decoders um, die Meldung weicht dann etwas ab
            spiel = 5 if lokformat.aus_can_id(nummer)[0] == "mm" else 0
            if schritt == soll[1] or (schritt and soll[1] and abs(schritt - soll[1]) <= spiel):
                return soll[0]
        return round(schritt * 1000 / hoechste)

    def auswerten(self, kern, s: bytes) -> None:
        header, d = int.from_bytes(s[2:4], "little"), s[4:]
        with kern.sperre:
            while self._vergessen:
                kern.e_vergessen(self._vergessen.pop())
            if header == XBUS:
                self._x(kern, d)
            elif header == STATUS and len(d) >= 13:
                self._status(kern, d[12])
            elif header == HWINFO and len(d) >= 8:
                self.firmware = int.from_bytes(d[4:8], "little")
                self.funktion_max = 31 if self.firmware >= 0x0142 else 28
            elif header == RBUS and len(d) >= 11:
                self._rbus(kern, d[0], d[1:11])
            elif header == RAILCOM and len(d) >= 12:
                self._railcom(kern, d)
            elif header == CAN_MELDER and len(d) >= 10:
                self._can_melder(kern, *struct.unpack("<HHBBHH", d[:10]))
            elif header == LOCONET_MELDER and len(d) >= 3:
                self._loconet_melder(kern, d[0], int.from_bytes(d[1:3], "little"), d[3:])

    def _status(self, kern, central: int) -> None:
        """CentralState: 0x01 Nothalt, 0x02 Spannung aus, 0x04 Kurzschluss, 0x20 Programmierbetrieb."""
        aus = bool(central & 0x26)
        kern.e_strom(not aus, bestaetigt=not aus)       # STOPP bestätigt nur der Rundruf
        if not aus:
            if central & 0x01:
                kern.e_alle_halt()
            else:
                kern.e_angehalten(False)

    def _x(self, kern, d: bytes) -> None:
        if len(d) < 2 or xbus(*d[:-1])[4:] != d:
            return                                      # Prüfsumme falsch
        x = d[:-1]
        if x[0] == 0x61 and len(x) >= 2:
            if x[1] in (0x00, 0x02, 0x08):              # aus, Programmierbetrieb, Kurzschluss
                kern.e_angehalten(False)
                kern.e_strom(False, bestaetigt=x[1] == 0x00, abbrechen=True)
            elif x[1] == 0x01:
                kern.e_angehalten(False)
                kern.e_strom(True)
        elif x[0] == 0x81:
            kern.e_alle_halt()
        elif x[0] == 0x62 and len(x) >= 3 and x[1] == 0x22:
            if x[2] & 0x01:
                kern.e_alle_halt()
            self._status(kern, x[2])
        elif x[0] == 0xEF and (i := lok_info(x)):
            if (nummer := self._nummer(i["adresse"], i["mm"])) is not None:
                kern.e_lok(nummer, self._tempo(nummer, i["schritt"], i["hoechste"]), i["richtung"],
                           {n: w for n, w in i["funktionen"].items() if n <= self.funktion_max})
        elif x[0] == 0x43 and len(x) >= 4 and x[3] in (1, 2):
            fadr = (x[1] << 8) | x[2]
            if fadr + 1 - self.versatz >= 1:
                kern.e_zubehoer(self._weichen.get(fadr, "dcc"), fadr + 1 - self.versatz, x[3] - 1)

    def _rbus(self, kern, gruppe: int, bytes_: bytes) -> None:
        """Die Z21 sagt nicht, welche Module es gibt. Bekannt ist ein Modul erst, wenn BAHN_RBUS_MODULE es nennt
        oder einer seiner Eingänge einmal belegt war – sonst bliebe „frei“ geraten."""
        for i, byte in enumerate(bytes_):
            modul = gruppe * 10 + i + 1
            if byte or modul <= self.rbus_module:
                self._rbus_bekannt.add(modul)
            if modul in self._rbus_bekannt:
                for eingang in range(8):
                    kern.e_melder(f"rbus:{modul}", eingang + 1, bool(byte >> eingang & 1))

    def _railcom(self, kern, d: bytes) -> None:
        adresse, optionen = int.from_bytes(d[0:2], "little"), d[9]
        if (nummer := self._nummer(adresse)) is None:
            return
        kmh = d[10] + (256 if optionen & 0x02 else 0) if optionen & 0x03 else None
        guete = min(d[11], 100) if optionen & 0x04 else None
        kern.e_railcom(nummer, kmh, guete)

    def _can_melder(self, kern, netz, modul, port, typ, wert1, wert2) -> None:
        adresse, kanal = f"can:{netz}:{modul}", port + 1
        if not 1 <= kanal <= 8:
            return
        if typ == 0x01:
            kern.e_melder(adresse, kanal, bool(wert1 & 0x1000))
        elif 0x11 <= typ <= 0x1F:
            melder = f"{adresse}/{kanal}"
            teile = self._can.setdefault(melder, {})
            if typ == 0x11:
                teile.clear()
            teile[typ] = (wert1, wert2)
            loks = []
            for t in range(0x11, 0x20):
                if t not in teile:
                    return                              # die Liste ist noch nicht zu Ende
                for wert in teile[t]:
                    if not wert:
                        kern.e_block(melder, loks)
                        return
                    nummer = self._nummer(wert & 0x3FFF)
                    if nummer is not None:
                        loks.append((nummer, {2: "vor", 3: "zurueck"}.get(wert >> 14)))

    def _loconet_melder(self, kern, typ: int, rueckmelder: int, info: bytes) -> None:
        adresse = f"loconet:{rueckmelder}"
        if typ == 0x01 and info:
            kern.e_melder(adresse, 1, bool(info[0]))
        elif typ == 0x11 and info:                      # LISSY-Blockstatus
            kern.e_melder(adresse, 1, bool(info[0]))
        elif typ in (0x02, 0x03) and len(info) >= 2:
            nummer = self._nummer(int.from_bytes(info[:2], "little"))
            if nummer is None:
                return
            loks = self._loconet.setdefault(adresse, set())
            (loks.add if typ == 0x02 else loks.discard)(nummer)
            kern.e_melder(adresse, 1, bool(loks))
            kern.e_block(adresse, [(n, None) for n in sorted(loks)])
