"""Geführte Aufnahme: Wie übergibt eine MS2 als Hauptgerät ihre Lokliste an die zweite? Hört nur zu, sendet nie.

Gelesen wird die Ausgabe von `candump`; dieses Programm öffnet den CAN-Bus nicht selbst. Auf dem Pi startet es
`docker/aufnahme.sh`, das `can0` vorher auf listen-only stellt – dann kann auch der CAN-Baustein nicht senden.

Aus dem Mitschnitt vom 28.12.2026: Beim Start fragt das Erweiterungsgerät das Hauptgerät nach `ms2-conf` und bekommt
darin `.lldv`, den Stand der Lokliste. Ist er bekannt, holt es die Liste nicht. Deshalb wird hier zuerst am
Hauptgerät etwas geändert, während die Erweiterung abgezogen ist.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import NamedTuple

from .can import CANDUMP_L, Rahmen
from .lokdaten import als_text, namen
from .mitlesen import Auswertung

UEBERLAUF = Path("/sys/class/net/can0/statistics/rx_over_errors")
MS2_TYPEN = range(0x30, 0x40)
PING = 12.0                               # so oft fragt das Hauptgerät „Wer ist da?“


class Schritt(NamedTuple):
    id: str
    titel: str
    text: str
    warten: float                         # so lange nach „erledigt“ mindestens weiter zuhören
    zurueck: str = ""                     # bei Verlust ab diesem Schritt wiederholen


SCHRITTE = [
    Schritt("ruhe", "Ruhe", "Beide MS2 stecken, die Anlage ist an, kein Zug fährt.\n"
            "Notiere oder fotografiere die Lokliste an BEIDEN MS2.\n"
            "Danach nichts drücken.", 3 * PING),
    Schritt("ab", "Erweiterung abziehen", "Zieh die MS2 ab, die NICHT das Hauptgerät ist.\n"
            "Ob es die richtige war, steht gleich hier.", 2.5 * PING),
    Schritt("aendern", "Am Hauptgerät etwas ändern", "Nimm eine unwichtige MM- oder DCC-Lok (keine mfx).\n"
            "Lok konfigurieren → Lok-Funktionen → eine Taste → Symbol: ein anderes Symbol wählen, bestätigen.\n"
            "Merk dir Lok, Taste und altes Symbol. Das Symbol steht nur in der MS2, der Decoder bleibt unberührt.", 8),
    Schritt("an", "Erweiterung einstecken", "Steck die zweite MS2 wieder ein und warte, bis sie fertig gestartet ist.\n"
            "Das ist der wichtigste Teil: Jetzt müsste sie die Lokliste holen.", 25, "ab"),
    Schritt("live", "Symbol zurückstellen", "Beide MS2 stecken. Stell am Hauptgerät das alte Symbol wieder ein.", 15, "live"),
    Schritt("holen", "Lok an der Erweiterung wählen", "Wähle an der Erweiterung die Lok, deren Symbol du geändert hast,\n"
            "und zusätzlich eine, die du dort lange nicht gefahren hast. Gibt es dort im Lok-Menü „Aus Lokliste“,\n"
            "öffne es und blättere einmal durch. Nichts löschen, nicht fahren.", 10, "holen"),
    Schritt("allein", "Freiwillig: Erweiterung allein", "Zieh das Hauptgerät ab. Zeigt die andere MS2 jetzt eine eigene Lokliste?\n"
            "Fotografiere sie und vergleiche mit dem Foto vom Anfang. Nichts ändern.", 2.5 * PING),
    Schritt("zurueck", "Hauptgerät einstecken", "Steck das Hauptgerät wieder ein und warte, bis beide MS2 fertig sind.", 25, "zurueck"),
]


class Aufnahme:
    """Nimmt candump-Zeilen an, schreibt sie weg und beantwortet Fragen über den Abschnitt seit `marke()`."""

    def __init__(self, ziel, ueberlauf: Path = UEBERLAUF):
        self.ziel, self.ueberlauf = ziel, ueberlauf
        self.sperre, self.rahmen, self.ab, self.ende = threading.Lock(), [], 0, False
        self.verloren_ab = self._verloren()
        self.zuletzt = 0.0                                          # letzter Rahmen mit Konfigdaten

    def _verloren(self) -> int:
        try:
            return int(self.ueberlauf.read_text())
        except (OSError, ValueError):
            return 0

    def zeile(self, z: str) -> None:
        m = CANDUMP_L.search(z)
        if not m:
            return
        r = Rahmen(int(m["id"], 16) & 0x1FFFFFFF, bytes.fromhex(m["daten"]))
        with self.sperre:
            self.ziel.write(z.rstrip() + "\n")
            self.ziel.flush()
            self.rahmen.append(r)
            if r.befehl in (0x20, 0x21):
                self.zuletzt = time.monotonic()

    def lesen(self, quelle) -> None:
        for z in quelle:
            self.zeile(z)
        self.ende = True

    def marke(self, text: str) -> None:
        with self.sperre:
            self.ziel.write(f"# {time.strftime('%H:%M:%S')} {text}\n")
            self.ziel.flush()
            self.ab = len(self.rahmen)
        self.verloren_ab = self._verloren()

    def abschnitt(self) -> "Abschnitt":
        with self.sperre:
            return Abschnitt(self.rahmen[self.ab:], self._verloren() - self.verloren_ab)


class Abschnitt:
    def __init__(self, rahmen: list[Rahmen], ueberlauf: int):
        a = Auswertung()
        self.fragen, self.pinger, self.erweiterungen = [], [], {}
        for r in rahmen:
            a.rahmen(r)
            if r.befehl == 0x18 and not r.antwort and not r.daten:
                self.pinger.append(r.hash)
            if r.befehl == 0x18 and r.antwort and len(r.daten) == 8 and int.from_bytes(r.daten[6:], "big") in MS2_TYPEN:
                self.erweiterungen[r.hash] = int.from_bytes(r.daten[:4], "big")
            if r.befehl == 0x20 and not r.antwort:
                self.fragen.append((r.hash, r.daten))
        self.stroeme = a.fertig
        self.kaputt = a.abgebrochen + len(a.stroeme) + sum(not ok for *_, ok in a.fertig)
        self.ueberlauf, self.anzahl = ueberlauf, len(rahmen)

    @property
    def haupt(self) -> int | None:
        """Hash des Geräts, das zuletzt „Wer ist da?“ gefragt hat – das tut im Ruhezustand nur das Hauptgerät."""
        return self.pinger[-1] if self.pinger else None

    def listen(self) -> list[bytes]:
        return [d for _, d, ok in self.stroeme if ok and d.lstrip().startswith(b"[lokliste]")]

    def bericht(self) -> list[str]:
        raus = []
        for h, d in self.fragen:
            raus.append(f"  {h:04X} fragt: {als_text(d)}")
        for h, d, ok in self.stroeme:
            kopf = als_text(d).strip().split("\n")[0].strip()
            loks = f", {len(namen(d))} Loks" if kopf == "[lokliste]" else f", {als_text((namen(d) or [b'?'])[0])}" \
                if kopf == "[lokomotive]" else ""
            raus.append(f"  Antwort an {h:04X}: {kopf}{loks}, {len(d)} Byte, Prüfsumme {'stimmt' if ok else 'FALSCH'}")
        if self.kaputt or self.ueberlauf > 0:
            raus.append(f"  Achtung: {self.kaputt} Datenströme unvollständig, {max(0, self.ueberlauf)}-mal war der CAN-Baustein überlastet.")
        return raus


def beurteilen(s: Schritt, a: Abschnitt, haupt: int | None) -> tuple[bool, str]:
    """(gut, Satz dazu). Nicht gut heißt: Wiederholen lohnt sich."""
    if not a.anzahl:
        return False, "Vom Bus kam gar nichts. Ist die Gleisbox an und das CAN-Kabel fest?"
    if s.id == "ruhe":
        if haupt is None:
            return False, "Keine MS2 hat sich gemeldet. Stecken beide und ist die Anlage an?"
        if not a.erweiterungen:
            return False, "Nur eine MS2 ist zu sehen. Bitte beide einstecken."
        return True, f"Beide MS2 sind da. Das Erweiterungsgerät ist {', '.join(f'{u:08X}' for u in a.erweiterungen.values())}."
    if s.id == "ab":
        if a.haupt is not None and a.haupt != haupt:
            return False, "Das war das Hauptgerät. Steck es wieder ein, warte 30 Sekunden und zieh dann die andere MS2 ab."
        letzte = a.haupt is not None and not a.erweiterungen
        return (True, "Richtig, nur noch das Hauptgerät ist da.") if letzte else \
            (False, "Die zweite MS2 hat sich in diesem Schritt noch gemeldet. Ist sie wirklich ab?")
    if s.id == "allein":
        return (True, "Die Erweiterung läuft jetzt allein.") if a.haupt is not None and a.haupt != haupt else \
            (False, "Das Hauptgerät scheint noch zu stecken.")
    if s.id == "an" and a.listen():
        return True, f"Volltreffer: Lokliste mit {len(namen(a.listen()[-1]))} Loks vollständig aufgenommen."
    if a.kaputt:
        return False, "Der Pi hat Rahmen verloren, eine Antwort ist unvollständig."
    if s.id == "an":
        return False, "Die Erweiterung hat keine Lokliste geholt. War die Änderung am Hauptgerät bestätigt?"
    if s.id in ("live", "holen") and not a.stroeme and not a.fragen:
        return True, "Dabei wurde nichts übertragen. Auch das ist ein Ergebnis."
    return True, "Aufgenommen."


def fuehren(a: Aufnahme, schritte=SCHRITTE, *, frage=input, sagen=print, zeit: float = 1.0) -> bool:
    """`zeit` verkürzt die Wartezeiten in den Tests. True, wenn eine vollständige Lokliste dabei ist."""
    nummer = {s.id: i for i, s in enumerate(schritte)}
    i, haupt, treffer = 0, None, False
    while i < len(schritte):
        s = schritte[i]
        sagen(f"\n── Schritt {i + 1} von {len(schritte)}: {s.titel} ──\n{s.text}\n")
        a.marke(f"Schritt {s.id} beginnt")
        if s.id == "allein":
            if frage("Enter = erledigt, ü = überspringen: ").strip().lower() in ("ü", "u"):
                i = nummer["zurueck"] + 1 if "zurueck" in nummer else i + 1
                continue
        else:
            frage("Enter = erledigt: ")
        if s.id == "ab":
            a.marke("Schritt ab: abgezogen")                      # Pings von vorher zählen nicht
        ab = time.monotonic()
        sagen("Ich höre zu …")
        while (jetzt := time.monotonic()) - ab < s.warten * zeit or (
                jetzt - a.zuletzt < 4 * zeit and jetzt - ab < s.warten * zeit + 120 * zeit):
            if a.ende:
                raise OSError("candump ist beendet, die Aufnahme ist unterbrochen.")
            time.sleep(min(0.2, 0.05 + zeit / 5))
        erg = a.abschnitt()
        if s.id == "ruhe":
            haupt = erg.haupt
        treffer |= s.id == "an" and bool(erg.listen())
        gut, satz = beurteilen(s, erg, haupt)
        sagen("\n".join([*erg.bericht(), ("✓ " if gut else "✗ ") + satz]))
        if not gut and frage("Enter = wiederholen, w = trotzdem weiter: ").strip().lower() != "w":
            i = nummer.get(s.zurueck, i)
            continue
        i += 1
    return treffer


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Geführte Aufnahme mit zwei MS2 – sendet nie")
    ap.add_argument("--ordner", default="daten/aufnahmen")
    ap.add_argument("--candump", default="candump", help="Programm, das den Bus mitliest")
    ap.add_argument("--zeit", type=float, default=1.0, help=argparse.SUPPRESS)
    p = ap.parse_args(argv)
    pfad = Path(p.ordner) / time.strftime("%Y%m%d-%H%M%S-zwei-ms2.log")
    pfad.parent.mkdir(parents=True, exist_ok=True)
    befehl = [p.candump, "-L", "-r", "1000000", "can0"]
    with open(pfad, "w", encoding="utf-8") as ziel, \
            subprocess.Popen(befehl, stdout=subprocess.PIPE, stdin=subprocess.DEVNULL, text=True, bufsize=1) as quelle:
        a = Aufnahme(ziel)
        leser = threading.Thread(target=a.lesen, args=(quelle.stdout,), daemon=True)
        leser.start()
        try:
            treffer = fuehren(a, zeit=p.zeit)
            print("\nFertig. " + ("Die Übergabe der Lokliste ist vollständig drauf." if treffer else
                                  "Eine vollständige Lokliste ist nicht dabei – der Mitschnitt hilft trotzdem."))
            return 0
        except (KeyboardInterrupt, EOFError):
            print("\nAbgebrochen. Was bis hier aufgenommen wurde, bleibt erhalten.")
            return 130
        except OSError as fehler:
            print(f"\n{fehler}", file=sys.stderr)
            return 1
        finally:
            quelle.terminate()
            leser.join(2)
            print(f"Mitschnitt: {pfad.resolve()} ({len(a.rahmen)} Rahmen)")


if __name__ == "__main__":
    sys.exit(main())
