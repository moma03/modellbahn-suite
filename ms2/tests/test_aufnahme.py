"""Geführte Aufnahme mit zwei MS2: Ablauf gegen simulierte Rahmen, Pi-Skript gegen Ersatzbefehle."""
import io
import os
import signal
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

from ms2suite import aufnahme
from ms2suite.aufnahme import SCHRITTE, Aufnahme, fuehren
from ms2suite.can import aus_datei, als_candump, rahmen
from ms2suite.firmware import datenstrom
from ms2suite.simulation import _zeilen, beispiel_loks

HAUPT, ERW = 0x0B5F, 0x535E
UID = bytes.fromhex("4D77E72905060033")
SKRIPT = Path(__file__).resolve().parents[1] / "docker/aufnahme.sh"
LISTE = _zeilen("[lokliste]", " .dv=0", *(z for i, n in enumerate(beispiel_loks())
                                        for z in (f" .idx={i}", f" .name={n.decode('latin-1')}", f" .crc={i}")))


def ping(von, antwort=True):
    return [rahmen(0x18, b"", hash_=von), *([rahmen(0x18, UID, antwort=True, hash_=ERW)] if antwort else [])]


def uebergabe(luecke=False, tausch=False):
    strom = datenstrom(ERW, LISTE)
    if luecke:
        del strom[5]
    if tausch:
        strom[4], strom[5] = strom[5], strom[4]
    return [rahmen(0x20, b"lokliste", hash_=ERW), rahmen(0x20, b"lokliste", antwort=True, hash_=ERW), *strom]


GUT = {"ruhe": [ping(HAUPT)], "ab": [ping(HAUPT, False)], "aendern": [ping(HAUPT, False)], "an": [ping(HAUPT) + uebergabe()],
       "live": [ping(HAUPT)], "holen": [ping(HAUPT)], "allein": [ping(ERW, False)], "zurueck": [ping(HAUPT)]}


class Buehne:
    """Spielt den Menschen und den Bus: Bei „erledigt“ kommen die Rahmen des Schritts."""

    def __init__(self, ablauf, antworten=()):
        self.ablauf = {k: list(v) for k, v in ablauf.items()}
        self.log, self.text, self.schritte, self.antworten = io.StringIO(), [], [], list(antworten)
        self.a = Aufnahme(self.log, Path("/gibt/es/nicht"))

    def frage(self, was):
        if "wiederholen" in was:
            return self.antworten.pop(0) if self.antworten else ""
        titel = next(z for z in reversed(self.text) if "── Schritt" in z)
        s = next(s for s in SCHRITTE if f": {s.titel} ──" in titel)
        self.schritte.append(s.id)
        if s.id == "allein" and self.antworten[:1] == ["ü"]:
            return self.antworten.pop(0)
        teile = self.ablauf[s.id]
        self.jetzt = teile.pop(0) if len(teile) > 1 else teile[0]
        return ""

    def los(self):
        marke = self.a.marke

        def frage(was):
            raus = self.frage(was)
            if "erledigt" in was and raus == "":
                if self.schritte[-1] == "ab":              # hier setzt das Programm nach „erledigt“ eine zweite Marke
                    def spaeter(text):
                        marke(text)
                        self.a.marke = marke
                        self._senden()
                    self.a.marke = spaeter
                else:
                    self._senden()
            return raus
        return fuehren(self.a, frage=frage, sagen=self.text.append, zeit=0.001)

    def _senden(self):
        for r in self.jetzt:
            self.a.zeile(als_candump(r, 1.0))


class Ablauf(unittest.TestCase):
    def test_guter_lauf(self):
        b = Buehne(GUT)
        self.assertTrue(b.los())
        self.assertEqual(b.schritte, [s.id for s in SCHRITTE])
        self.assertTrue(any("Lokliste mit 6 Loks vollständig" in t for t in b.text))
        self.assertIn("# ", b.log.getvalue())

    def test_verlorener_rahmen_wiederholt_ab_dem_abziehen(self):
        b = Buehne({**GUT, "an": [ping(HAUPT) + uebergabe(luecke=True), ping(HAUPT) + uebergabe()]})
        self.assertTrue(b.los())
        self.assertEqual(b.schritte[:7], ["ruhe", "ab", "aendern", "an", "ab", "aendern", "an"])

    def test_vertauschte_rahmen_sind_kein_verlust(self):
        b = Buehne({**GUT, "an": [ping(HAUPT) + uebergabe(tausch=True)]})
        self.assertTrue(b.los())
        self.assertEqual(b.schritte.count("an"), 1)

    def test_falsche_ms2_abgezogen(self):
        b = Buehne({**GUT, "ab": [ping(ERW, False), ping(HAUPT, False)]})
        self.assertTrue(b.los())
        self.assertTrue(any("Das war das Hauptgerät" in t for t in b.text))

    def test_bekannter_stand_holt_keine_liste(self):
        """So war es am 28.12.2026: nur `ms2-conf`, keine Lokliste."""
        b = Buehne({**GUT, "an": [ping(HAUPT)]}, ["w"])
        self.assertFalse(b.los())
        self.assertTrue(any("keine Lokliste geholt" in t for t in b.text))

    def test_ueberspringen_und_nur_eine_ms2(self):
        b = Buehne({**GUT, "ruhe": [ping(HAUPT, False), ping(HAUPT)]}, ["", "ü"])
        self.assertTrue(b.los())
        self.assertEqual(b.schritte, ["ruhe", "ruhe", "ab", "aendern", "an", "live", "holen", "allein"])

    def test_echter_mitschnitt(self):
        b = Buehne(GUT)
        for r, z in aus_datei(str(Path(__file__).parent / "daten/2026-12-28-zwei-ms2-start.log")):
            b.a.zeile(als_candump(r, z))
        a = b.a.abschnitt()
        self.assertEqual((a.kaputt, a.listen()), (0, []))
        self.assertTrue(any("[config]" in z for z in a.bericht()))

    def test_sendet_nicht(self):
        quelle = Path(aufnahme.__file__).read_text(encoding="utf-8")
        for verboten in ("cansend", "import socket", ".senden("):
            self.assertNotIn(verboten, quelle)


ERSATZ = {
    "id": "echo 0",
    "sudo": 'shift 2; echo "aufnahme: $(cat $T/can)" >> $T/ablauf; if [ -n "${HAENGT:-}" ]; then exec sleep 30; fi',
    "docker": 'echo "docker $1 ${2:-}" >> $T/ablauf; [ "$1" = ps ] && printf "stellwerk-stelltisch\\nstellwerk-gw-maerklin\\nfremd\\n"; exit 0',
    "ip": 'case "$*" in *details*) [ "$(cat $T/can)" = on ] && [ -z "${STUR:-}" ] && echo "can <LISTEN-ONLY>" || echo can;;'
          ' *listen-only*) for x; do :; done; echo $x > $T/can; echo "can $x" >> $T/ablauf;; esac',
    "candump": "", "python3": "",
}


class PiSkript(unittest.TestCase):
    def setUp(self):
        self.t = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (self.t / "can").write_text("off\n")
        (self.t / "bin").mkdir()
        for name, text in ERSATZ.items():
            p = self.t / "bin" / name
            p.write_text("#!/bin/sh\n" + text + "\n")
            p.chmod(0o755)

    def starten(self, *args, **mehr):
        umgebung = {**os.environ, "PATH": f"{self.t / 'bin'}:/usr/bin:/bin", "T": str(self.t),
                    "MS2_SPERRE": str(self.t / "sperre"), **mehr}
        return subprocess.Popen(["/bin/sh", str(SKRIPT), *args], env=umgebung, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, start_new_session=True,
                                # im Hintergrund gestartete Tests erben sonst ein ausgeschaltetes Strg-C
                                preexec_fn=lambda: signal.signal(signal.SIGINT, signal.SIG_DFL))

    def pruefe_zurueck(self):
        zeilen = (self.t / "ablauf").read_text().split("\n")
        self.assertEqual((self.t / "can").read_text().strip(), "off")
        self.assertEqual([z for z in zeilen if z.startswith("docker start")],
                         ["docker start stellwerk-gw-maerklin", "docker start stellwerk-stelltisch"])
        self.assertFalse((self.t / "sperre").exists())
        return zeilen

    def test_normal(self):
        p = self.starten()
        aus = p.communicate(timeout=20)[0]
        self.assertEqual(p.returncode, 0, aus)
        zeilen = self.pruefe_zurueck()
        self.assertIn("aufnahme: on", zeilen)
        self.assertNotIn("docker stop fremd", zeilen)

    def test_dritte_ms2_darf_senden(self):
        p = self.starten("--dritte")
        self.assertIn("kann senden", p.communicate(timeout=20)[0])
        self.assertIn("aufnahme: off", self.pruefe_zurueck())

    def test_abbruch_stellt_zurueck(self):
        for zeichen in (signal.SIGINT, signal.SIGHUP):
            with self.subTest(zeichen):
                (self.t / "ablauf").unlink(missing_ok=True)
                p = self.starten(HAENGT="1")
                ende = time.monotonic() + 10
                while "aufnahme" not in ((self.t / "ablauf").read_text() if (self.t / "ablauf").exists() else ""):
                    self.assertLess(time.monotonic(), ende)
                    time.sleep(0.05)
                os.killpg(p.pid, zeichen)
                p.communicate(timeout=20)
                self.assertNotEqual(p.returncode, 0)
                self.pruefe_zurueck()

    def test_ohne_listen_only_keine_aufnahme(self):
        p = self.starten(STUR="1")
        aus = p.communicate(timeout=20)[0]
        self.assertEqual(p.returncode, 1)
        self.assertIn("Abbruch", aus)
        self.assertNotIn("aufnahme", "\n".join(self.pruefe_zurueck()))


if __name__ == "__main__":
    unittest.main()
