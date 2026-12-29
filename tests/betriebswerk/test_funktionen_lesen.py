import shutil
import subprocess
import unittest
from pathlib import Path

from betriebswerk.funktionen_lesen import vorschlaege

BAHN = Path(__file__).resolve().parents[3]
PDFTOTEXT = shutil.which("pdftotext")


def lesen(*seiten):
    return vorschlaege(["\n".join(s) for s in seiten])


def paare(v):
    return [(x["nr"], x["name"]) for x in v]


class Formate(unittest.TestCase):
    def test_nummer_vorn(self):
        v = lesen(["F0 Licht", "F 12: Zylinder ausblasen", "f1 – Stirnbeleuchtung", "F2 = nichts"])
        self.assertEqual(paare(v), [(0, "Licht"), (1, "Stirnbeleuchtung"), (12, "Zylinder ausblasen")])

    def test_tabelle_vorn_und_hinten(self):
        vorn = ["Taste     Funktion", "F0        Spitzensignal", "F1        Horn", "F2        Rangiergang"]
        hinten = ["Spitzensignal          F0", "Horn                   F1", "Rangiergang            F2"]
        for zeilen in (vorn, hinten):
            v = lesen(zeilen)
            self.assertEqual(paare(v), [(0, "Spitzensignal"), (1, "Horn"), (2, "Rangiergang")])
            self.assertEqual({x["sicherheit"] for x in v}, {"sicher"})

    def test_zwei_spalten_und_mehrere_in_einer_zeile(self):
        v = lesen(["F0   Licht          F8    Horn", "F1   Pfeife         F9    Glocke"])
        self.assertEqual(paare(v), [(0, "Licht"), (1, "Pfeife"), (8, "Horn"), (9, "Glocke")])
        v = lesen(["Licht   F0     Horn   F8", "Pfeife  F1     Glocke   F9"])
        self.assertEqual(paare(v), [(0, "Licht"), (1, "Pfeife"), (8, "Horn"), (9, "Glocke")])
        self.assertEqual(paare(lesen(["F0 Licht, F1 Horn, F2 Pfeife"])), [(0, "Licht"), (1, "Horn"), (2, "Pfeife")])
        v = lesen(["F3, F4   Bremsenquietschen"])
        self.assertEqual(paare(v), [(3, "Bremsenquietschen"), (4, "Bremsenquietschen")])
        self.assertEqual({x["sicherheit"] for x in v}, {"unsicher"})

    def test_maerklin_mehrsprachig(self):
        v = lesen(["Schaltbare Funktionen",
                   "Stirnbeleuchtung      Headlights       function/off      ●",
                   "Geräusch: Signalhorn  Sound: horn      Funktion 1/f1     —",
                   "Direktsteuerung       Direct control   f4                ●",
                   "Rauchgenerator        Smoke            Funktion / f5     ●"])
        self.assertEqual(paare(v), [(0, "Stirnbeleuchtung"), (1, "Geräusch: Signalhorn"), (4, "Direktsteuerung"),
                                    (5, "Rauchgenerator")])
        self.assertTrue(all(x["sicherheit"] == "sicher" for x in v))

    def test_deutsch_vor_spaeterer_sprache(self):
        v = lesen(["Schaltbare Funktionen", "Stirnbeleuchtung   f0", "Signalhorn   f1", "Pfiff   f2"],
                  ["Controllable Functions", "Headlights   f0", "Horn   f1", "Whistle   f2"])
        self.assertEqual(paare(v), [(0, "Stirnbeleuchtung"), (1, "Signalhorn"), (2, "Pfiff")])

    def test_keine_falschen_treffer(self):
        self.assertEqual(lesen(
            ["12", "Seite 3", "Drücken Sie F1, um das Menü zu öffnen.", "F1 drücken", "Mit der Taste F2 bestätigen",
             "Funktion F1", "f0 - f3     Funktionen schalten", "1 x SHIFT = f8 - f11", "F1-Taste   Horn",
             "F40   Licht", "CV #33   F0 vorwärts", "F0   # 33   # 69   128", "F0     1 (L) vr     #33     7 6 5 4",
             "F0 + F15, Zugfahrt", "Drehe an F3.", "F5 wird zum Rangieren verwendet"]), [])

    def test_cv_seiten_sind_nie_sicher(self):
        v = lesen(["CV 1  CV 2  CV 3  CV 4", "F1   Horn", "F2   Pfeife", "F3   Glocke"])
        self.assertEqual({x["sicherheit"] for x in v}, {"unsicher"})


@unittest.skipUnless(PDFTOTEXT, "pdftotext fehlt")
class EchtePdfs(unittest.TestCase):
    """Bedienungs- und Decoderhandbücher enthalten keine Funktionsliste einer Lok: nichts darf „sicher“ sein."""

    def pruefen(self, name, hoechstens):
        pfad = BAHN / name
        if not pfad.is_file():
            self.skipTest("PDF nicht vorhanden")
        text = subprocess.run([PDFTOTEXT, "-layout", str(pfad), "-"], capture_output=True, check=True).stdout
        v = vorschlaege(text.decode("utf-8", "replace").split("\f"))
        self.assertEqual([x for x in v if x["sicherheit"] == "sicher"], [])
        self.assertLessEqual(len(v), hoechstens)

    def test_ms2(self):
        self.pruefen("MS2/Maerklin Mobile Station 2 - Bedienungsanleitung.pdf", 2)

    def test_zimo_anleitung(self):
        self.pruefen("IC Zug/ZIMO Betriebsanleitung kleine Decoder (MX600-MX658, inkl. MX633).pdf", 8)

    def test_zimo_cv_liste(self):
        self.pruefen("IC Zug/ZIMO CV-Liste (Expertensuche, Stand 02-2020).pdf", 2)
