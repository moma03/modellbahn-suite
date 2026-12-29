import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from gemeinsam import lokformat
from gemeinsam.modul import Modul
from hub import sicherung
from hub.loks import Loks


class Probe:
    """Ein Modul, dessen Daten eine Textdatei sind."""

    def __init__(self, mid, ordner, inhalt="alt", haken=True):
        self.datei = ordner / f"{mid}.txt"
        self.datei.write_text(inhalt)
        self.modul = Modul(mid, mid.title(), None, [],
                           sichern=(lambda z: (z / "text.txt").write_text(self.datei.read_text())) if haken else None,
                           wiederherstellen=self.zurueck if haken else None)

    def zurueck(self, quelle):
        text = (quelle / "text.txt").read_text()
        if text == "unpassend":
            raise ValueError("passt nicht")
        self.datei.write_text(text)


class Sicherung(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.ordner = Path(t.name)
        self.loks = Loks(self.ordner / "hub")
        self.addCleanup(self.loks.schliessen)
        self.zip = self.ordner / "s.zip"

    def namen(self):
        return sorted(e["konfig"]["name"] for e in self.loks.alle())

    def test_hin_und_zurueck(self):
        a, b = Probe("a", self.ordner), Probe("b", self.ordner)
        ohne = Probe("ohne", self.ordner, haken=False)
        lid = self.loks.schreibe(lokformat.neu("Gesichert"), None)["konfig"]["id"]
        bild = self.ordner / "b.jpg"
        bild.write_bytes(b"\xff\xd8\xffbild")
        self.loks.bild_setzen(lid, bild)
        inhalt = sicherung.erstellen(self.zip, self.loks, [a.modul, b.modul, ohne.modul])
        self.assertEqual(inhalt["module"]["ohne"], {"name": "Ohne", "enthalten": False})
        self.loks.schreibe(lokformat.neu("Danach"), None)
        self.loks.bild_setzen(lid, None)
        a.datei.write_text("neu")
        b.datei.write_text("neu")
        # b ist inzwischen nicht mehr installiert
        p = sicherung.pruefen(self.zip, [a.modul, ohne.modul])
        self.assertEqual((p["fahrzeuge"], p["module"], sorted(p["uebersprungen"])), (1, ["a"], ["b", "ohne"]))
        self.assertEqual(self.namen(), ["Danach", "Gesichert"])          # prüfen ändert nichts
        gemeldet = []
        self.loks.beobachten(gemeldet.append)
        r = sicherung.wiederherstellen(self.zip, self.loks, [a.modul, ohne.modul])
        self.assertEqual((self.namen(), a.datei.read_text(), b.datei.read_text()), (["Gesichert"], "alt", "neu"))
        self.assertIsNotNone(self.loks.bild(lid))
        self.assertEqual(len(gemeldet), 2)
        # der alte Stand ist selbst wieder einspielbar
        sicherung.wiederherstellen(Path(r["vorher"]) / "vorher.zip", self.loks, [a.modul])
        self.assertEqual((self.namen(), a.datei.read_text()), (["Danach", "Gesichert"], "neu"))

    def test_scheitert_ein_modul_bleibt_alles(self):
        a, b = Probe("a", self.ordner), Probe("b", self.ordner, "unpassend")
        self.loks.schreibe(lokformat.neu("Alt"), None)
        sicherung.erstellen(self.zip, self.loks, [a.modul, b.modul])
        a.datei.write_text("jetzt")
        b.datei.write_text("jetzt")
        self.loks.schreibe(lokformat.neu("Neu"), None)
        with self.assertLogs("hub.sicherung"), self.assertRaises(ValueError):
            sicherung.wiederherstellen(self.zip, self.loks, [a.modul, b.modul])
        self.assertEqual((a.datei.read_text(), b.datei.read_text(), self.namen()), ("jetzt", "jetzt", ["Alt", "Neu"]))

    def test_halb_ersetztes_modul_wird_auch_zurueckgeholt(self):
        a = Probe("a", self.ordner)
        self.loks.schreibe(lokformat.neu("Alt"), None)
        sicherung.erstellen(self.zip, self.loks, [a.modul])
        a.datei.write_text("jetzt")

        def halb(quelle):
            text = (quelle / "text.txt").read_text()
            a.datei.write_text("halb" if text == "alt" else text)
            if text == "alt":
                raise OSError("Platte voll")
        a.modul.wiederherstellen = halb
        with self.assertLogs("hub.sicherung"), self.assertRaisesRegex(ValueError, "alles bleibt wie es war"):
            sicherung.wiederherstellen(self.zip, self.loks, [a.modul])
        self.assertEqual(a.datei.read_text(), "jetzt")

    def test_scheitert_auch_das_zurueckholen_wird_der_teil_genannt(self):
        a, b = Probe("a", self.ordner), Probe("b", self.ordner)
        sicherung.erstellen(self.zip, self.loks, [a.modul, b.modul])

        def kaputt(quelle):
            b.datei.write_text("halb")
            raise OSError("Platte voll")
        b.modul.wiederherstellen = kaputt
        with self.assertLogs("hub.sicherung"), self.assertRaises(ValueError) as f:
            sicherung.wiederherstellen(self.zip, self.loks, [a.modul, b.modul])
        text = str(f.exception)
        self.assertIn("beschädigt: B.", text)
        vorher = next(self.ordner.glob("vorher-*")) / "vorher.zip"
        self.assertTrue(vorher.is_file())
        self.assertIn(str(vorher), text)
        self.assertNotIn("bleibt wie es war", text)

    def test_fehlende_module_stehen_mit_grund_drin(self):
        a = Probe("a", self.ordner)
        inhalt = sicherung.erstellen(self.zip, self.loks, [a.modul], {"c": {"name": "C", "grund": "ausgeschaltet"}})
        self.assertEqual(inhalt["module"]["c"], {"name": "C", "enthalten": False, "grund": "ausgeschaltet"})
        self.assertEqual(sicherung.pruefen(self.zip, [a.modul])["uebersprungen"]["c"],
                         "steht nicht in der Sicherung (ausgeschaltet)")

    def test_boese_zips(self):
        a = Probe("a", self.ordner)
        self.loks.schreibe(lokformat.neu("A"), None)
        sicherung.erstellen(self.zip, self.loks, [a.modul])
        gut = zipfile.ZipFile(io.BytesIO(self.zip.read_bytes()))

        def bauen(aendern=lambda n, d: d, dazu=()):
            aus = io.BytesIO()
            with zipfile.ZipFile(aus, "w") as z:
                for n in gut.namelist():
                    if (d := aendern(n, gut.read(n))) is not None:
                        z.writestr(n, d)
                for n in dazu:
                    z.writestr(n, b"x")
            return aus.getvalue()

        schlecht = self.ordner / "boese.zip"
        for inhalt in (b"kein zip", bauen(dazu=["../x"]), bauen(dazu=["/etc/x"]), bauen(dazu=["loks/../../x"]),
                       bauen(dazu=["sonstwo/x"]), bauen(lambda n, d: None if n == "loks/loks.db" else d),
                       bauen(lambda n, d: b"kaputt" * 200 if n == "loks/loks.db" else d),
                       bauen(lambda n, d: json.dumps({"format": "x"}).encode() if n == "inhalt.json" else d)):
            schlecht.write_bytes(inhalt)
            with self.assertRaises(ValueError):
                sicherung.pruefen(schlecht, [a.modul])
        self.assertFalse((self.ordner.parent / "x").exists())
