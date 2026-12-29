"""Loks aus einer laufenden MS2 lesen: `lokliste`, dann je Lok `lokinfo` + Name (zwei Rahmen zu 8 Byte).

Gesendet werden nur eine Ping-Frage und Konfig-Anfragen (siehe can.nur_lesen). Die Suite gibt sich nie als
Central Station oder MS2 aus. Jede Anfrage geht genau einmal hinaus; bleibt die Antwort aus, ist Schluss.

Stand: gegen die Simulation geprüft. An einer echten MS2 mit Software 5.6 noch NICHT erprobt.
"""
from __future__ import annotations

import time
from typing import Callable, NamedTuple

from . import lokdaten
from .can import hash_aus_uid, rahmen
from .firmware import aufgefuellt, crc_ccitt, tausch_beheben

SUITE_UID = 0x53554954                    # „SUIT“ – fest, wird nur für den Hash gebraucht
HASH = hash_aus_uid(SUITE_UID)
ZENTRALEN = {0xFFFF, 0xFFF0, 0xEEEE}
MAX_BYTES = 256 * 1024


class Abbruch(Exception):
    pass


class Geraet(NamedTuple):
    uid: int
    version: tuple[int, int]
    typ: int
    hash: int

    @property
    def ist_ms2(self) -> bool:
        return 0x0030 <= self.typ <= 0x003F


class Lok(NamedTuple):
    name: bytes
    info: bytes


class Ergebnis(NamedTuple):
    ms2: Geraet
    liste: bytes
    loks: list                            # leer, wenn nur die Liste gelesen wurde
    geprueft: bool                        # zweiter Durchgang stimmte überein
    hinweise: list


def geraete_suchen(bus, dauer: float = 2.0) -> tuple[list[Geraet], bool]:
    """Eine Ping-Frage, dann nur zuhören. Zweiter Wert: Zuletzt wurde Stop für die ganze Anlage gemeldet."""
    bus.senden(rahmen(0x18, b"", hash_=HASH))
    ende, gefunden, stop = time.monotonic() + dauer, {}, False
    while time.monotonic() < ende:
        r = bus.empfangen(max(0.0, ende - time.monotonic()))
        if not r:
            continue
        d = r.daten
        if r.befehl == 0x18 and r.antwort and len(d) == 8:
            uid = int.from_bytes(d[:4], "big")
            gefunden[uid] = Geraet(uid, (d[4], d[5]), int.from_bytes(d[6:8], "big"), r.hash)
        elif r.befehl == 0x00 and len(d) == 5 and d[4] in (0, 1):
            stop = d[4] == 0
    return list(gefunden.values()), stop


def ms2_waehlen(geraete: list[Geraet], stop: bool) -> Geraet:
    """Nur lesen, wenn die Lage eindeutig ist."""
    if any(g.typ in ZENTRALEN for g in geraete):
        raise Abbruch("Eine Central Station ist am Bus. Dann gibt die MS2 ihre Loks nicht heraus – bitte abstecken.")
    ms2 = [g for g in geraete if g.ist_ms2]
    if not ms2:
        raise Abbruch("Keine MS2 hat geantwortet.")
    if len(ms2) > 1:
        raise Abbruch("Mehrere MS2 am Bus. Bitte nur die anstecken, die gesichert werden soll.")
    if ms2[0].version[0] < 3:
        v = ms2[0].version
        raise Abbruch(f"Diese MS2 hat Software {v[0]}.{v[1]}. Sichern geht erst ab Version 3.")
    if any(g.hash == HASH for g in geraete):
        raise Abbruch("Ein Gerät am Bus benutzt denselben Hash wie die Suite.")
    if stop:
        raise Abbruch("Die Anlage steht auf Stop. Bitte erst einschalten – auf Stop kann das Lesen die MS2 stören.")
    return ms2[0]


class Leser:
    def __init__(self, bus, ms2: Geraet, *, warten: float = 60.0, luecke: float = 5.0, pause: float = 0.05):
        """`warten`: bis zum Beginn der Antwort. `luecke`: längste Stille mitten im Datenstrom."""
        self.bus, self.ms2, self.warten, self.luecke, self.pause = bus, ms2, warten, luecke, pause
        self.getauscht = 0                # Antworten, bei denen der Pi zwei Rahmen vertauscht hatte

    def anfordern(self, was: str, *zusatz: bytes) -> bytes:
        text = " ".join([was, *(lokdaten.als_text(z) for z in zusatz)]).strip()
        for d in (was.encode(), *zusatz):
            self.bus.senden(rahmen(0x20, d.ljust(8, b"\0"), hash_=HASH))
        ende = time.monotonic() + self.warten
        laenge, crc, puffer = None, 0, b""
        while time.monotonic() < ende:
            r = self.bus.empfangen(max(0.0, ende - time.monotonic()))
            if not r:
                continue
            if r.befehl == 0x18 and r.antwort and len(r.daten) == 8 and int.from_bytes(r.daten[6:8], "big") in ZENTRALEN:
                raise Abbruch("Während des Lesens hat sich eine Central Station gemeldet.")
            # Laut Protokoll trägt die Antwort den Hash des Fragenden; der Hash der MS2 wird auch angenommen.
            # 7 Byte im Kopf wären eine ungefragte Rundmeldung und gehören nicht zu dieser Antwort.
            if r.befehl != 0x21 or r.antwort or r.hash not in (HASH, self.ms2.hash):
                continue
            if len(r.daten) == 6:
                laenge, crc, puffer = int.from_bytes(r.daten[:4], "big"), int.from_bytes(r.daten[4:], "big"), b""
                if not 0 < laenge <= MAX_BYTES:
                    raise Abbruch(f"„{text}“: unglaubwürdige Länge {laenge}")
                ende = time.monotonic() + self.luecke
            elif len(r.daten) == 8 and laenge is not None:
                puffer += r.daten
                ende = time.monotonic() + self.luecke
                if len(puffer) >= len(aufgefuellt(bytes(laenge))):
                    if crc_ccitt(puffer) != crc:
                        puffer = tausch_beheben([puffer[i:i + 8] for i in range(0, len(puffer), 8)], crc)
                        if puffer is None:
                            raise Abbruch(f"„{text}“: Prüfsumme falsch")
                        self.getauscht += 1
                    if self.pause:
                        time.sleep(self.pause)
                    return puffer[:laenge]
        raise Abbruch(f"„{text}“: " + ("keine Antwort" if laenge is None else "Antwort unvollständig"))

    def liste(self) -> bytes:
        roh = self.anfordern("lokliste")
        if b"[lokliste]" not in roh:
            raise Abbruch("Die Antwort auf „lokliste“ ist keine Lokliste.")
        return roh

    def lok(self, name: bytes) -> bytes:
        info = self.anfordern("lokinfo", name[:8], name[8:16])
        erhalten = lokdaten.namen(info)
        if not erhalten or erhalten[0][:16] != name[:16]:
            raise Abbruch(f"„{lokdaten.als_text(name)}“ gefragt, aber eine andere Lok erhalten.")
        return info


def _tausch(leser: Leser) -> list[str]:
    return [f"In {leser.getauscht} Antworten kamen zwei Rahmen vertauscht an und wurden geordnet."] if leser.getauscht else []


def sichern(bus, *, nur_liste: bool = False, melden: Callable[[str], None] = print, suchen: float = 2.0,
            **zeiten) -> Ergebnis:
    melden("Suche Geräte am Bus …")
    ms2 = ms2_waehlen(*geraete_suchen(bus, suchen))
    melden(f"MS2 {ms2.uid:08X}, Software {ms2.version[0]}.{ms2.version[1]}")
    leser = Leser(bus, ms2, **zeiten)
    liste = leser.liste()
    namen = lokdaten.namen(liste)
    melden(f"Lokliste gelesen: {len(namen)} Loks")
    if nur_liste:
        return Ergebnis(ms2, liste, [], False, ["Nur die Lokliste, keine Einstellungen.", *_tausch(leser)])
    doppelt = {n[:16] for n in namen if [m[:16] for m in namen].count(n[:16]) > 1}
    if doppelt:
        wer = ", ".join(sorted(lokdaten.als_text(n) for n in doppelt))
        raise Abbruch(f"Mehrere Loks heißen gleich ({wer}). Die MS2 sucht nach dem Namen – bitte vorher umbenennen.")
    loks = []
    for i, n in enumerate(namen, 1):
        loks.append(Lok(n, leser.lok(n)))
        melden(f"  {i}/{len(namen)} {lokdaten.als_text(n)}")
    melden("Zweiter Durchgang zum Prüfen …")
    if lokdaten.namen(leser.liste()) != namen:
        raise Abbruch("Die Lokliste hat sich während des Lesens geändert. Bitte noch einmal sichern.")
    for l in loks:
        if lokdaten.unterschiede(l.info, leser.lok(l.name)):
            raise Abbruch(f"„{lokdaten.als_text(l.name)}“ war beim zweiten Lesen anders. Bitte noch einmal sichern.")
    melden("Beide Durchgänge stimmen überein.")
    return Ergebnis(ms2, liste, loks, True, _tausch(leser))
