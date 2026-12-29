"""Zweite Aufnahme: Der Pi steckt als dritte MS2 am Bus, als Erweiterung – und schaut, was das Hauptgerät hergibt.

Anders als `aufnahme` SENDET dieses Programm, aber nur, was `erlaubt()` durchlässt: die Ping-Frage, die eigene
Kennung, Leseanfragen an das Hauptgerät und die Dateiliste, nach der jede MS2 eine neue fragt.
Nie: Fahren, Schalten, Stop/Go, Gleisbox starten, Firmware, Antworten auf andere Anfragen.

Zwei Stufen, jede einzeln zu bestätigen:
  1  fragen       ohne Kennung nach ms2-conf, lokliste und je Lok lokinfo fragen
  2  mitmachen    sich mit einer hohen Seriennummer melden (die niedrigste ist Hauptgerät) und 90 s zuhören

Gesendet wird mit `cansend`, mitgelesen mit `candump`; Start über `docker/aufnahme.sh --dritte`.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import threading
import time
from pathlib import Path

from .aufnahme import Abschnitt, Aufnahme
from .can import Gesperrt, Rahmen, hash_aus_uid, rahmen
from .firmware import datenstrom
from .lokdaten import als_text, namen

UID = 0x4DF00003                          # höher als jede bekannte MS2, damit sie nie Hauptgerät wird
HASH = hash_aus_uid(UID)
KENNUNG = UID.to_bytes(4, "big") + bytes([5, 6, 0x00, 0x33])
MAX_LOKS = 60


def _dateiliste() -> bytes:
    """Dieselben Versionen, die beide MS2 am 28.12.2026 nannten – wer gleich aktuell ist, bekommt kein Update."""
    dateien = [("lang.ms2", 5, 4, 61767), ("flashdb.ms2", 0, 16, 74688), ("mfxdefs.ms2", 0, 3, 1902),
               ("mfxdefs.bin", 0, 3, 772), ("050-ms2.bin", 5, 6, 93500), ("051-ms2.bin", 5, 6, 159219),
               ("052-ms2.bin", 5, 6, 126092), ("016-gb2.bin", 1, 70, 27063)]

    def voll(z: str) -> bytes:
        b = (z + "\n").encode()
        return b.ljust(-(-len(b) // 8) * 8)
    return b"".join([voll("[files]"), *(voll(z) for n, h, l, b in dateien
                                       for z in ("device", f" .name={n}", f" .vhigh={h}", f" .vlow={l}", f" .bytes={b}"))])


DATEILISTE = _dateiliste()


def erlaubt(r: Rahmen) -> bool:
    if r.hash != HASH:                    # Antworten tragen den Hash des Fragenden: nur die Dateiliste
        return (r.befehl == 0x20 and r.antwort and r.daten == b"files\0\0\0") or \
            (r.befehl == 0x21 and not r.antwort and r in _STROM_CACHE.get(r.hash, ()))
    if r.befehl == 0x18:
        return r.daten == (KENNUNG if r.antwort else b"")
    return r.befehl == 0x20 and not r.antwort and len(r.daten) == 8


_STROM_CACHE: dict[int, list[Rahmen]] = {}


class Teilnehmer:
    def __init__(self, a: Aufnahme, senden, pause: float = 0.02):
        self.a, self._senden, self.pause, self.gelesen = a, senden, pause, 0

    def senden(self, r: Rahmen) -> None:
        if not erlaubt(r):
            raise Gesperrt(f"Senden gesperrt: {r.text()}")
        self._senden(r)
        time.sleep(self.pause)

    def fragen(self, was: str, *zusatz: bytes, warten: float = 15.0) -> bytes | None:
        """Genau eine Anfrage, keine Wiederholung. None: keine oder eine unvollständige Antwort."""
        with self.a.sperre:
            ab = len(self.a.rahmen)
        for d in (was.encode(), *zusatz):
            self.senden(rahmen(0x20, d.ljust(8, b"\0"), hash_=HASH))
        ende = time.monotonic() + warten
        while time.monotonic() < ende and not self.a.ende:
            with self.a.sperre:
                teil = self.a.rahmen[ab:]
            fertig = [d for h, d, ok in Abschnitt(teil, 0).stroeme if h == HASH and ok]
            if fertig:
                return fertig[-1]
            time.sleep(min(0.05, warten / 20))
        return None

    def melden(self, dauer: float) -> list[str]:
        """Als MS2 mitmachen: jede Ping-Frage mit der Kennung beantworten, sonst nur zuhören."""
        with self.a.sperre:
            stand = len(self.a.rahmen)
        gefragt, offen = [], {}
        self.senden(rahmen(0x18, b"", hash_=HASH))
        self.senden(rahmen(0x18, KENNUNG, antwort=True, hash_=HASH))
        ende = time.monotonic() + dauer
        while time.monotonic() < ende and not self.a.ende:
            with self.a.sperre:
                neu, stand = self.a.rahmen[stand:], len(self.a.rahmen)
            for r in neu:
                if r.hash == HASH or r.antwort:
                    continue
                if r.befehl == 0x18 and not r.daten:
                    self.senden(rahmen(0x18, KENNUNG, antwort=True, hash_=HASH))
                elif r.befehl == 0x20:
                    text = r.daten.rstrip(b"\0").decode("ascii", "replace")
                    if offen.get(r.hash) == "files" and text.lower() == f"{UID:08x}":
                        self._dateiliste(r.hash)
                    offen[r.hash] = text
                    gefragt.append(f"{r.hash:04X}: {text}")
            time.sleep(min(0.02, dauer / 50))
        return gefragt

    def _dateiliste(self, an: int) -> None:
        _STROM_CACHE[an] = datenstrom(an, DATEILISTE)
        self.senden(rahmen(0x20, b"files\0\0\0", antwort=True, hash_=an))
        for r in _STROM_CACHE[an]:
            self.senden(r)


def lage(a: Aufnahme) -> tuple[int | None, str]:
    """(Hash des Hauptgeräts, Hinderungsgrund). Erst zuhören, dann fragen."""
    erg = a.abschnitt()
    with a.sperre:
        letzte = [r.daten[4] for r in a.rahmen if r.befehl == 0 and len(r.daten) == 5 and r.daten[4] in (0, 1)]
        hashes = {r.hash for r in a.rahmen}
        zentrale = any(r.befehl == 0x18 and r.antwort and len(r.daten) == 8 and r.daten[6] in (0xEE, 0xFF) for r in a.rahmen)
    if zentrale:
        return None, "Eine Central Station ist am Bus. Bitte abstecken."
    if erg.haupt is None:
        return None, "Kein Hauptgerät zu hören. Ist die Gleisbox an und steckt eine MS2?"
    if HASH in hashes:
        return None, "Ein anderes Gerät benutzt dieselbe Kennung wie dieses Programm."
    if letzte and letzte[-1] == 0:
        return None, "Die Anlage steht auf Stop. Bitte erst einschalten – auf Stop kann das Lesen die MS2 stören."
    return erg.haupt, ""


def ablauf(a: Aufnahme, t: Teilnehmer, *, frage=input, sagen=print, zeit: float = 1.0) -> bool:
    sagen("\nGleisbox an, Anlage auf Go, alle Züge stehen, mindestens die MS2 mit den Loks steckt.\n"
          "Erst höre ich 30 Sekunden nur zu …")
    a.marke("Dritte MS2: zuhören")
    time.sleep(30 * zeit)
    haupt, grund = lage(a)
    if grund:
        sagen("✗ " + grund)
        return False
    sagen(f"✓ Hauptgerät gefunden ({haupt:04X}).\n\n── Stufe 1: fragen ──\n"
          "Der Pi stellt Leseanfragen: Stand, Lokliste, dann jede Lok einmal. An der MS2 wird nichts geändert.")
    if frage("„ja“ = jetzt senden, alles andere = aufhören: ").strip().lower() != "ja":
        return False
    a.marke("Stufe fragen")
    conf = t.fragen("ms2-conf", warten=15 * zeit)
    sagen("  ms2-conf: " + (" ".join(als_text(conf).split()) if conf else "keine Antwort"))
    liste = t.fragen("lokliste", warten=60 * zeit)
    loks = namen(liste) if liste else []
    sagen(f"  lokliste: {len(loks)} Loks" if liste else "  lokliste: keine vollständige Antwort")
    fehlt = []
    for n in loks[:MAX_LOKS]:
        info = t.fragen("lokinfo", n[:8], n[8:16], warten=15 * zeit)
        sagen(f"  {als_text(n)}: " + (f"{len(info)} Byte" if info else "keine vollständige Antwort"))
        if not info:
            fehlt.append(n)
            if len(fehlt) == 3:
                sagen("  Drei Loks ohne Antwort – ich höre auf zu fragen.")
                break
    sagen("\nBitte schau auf beide MS2: Bedienbar wie vorher, Lokliste vollständig?\n\n── Stufe 2: mitmachen ──\n"
          f"Der Pi meldet sich 90 Sekunden als dritte MS2 (Seriennummer {UID:08X}, Software 5.6).\n"
          "Ändere in dieser Zeit am Hauptgerät ein Funktionssymbol einer unwichtigen MM- oder DCC-Lok.\n"
          "Bietet eine MS2 ein Update an: ABLEHNEN und Strg-C drücken.")
    if frage("„ja“ = jetzt senden, alles andere = aufhören: ").strip().lower() == "ja":
        a.marke("Stufe mitmachen")
        gefragt = t.melden(90 * zeit)
        sagen("\n".join(["  Das fragten die MS2: " + (", ".join(dict.fromkeys(gefragt)) or "nichts"), *a.abschnitt().bericht()]))
    return bool(liste) and not fehlt


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Aufnahme als dritte MS2 – sendet nach Rückfrage Leseanfragen")
    ap.add_argument("--ordner", default="daten/aufnahmen")
    ap.add_argument("--candump", default="candump")
    ap.add_argument("--cansend", default="cansend")
    ap.add_argument("--zeit", type=float, default=1.0, help=argparse.SUPPRESS)
    p = ap.parse_args(argv)
    pfad = Path(p.ordner) / time.strftime("%Y%m%d-%H%M%S-dritte-ms2.log")
    pfad.parent.mkdir(parents=True, exist_ok=True)
    with open(pfad, "w", encoding="utf-8") as ziel, \
            subprocess.Popen([p.candump, "-L", "-r", "1000000", "can0"], stdout=subprocess.PIPE,
                             stdin=subprocess.DEVNULL, text=True, bufsize=1) as quelle:
        a = Aufnahme(ziel)
        leser = threading.Thread(target=a.lesen, args=(quelle.stdout,), daemon=True)
        leser.start()
        t = Teilnehmer(a, lambda r: subprocess.run([p.cansend, "can0", r.text()], check=True, timeout=5))
        try:
            gut = ablauf(a, t, zeit=p.zeit)
            print("\nFertig. " + ("Alle Loks sind vollständig drauf." if gut else "Nicht alles kam an – der Mitschnitt hilft trotzdem."))
            return 0
        except (KeyboardInterrupt, EOFError):
            print("\nAbgebrochen. Was bis hier aufgenommen wurde, bleibt erhalten.")
            return 130
        except (OSError, subprocess.SubprocessError, Gesperrt) as fehler:
            print(f"\nAbbruch: {fehler}", file=sys.stderr)
            return 1
        finally:
            quelle.terminate()
            leser.join(2)
            print(f"Mitschnitt: {pfad.resolve()} ({len(a.rahmen)} Rahmen)")


if __name__ == "__main__":
    sys.exit(main())
