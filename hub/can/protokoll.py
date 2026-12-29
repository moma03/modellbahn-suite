"""Das Bahn-Protokoll: das Gateway-Protokoll v1 des Stellwerks, erweitert um Loks und `exklusiv` (VERTRAG.md)."""
from __future__ import annotations

import json
import re

from gemeinsam import lokformat

from . import bus

NAME = "stellwerk-gateway"
VERSION = 1
PORT = 7171
MAX_ZEILE = 64 * 1024
SCHALTZEIT_MS = 200
MAX_BEKANNTE = 500
RICHTUNGEN = {"vor": 1, "zurueck": 2}


def hallo(rolle: str, name: str) -> dict:
    return {"typ": "hallo", "protokoll": NAME, "version": VERSION, "rolle": rolle, "name": name}


def kodiere(m: dict) -> bytes:
    return json.dumps(m, ensure_ascii=False, separators=(",", ":")).encode() + b"\n"


def _ganzzahl(wert, feld: str, von: int, bis: int) -> int:
    if isinstance(wert, bool) or not isinstance(wert, int):
        raise ValueError(f"{feld} muss eine ganze Zahl sein")
    if not von <= wert <= bis:
        raise ValueError(f"{feld} muss zwischen {von} und {bis} liegen")
    return wert


def _wahr(wert, feld: str) -> bool:
    if not isinstance(wert, bool):
        raise ValueError(f"{feld} muss true oder false sein")
    return wert


def _lok(m: dict) -> int:
    protokoll = m.get("protokoll")
    if protokoll not in lokformat.PROTOKOLLE:
        raise ValueError("protokoll muss 'mm', 'dcc' oder 'mfx' sein")
    adresse = _ganzzahl(m.get("adresse"), "adresse", 1, lokformat.ADRESSEN[protokoll])
    return lokformat.can_id({"protokoll": protokoll, "adresse": adresse})


def pruefe_befehl(m: dict) -> dict:
    """Prüft einen Befehl und gibt ihn bereinigt zurück; Loks als CAN-Kennung in `lok`. Wirft ValueError."""
    if not isinstance(m, dict):
        raise ValueError("Befehl muss ein JSON-Objekt sein")
    typ = m.get("typ")
    if typ == "zubehoer":
        protokoll = m.get("protokoll")
        if protokoll not in bus.ZUBEHOER_ADRESSEN:
            raise ValueError("protokoll muss 'mm' oder 'dcc' sein")
        return {"typ": typ, "protokoll": protokoll,
                "adresse": _ganzzahl(m.get("adresse"), "adresse", 1, bus.ZUBEHOER_ADRESSEN[protokoll]),
                "stellung": _ganzzahl(m.get("stellung"), "stellung", 0, 3),
                "schaltzeit_ms": _ganzzahl(m.get("schaltzeit_ms", SCHALTZEIT_MS), "schaltzeit_ms", 0, 2550)}
    if typ == "gleisspannung":
        return {"typ": typ, "ein": _wahr(m.get("ein"), "ein")}
    if typ == "bekannte_loks":
        loks = m.get("loks")
        if not isinstance(loks, list) or len(loks) > MAX_BEKANNTE or not all(isinstance(e, dict) for e in loks):
            raise ValueError(f"loks muss eine Liste mit höchstens {MAX_BEKANNTE} Loks sein")
        return {"typ": typ, "loks": [_lok(e) for e in loks]}
    if typ in ("abfrage", "halt"):
        return {"typ": typ}
    if typ == "lok_tempo":
        return {"typ": typ, "lok": _lok(m), "tempo": _ganzzahl(m.get("tempo"), "tempo", 0, 1000)}
    if typ == "lok_richtung":
        if m.get("richtung") not in RICHTUNGEN:
            raise ValueError("richtung muss 'vor' oder 'zurueck' sein")
        return {"typ": typ, "lok": _lok(m), "richtung": RICHTUNGEN[m["richtung"]]}
    if typ == "lok_funktion":
        b = {"typ": typ, "lok": _lok(m), "nr": _ganzzahl(m.get("nr"), "nr", 0, 31), "an": _wahr(m.get("an"), "an"),
             "hoechstens_s": None}
        if m.get("hoechstens_s") is not None:
            s = m["hoechstens_s"]
            if type(s) not in (int, float) or not 0.1 <= s <= 3600:       # wie dauer_s in lokformat
                raise ValueError("hoechstens_s muss zwischen 0,1 und 3600 liegen")
            b["hoechstens_s"] = s
        return b
    if typ == "lok_nothalt":
        return {"typ": typ, "lok": _lok(m)}
    if typ == "lok_abfrage":
        nummern = m.get("funktionen", [])
        if not isinstance(nummern, list) or len(nummern) > 32:
            raise ValueError("funktionen muss eine Liste sein")
        return {"typ": typ, "lok": _lok(m), "funktionen": sorted({_ganzzahl(n, "funktionen", 0, 31) for n in nummern})}
    if typ == "exklusiv":
        s = m.get("sekunden")
        if type(s) not in (int, float) or not 0 <= s <= 30:
            raise ValueError("sekunden muss zwischen 0 und 30 liegen")
        if s and m.get("profil") not in bus.PROFILE:
            raise ValueError("profil muss 'ms2-lesen' oder 'ms2-bootloader' sein")
        return {"typ": typ, "profil": m.get("profil"), "grund": str(m.get("grund") or "")[:120], "sekunden": s}
    if typ == "rahmen":
        daten = m.get("daten", "")
        if not isinstance(daten, str) or not re.fullmatch(r"(?:[0-9A-Fa-f]{2}){0,8}", daten):
            raise ValueError("daten muss aus höchstens 8 Bytes in Hex bestehen")
        return {"typ": typ, "rahmen": bus.Rahmen(_ganzzahl(m.get("id"), "id", 0, (1 << 29) - 1), bytes.fromhex(daten))}
    raise ValueError(f"unbekannter Befehl: {typ!r}")


class ZeilenLeser:
    """Zerlegt einen TCP-Strom in JSON-Nachrichten. Kaputte oder zu lange Zeilen werden verworfen."""

    def __init__(self, fehler=lambda text: None):
        self._puffer = b""
        self._fehler = fehler

    def futtern(self, daten: bytes) -> list[dict]:
        self._puffer += daten
        nachrichten = []
        *zeilen, self._puffer = self._puffer.split(b"\n")
        for zeile in zeilen:
            if not zeile.strip():
                continue
            try:
                m = json.loads(zeile)
            except (ValueError, RecursionError):
                self._fehler(f"keine gültige JSON-Zeile: {zeile[:80]!r}")
                continue
            if isinstance(m, dict):
                nachrichten.append(m)
        if len(self._puffer) > MAX_ZEILE:
            self._fehler("Zeile zu lang – verworfen")
            self._puffer = b""
        return nachrichten
