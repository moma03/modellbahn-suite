"""Mehrere Apps in einem Server und der gemischte Strom."""
import gzip
import http.client
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path

from gemeinsam import web


def ereignis(strom):
    while True:
        zeile = strom.readline()
        if not zeile:
            return None
        if zeile.startswith(b"data: "):
            return json.loads(zeile[6:])


class Einhaengen(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        (Path(ordner.name) / "index.html").write_text("<p>Unterseite</p>" * 100)
        self.wurzel = web.App("hub", "Hub")
        self.a = web.App("a", "A", statisch=ordner.name)
        self.a.route("GET", "/api/pfad")(lambda r: {"pfad": r.pfad})
        self.a.route("POST", "/api/x/<id>")(lambda r: {"id": r.teile["id"]})
        self.wurzel.route("POST", "/netz/*", jeder_typ=True)(lambda r: {"ziel": r.ziel, "koerper": r.lesen().decode()})
        self.va = web.Verteiler(lambda: ("stand", {"n": 1}))
        self.vb = web.Verteiler(lambda: [("stand", {"n": 2}), ("mehr", None)])
        self.wurzel.route("GET", "/api/strom")(lambda r: web.Mischstrom([("a", self.va), ("b", self.vb)]))
        self.wurzel.einhaengen("a", self.a)
        self.server = web.erzeugen(self.wurzel)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def ruf(self, methode, pfad, koerper=None, kopf=None):
        v = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        self.addCleanup(v.close)
        v.request(methode, pfad, koerper, kopf or {})
        a = v.getresponse()
        return a, a.read()

    def test_vorsatz(self):
        self.assertEqual(json.loads(self.ruf("GET", "/a/api/pfad")[1]), {"pfad": "/api/pfad"})
        self.assertIn(b"Unterseite", self.ruf("GET", "/a/")[1])
        self.assertEqual(json.loads(self.ruf("GET", "/a/api/info")[1])["modul"], "a")
        self.assertEqual(json.loads(self.ruf("GET", "/api/info")[1])["modul"], "hub")
        self.assertEqual(self.ruf("GET", "/gemeinsam/suite.js")[0].status, 200)
        self.assertEqual(self.ruf("GET", "/a/gemeinsam/suite.js")[0].status, 200)
        antwort, _ = self.ruf("GET", "/a?x=1")
        self.assertEqual((antwort.status, antwort.getheader("Location")), (302, "/a/?x=1"))
        self.assertEqual(self.ruf("GET", "/api/pfad")[0].status, 404)

    def test_schutz_gilt_auch_darunter(self):
        json_kopf = {"Content-Type": "application/json"}
        self.assertEqual(self.ruf("POST", "/a/api/x/7", b"{}", json_kopf)[0].status, 200)
        self.assertEqual(self.ruf("POST", "/a/api/x/7", b"{}")[0].status, 415)
        self.assertEqual(self.ruf("POST", "/a/api/x/7", b"{}", {**json_kopf, "Origin": "http://boese.example"})[0].status, 403)

    def test_weiterleitung_ohne_json_aber_mit_origin_pruefung(self):
        antwort, roh = self.ruf("POST", "/netz/a/b?c=1", b"x=1")
        self.assertEqual(json.loads(roh), {"ziel": "/netz/a/b?c=1", "koerper": "x=1"})
        self.assertEqual(self.ruf("POST", "/netz/a", b"x", {"Origin": "http://boese.example"})[0].status, 403)

    def test_aushaengen(self):
        self.wurzel.aushaengen("a")
        self.assertEqual(self.ruf("GET", "/a/api/pfad")[0].status, 404)
        self.wurzel.einhaengen("a", self.a)
        self.assertEqual(self.ruf("GET", "/a/api/pfad")[0].status, 200)

    def strom(self):
        v = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        self.addCleanup(v.close)
        v.request("GET", "/api/strom")
        return v.getresponse()

    def test_gemischter_strom(self):
        strom = self.strom()
        self.assertEqual(ereignis(strom), {"modul": "a", "typ": "stand", "daten": {"n": 1}})
        self.assertEqual(ereignis(strom), {"modul": "b", "typ": "stand", "daten": {"n": 2}})
        self.assertEqual(ereignis(strom)["typ"], "mehr")
        self.vb.senden("neu", 5)
        self.va.senden("neu", 6)
        self.assertEqual(ereignis(strom), {"modul": "b", "typ": "neu", "daten": 5})
        self.assertEqual(ereignis(strom), {"modul": "a", "typ": "neu", "daten": 6})
        self.va.schliessen()                      # ein Verteiler zu → Strom zu, auch beim anderen abgemeldet
        self.assertIsNone(ereignis(strom))
        ende = time.monotonic() + 3
        while self.vb.anzahl() and time.monotonic() < ende:
            time.sleep(0.01)
        self.assertEqual((self.va.anzahl(), self.vb.anzahl()), (0, 0))

    def test_langsamer_kunde_fliegt_bei_allen_raus(self):
        self.va.platz = self.vb.platz = 2
        kunde, _ = self.va._anmelden()
        for i in range(5):
            self.va.senden("x", i)
        self.assertTrue(kunde.empfaenger.ab)
        self.assertEqual(self.va.anzahl(), 0)


class Haken(unittest.TestCase):
    def test_info_form_medientyp_gepackt(self):
        app = web.App("m", "M", info=lambda a: {"eigen": a.pfad})
        self.assertEqual([f(type("A", (), {"pfad": "/api/info"})) for m, r, f, _ in app._routen
                          if r.fullmatch("/api/info")], [{"eigen": "/api/info"}])
        flach = web.Verteiler(lambda: ("stand", {"n": 1}), form=lambda typ, daten: {"typ": typ, **daten})
        _, erste = flach._anmelden(marke=b'"modul":"m",')
        self.assertEqual(erste, [b'data: {"modul":"m","typ":"stand","n":1}\n\n'])
        leer = web.Verteiler(lambda: ("x", None), form=lambda typ, daten: {})
        self.assertEqual(leer._anmelden(marke=b'"modul":"m",')[1], [b'data: {"modul":"m"}\n\n'])
        self.assertEqual(web.medientyp("a/b.HTML"), "text/html; charset=utf-8")
        self.assertEqual(web.medientyp("b.png"), "image/png")
        with tempfile.TemporaryDirectory() as ordner:
            datei = Path(ordner, "d.txt")
            datei.write_text("x" * 2000)
            self.assertEqual(gzip.decompress(app.gepackt(datei, "1")), b"x" * 2000)


if __name__ == "__main__":
    unittest.main()
