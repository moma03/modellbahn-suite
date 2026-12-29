"""Das Modul Gleisplan: gebaute Seite, eigene Ablage, Weiterleitung zum Stellwerk, Sicherung."""
import gzip
import http.client
import io
import json
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path

from gemeinsam import web
from gemeinsam.modul import Kontext
from gleisplan.modul import modul
from gleisplan.quellstand import quellstand

SUITE = Path(__file__).resolve().parents[2]


def omrp(n=1) -> bytes:
    puffer = io.BytesIO()
    with zipfile.ZipFile(puffer, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("layout.json", json.dumps({"n": n}))
    return puffer.getvalue()


class GebautAktuell(unittest.TestCase):
    def test_web_passt_zu_den_quellen(self):
        stand = json.loads((SUITE / "gleisplan" / "web" / "version.json").read_text(encoding="utf-8"))
        self.assertEqual(stand["quelle"], quellstand(), "gleisplan/web ist veraltet: gleisplan/bauen.sh ausführen")

    def test_geaenderte_quelle_faellt_auf(self):
        with tempfile.TemporaryDirectory() as t:
            planer = Path(t)
            (planer / "src").mkdir()
            (planer / "src" / "a.ts").write_text("1")
            vorher = quellstand(planer)
            (planer / "src" / "a.ts").write_text("2")
            self.assertNotEqual(quellstand(planer), vorher)

    def test_seite_bringt_die_suite_mit(self):
        seite = (SUITE / "gleisplan" / "web" / "index.html").read_text(encoding="utf-8")
        self.assertIn('data-modul="gleisplan"', seite)                  # suite.js meldet damit „bereit“
        self.assertIn('src="../gemeinsam/suite.js"', seite)             # Thema, „bereit“, STOPP
        js = "".join(p.read_text(encoding="utf-8") for p in (SUITE / "gleisplan" / "web" / "assets").glob("*.js"))
        self.assertNotIn("/planer/", js)


class MitModul(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.tmp = Path(ordner.name)
        self.laufend, self.ladend = set(), set()
        self.jetzt = 1_000_000.0
        self.modul = modul(Kontext("gleisplan", self.tmp, None, None, nachbar=lambda x: x in self.laufend,
                                   laedt=lambda x: x in self.ladend), uhr=lambda: self.jetzt)
        wurzel = web.App("hub", "Hub")
        wurzel.einhaengen("gleisplan", self.modul.app)
        server = web.erzeugen(wurzel)
        self.port = server.server_port
        threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

    def anfrage(self, methode, pfad, roh=None, **kopf):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            c.request(methode, "/gleisplan" + pfad, roh,
                      {k.replace("_", "-"): str(w) for k, w in kopf.items()})
            r = c.getresponse()
            return r.status, r.read(), r
        finally:
            c.close()

    def put(self, roh, **kopf):
        status, antwort, _ = self.anfrage("PUT", "/api/gleisplan", roh, Content_Type="application/zip", **kopf)
        return status, json.loads(antwort or b"null")

    def info(self):
        return json.loads(self.anfrage("GET", "/api/info")[1])


class Seite(MitModul):
    def test_planer_und_assets(self):
        status, roh, r = self.anfrage("GET", "/")
        self.assertEqual((status, r.getheader("Content-Type")), (200, "text/html; charset=utf-8"))
        skript = next((SUITE / "gleisplan" / "web" / "assets").glob("*.js")).name
        status, roh, r = self.anfrage("GET", "/assets/" + skript, Accept_Encoding="gzip")
        self.assertEqual(r.getheader("Cache-Control"), "public, max-age=31536000, immutable")
        self.assertGreater(len(gzip.decompress(roh)), 1000)
        for pfad in ("/../modul.py", "/%2e%2e/modul.py", "/gibtsnicht.js"):
            self.assertEqual(self.anfrage("GET", pfad)[0], 404, pfad)


class EigeneAblage(MitModul):
    def test_speichern_laden_und_konflikte(self):
        self.assertEqual(self.info(), {"name": "gleisplan", "version": "1", "ablage": "eigen", "stellwerk": False})
        self.assertEqual(self.anfrage("GET", "/api/gleisplan")[0], 404)
        # zwei Geräte legen den ersten Plan an: das zweite bekommt einen Konflikt
        self.assertEqual(self.put(omrp(1), X_Stand=0, X_Name="Erster%20Plan"), (200, {"stand": 1}))
        status, antwort = self.put(omrp(2), X_Stand=0)
        self.assertEqual((status, antwort["stand"]), (409, 1))
        status, roh, r = self.anfrage("GET", "/api/gleisplan")
        self.assertEqual((status, roh, r.getheader("X-Stand"), r.getheader("X-Name")), (200, omrp(1), "1", "Erster%20Plan"))
        self.assertEqual(self.put(omrp(2), X_Stand=1), (200, {"stand": 2}))
        self.assertEqual(self.put(omrp(3), X_Stand=1)[0], 409)
        self.assertEqual(self.put(omrp(3)), (200, {"stand": 3}))        # ohne X-Stand: „meinen behalten“
        self.assertEqual(self.put(b"kein zip")[0], 400)
        self.assertEqual(self.put(omrp(4), X_Stand="x")[0], 400)

    def test_gleichzeitig_gewinnt_genau_einer(self):
        ergebnisse = []
        faeden = [threading.Thread(target=lambda n=n: ergebnisse.append(self.put(omrp(n), X_Stand=0)[0]))
                  for n in range(6)]
        for f in faeden:
            f.start()
        for f in faeden:
            f.join()
        self.assertEqual(sorted(ergebnisse), [200] + [409] * 5)

    def test_wenige_sicherungen(self):
        for n in range(14):
            self.jetzt += 601
            self.put(omrp(n))
        self.put(omrp(99))                                   # gleich danach: keine weitere Sicherung
        self.assertEqual(len(list((self.tmp / "sicherungen").glob("*.omrp"))), 10)

    def test_sichern_und_wiederherstellen(self):
        with tempfile.TemporaryDirectory() as leer, tempfile.TemporaryDirectory() as voll:
            self.modul.sichern(Path(leer))
            self.put(omrp(1), X_Name="A")
            self.modul.sichern(Path(voll))
            self.put(omrp(2))
            self.modul.wiederherstellen(Path(voll))
            status, roh, r = self.anfrage("GET", "/api/gleisplan")
            self.assertEqual((roh, r.getheader("X-Name"), r.getheader("X-Stand")), (omrp(1), "A", "3"))
            self.assertEqual(self.put(omrp(5), X_Stand=2)[0], 409)          # offene Planer merken den Wechsel
            self.modul.wiederherstellen(Path(leer))
            self.assertEqual(self.anfrage("GET", "/api/gleisplan")[0], 404)
            self.assertEqual(self.put(omrp(5), X_Stand=3)[0], 409)
            (Path(voll) / "gleisplan.omrp").write_bytes(b"kaputt")
            with self.assertRaises(ValueError):
                self.modul.wiederherstellen(Path(voll))
        with tempfile.TemporaryDirectory() as fremd, self.assertRaises(ValueError):
            self.modul.wiederherstellen(Path(fremd))


class MitStellwerk(MitModul):
    def test_leitet_mit_307_weiter(self):
        self.laufend.add("stellwerk")
        self.assertEqual((self.info()["ablage"], self.info()["stellwerk"]), ("stellwerk", True))
        for methode, roh in (("GET", None), ("PUT", omrp())):
            status, _, r = self.anfrage(methode, "/api/gleisplan", roh, Content_Type="application/zip")
            self.assertEqual((status, r.getheader("Location")), (307, "/stellwerk/api/gleisplan"))
        big = omrp() + b"\0" * (6 << 20)                  # ein großer Körper wird vor dem 307 ganz gelesen
        self.assertEqual(self.anfrage("PUT", "/api/gleisplan", big, Content_Type="application/zip")[0], 307)
        self.assertFalse((self.tmp / "gleisplan.omrp").exists())

    def test_eigener_plan_bleibt_lesbar_zum_uebernehmen(self):
        self.assertEqual(self.anfrage("GET", "/api/gleisplan/eigen")[0], 404)
        self.put(omrp(1), X_Name="Alt")
        self.laufend.add("stellwerk")
        status, roh, r = self.anfrage("GET", "/api/gleisplan/eigen")
        self.assertEqual((status, roh, r.getheader("X-Name")), (200, omrp(1), "Alt"))

    def test_waehrend_das_stellwerk_laedt_wird_nichts_geschrieben(self):
        self.ladend.add("stellwerk")
        self.assertEqual(self.info()["ablage"], "startet")
        self.assertEqual(self.anfrage("GET", "/api/gleisplan")[0], 503)
        self.assertEqual(self.put(omrp(), X_Stand=0)[0], 503)
        self.assertFalse((self.tmp / "gleisplan.omrp").exists())

    def test_stand_aus_der_anderen_ablage_ueberschreibt_nichts(self):
        self.put(omrp(1), X_Stand=0, X_Ablage="eigen")
        self.laufend.add("stellwerk")
        self.assertEqual(self.put(omrp(2), X_Stand=1, X_Ablage="eigen")[0], 409)
        self.laufend.clear()
        self.assertEqual(self.put(omrp(2), X_Stand=7, X_Ablage="stellwerk")[0], 409)
        self.assertEqual(self.put(omrp(2), X_Stand=1, X_Ablage="eigen")[0], 200)


if __name__ == "__main__":
    unittest.main()
