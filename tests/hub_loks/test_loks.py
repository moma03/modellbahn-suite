import tempfile
import threading
import unittest
from pathlib import Path

from gemeinsam import lokformat
from hub.loks import Loks, Veraltet

JPEG = b"\xff\xd8\xff\xe0" + b"bild" * 20 + b"\xff\xd9"


class Lokliste(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.ordner = Path(t.name)
        self.loks = Loks(self.ordner / "hub")
        self.addCleanup(self.loks.schliessen)

    def test_vergleichen_und_setzen(self):
        k = lokformat.neu("A", "dcc", 3)
        e = self.loks.schreibe(k, None)
        self.assertEqual((e["stand"], e["geloescht"], e["laufzeit_s"]), (lokformat.stand(k), False, 0))
        with self.assertRaises(Veraltet) as f:
            self.loks.schreibe(k, None)
        self.assertEqual(f.exception.eintrag["stand"], e["stand"])
        e2 = self.loks.schreibe({**k, "name": "B"}, e["stand"])
        with self.assertRaises(Veraltet):
            self.loks.schreibe({**k, "name": "C"}, e["stand"])
        self.assertEqual(self.loks.lies(k["id"])["konfig"]["name"], "B")
        with self.assertRaises(Veraltet) as f:
            self.loks.schreibe(lokformat.neu("x"), e2["stand"])
        self.assertIsNone(f.exception.eintrag)
        with self.assertRaises(ValueError):
            self.loks.schreibe({**k, "adresse": 0}, e2["stand"])

    def test_viele_faeden_verlieren_nichts(self):
        lid = self.loks.schreibe(lokformat.neu("0", "dcc", 3), None)["konfig"]["id"]

        def zaehlen():
            for _ in range(20):
                while True:
                    e = self.loks.lies(lid)
                    try:
                        self.loks.schreibe({**e["konfig"], "name": str(int(e["konfig"]["name"]) + 1)}, e["stand"])
                        break
                    except Veraltet:
                        pass

        faeden = [threading.Thread(target=zaehlen) for _ in range(4)]
        for f in faeden:
            f.start()
        for f in faeden:
            f.join()
        self.assertEqual(self.loks.lies(lid)["konfig"]["name"], "80")

    def test_papierkorb(self):
        e = self.loks.schreibe(lokformat.neu("A"), None)
        lid = e["konfig"]["id"]
        with self.assertRaises(ValueError):
            self.loks.endgueltig(lid)
        self.loks.loesche(lid)
        self.loks.loesche(lid)
        self.assertEqual((self.loks.alle(), len(self.loks.alle(papierkorb=True))), ([], 1))
        for basis in (None, e["stand"]):
            with self.assertRaises(Veraltet):
                self.loks.schreibe(e["konfig"], basis)
        self.loks.hole_zurueck(lid)
        self.assertEqual(len(self.loks.alle()), 1)
        self.loks.loesche(lid)
        self.loks.endgueltig(lid)
        self.assertIsNone(self.loks.lies(lid))
        with self.assertRaises(KeyError):
            self.loks.loesche(lid)

    def test_bild_und_laufzeit(self):
        lid = self.loks.schreibe(lokformat.neu("A"), None)["konfig"]["id"]
        quelle = self.ordner / "q.jpg"
        quelle.write_bytes(JPEG)
        self.loks.bild_setzen(lid, quelle, "image/jpeg")
        self.assertEqual(self.loks.bild(lid).read_bytes(), JPEG)
        self.assertTrue(quelle.exists())
        with self.assertRaises(ValueError):
            self.loks.bild_setzen(lid, quelle, "image/png")
        self.loks.bild_setzen(lid, None)
        self.assertIsNone(self.loks.bild(lid))
        self.assertEqual(list(self.loks.bilder.iterdir()), [])
        self.loks.laufzeit_dazu(lid, 30.4)
        self.loks.laufzeit_dazu(lid, 30.4)
        self.loks.laufzeit_start(lid, 3600)
        e = self.loks.lies(lid)
        self.assertEqual((e["laufzeit_s"], e["laufzeit_start_s"]), (3661, 3600))
        for falsch in (-1, float("nan"), "1", True):
            with self.assertRaises(ValueError):
                self.loks.laufzeit_dazu(lid, falsch)

    def test_beobachten_ausserhalb_der_sperre(self):
        gesehen = []

        def merken(m):
            # ein anderer Faden muss hier schreiben können, sonst hinge eine Sperre
            if not gesehen:                              # nur einmal: das Schreiben meldet sich selbst wieder
                gesehen.append(None)
                f = threading.Thread(target=self.loks.laufzeit_dazu, args=(m["id"], 1))
                f.start()
                f.join(5)
                self.assertFalse(f.is_alive())
            gesehen.append((m["typ"], m["eintrag"] and m["eintrag"]["konfig"]["name"]))

        def kaputt(m):
            raise RuntimeError("Absicht")

        self.loks.beobachten(kaputt)
        ab = self.loks.beobachten(merken)
        with self.assertLogs("hub.loks"):
            lid = self.loks.schreibe(lokformat.neu("A"), None)["konfig"]["id"]
        with self.assertLogs("hub.loks"):
            self.loks.loesche(lid)
            self.loks.endgueltig(lid)
        self.assertEqual(gesehen[-1], ("lok-eintrag", None))
        ab()
        anzahl = len(gesehen)
        with self.assertLogs("hub.loks"):
            self.loks.schreibe(lokformat.neu("B"), None)
        self.assertEqual(len(gesehen), anzahl)

    def test_bleibt_ueber_neustart(self):
        lid = self.loks.schreibe(lokformat.neu("A"), None)["konfig"]["id"]
        self.loks.schliessen()
        self.loks = Loks(self.ordner / "hub")
        self.assertEqual(self.loks.lies(lid)["konfig"]["name"], "A")
