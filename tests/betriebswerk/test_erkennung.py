import shutil
import unittest
from unittest import mock

from .hilfe import MitServer, pdf

PROGRAMM = shutil.which("pdftotext")


class OhneProgramm(MitServer):
    def test_alles_andere_geht(self):
        did = self.hoch("/api/dokumente?name=a.pdf", pdf(["F0 Licht"]))["id"]
        r = self.ruf("GET", "/api/dokumente")
        self.assertEqual((r["texterkennung"], r["dokumente"][0]["text_status"]), (False, "ohne"))
        self.assertEqual(self.ruf("GET", f"/api/dokumente/{did}/funktionen")["status"], "ohne")
        self.ruf("POST", f"/api/dokumente/{did}/erkennen", {}, 409)


@unittest.skipUnless(PROGRAMM, "pdftotext fehlt")
class MitProgramm(MitServer):
    programm = PROGRAMM

    def test_lesen_suchen_vorschlagen(self):
        seiten = (["Anleitung"], ["Schaltbare Funktionen", "", "Stirnbeleuchtung        F0",
                                  "Signalhorn              F1", "Fahrgeraeusch           F2",
                                  "Kupplungsgeraeusch      F3"])
        did = self.hoch("/api/dokumente?name=Anleitung.pdf", pdf(*seiten))["id"]
        self.assertTrue(self.werk.erkennung.einer())
        self.assertFalse(self.werk.erkennung.einer())
        d = self.ruf("GET", "/api/dokumente")["dokumente"][0]
        self.assertEqual((d["text_status"], d["seiten"]), ("fertig", 2))
        treffer = self.ruf("GET", "/api/suche?q=signalHORN")["treffer"]
        self.assertEqual([(t["art"], t["seite"]) for t in treffer], [("seite", 2)])
        v = self.ruf("GET", f"/api/dokumente/{did}/funktionen")["vorschlaege"]
        self.assertEqual([(x["nr"], x["symbol"], x["seite"], x["sicherheit"]) for x in v],
                         [(0, "licht", 2, "sicher"), (1, "horn", 2, "sicher"), (2, "motor", 2, "sicher"),
                          (3, "kupplung", 2, "sicher")])

    def test_neustart_kaputt_und_zeitgrenze(self):
        self.hoch("/api/dokumente?name=kaputt.pdf", b"%PDF-1.4\nkaputt")
        with self.werk.db.transaktion() as v:
            v.execute("UPDATE dokument SET text_status='laeuft'")
        from betriebswerk.erkennung import Erkennung
        self.werk.erkennung = Erkennung(self.werk, PROGRAMM)           # wie nach einem Neustart
        self.assertTrue(self.werk.erkennung.einer())
        self.assertEqual(self.ruf("GET", "/api/dokumente")["dokumente"][0]["text_status"], "fehler")
        self.hoch("/api/dokumente?name=b.pdf", pdf(["b"]))
        with mock.patch("betriebswerk.erkennung.ZEIT", 0):
            self.assertTrue(self.werk.erkennung.einer())
        self.assertIn("zu lange", self.ruf("GET", "/api/dokumente")["dokumente"][0]["text_meldung"])
