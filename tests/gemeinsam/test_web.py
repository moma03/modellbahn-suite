import argparse
import gzip
import http.client
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

from gemeinsam import web

WURZEL = Path(__file__).resolve().parents[2]
JSON = {"Content-Type": "application/json"}


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        tmp = Path(cls.tmp.name).resolve()
        s = tmp / "statisch"
        (s / "unter").mkdir(parents=True)
        (s / "index.html").write_text("<!doctype html>Start")
        (s / "gross.js").write_text("var a = 1;\n" * 500)
        (s / "unter" / "index.html").write_text("unten")
        (s / ".geheim").write_text("x")
        (tmp / "geheim.txt").write_text("nicht für alle")
        os.symlink(tmp / "geheim.txt", s / "link.txt")
        os.symlink(tmp, s / "hinaus")
        (tmp / "doc.pdf").write_bytes(bytes(range(256)) * 1000)
        (tmp / "boese.html").write_text("<script>1</script>")
        cls.ordner = tmp
        app = cls.app = web.App("probe", "Probe", statisch=s)
        app.ruhe = 2
        cls.stand = {"n": 0}
        cls.verteiler = web.Verteiler(lambda: ("stand", dict(cls.stand)), ping=0.1, platz=20)

        app.route("GET", "/api/loks/<id>")(lambda a: {"id": a.teile["id"], "query": a.query})
        app.route("PUT", "/api/loks/<id>")(lambda a: {"bekommen": a.json(100)})
        app.route("POST", "/api/nichts")(lambda a: None)
        app.route("POST", "/api/hoch")(lambda a: {"bytes": a.speichern(tmp / "hoch.bin", 1000)})
        app.route("GET", "/api/pdf")(lambda a: web.Datei(tmp / "doc.pdf", name="Anleitung ä.pdf"))
        app.route("GET", "/api/boese")(lambda a: web.Datei(tmp / "boese.html"))
        app.route("GET", "/api/weg")(lambda a: web.Datei(tmp / "gibtsnicht"))
        app.route("GET", "/api/eigen")(lambda a: web.Antwort(201, {"a": 1}, {"X-Eigen": "ja"}))
        app.route("GET", "/api/ereignisse")(lambda a: cls.verteiler)

        @app.route("GET", "/api/kaputt")
        def kaputt(a):
            raise KeyError("geheimes Detail")

        @app.route("GET", "/api/verboten")
        def verboten(a):
            raise web.Fehler(409, "Geht gerade nicht.")

        cls.server = web.erzeugen(app)
        cls.port = cls.server.server_port
        threading.Thread(target=cls.server.serve_forever, args=(0.05,), daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.verteiler.schliessen()
        cls.server.shutdown()
        cls.server.server_close()
        cls.tmp.cleanup()

    def verbindung(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        self.addCleanup(c.close)
        return c

    def ruf(self, methode, pfad, body=None, kopf=None, c=None):
        c = c or self.verbindung()
        c.request(methode, pfad, body=body, headers=kopf or {})
        a = c.getresponse()
        return a, a.read()

    def roh(self, text: bytes) -> bytes:
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as s:
            s.sendall(text)
            raus = b""
            while stueck := s.recv(65536):
                raus += stueck
            return raus


class Routen(Server):
    def test_info_und_muster(self):
        a, b = self.ruf("GET", "/api/info")
        self.assertEqual(json.loads(b), {"modul": "probe", "name": "Probe", "version": "1"})
        a, b = self.ruf("GET", "/api/loks/a%20b?x=1&y=")
        self.assertEqual(json.loads(b), {"id": "a b", "query": {"x": "1", "y": ""}})
        for pfad in ("/api/loks/", "/api/loks/a/b", "/api/loks/..%2Fx", "/api/loks/%2e%2e", "/api/gibtsnicht"):
            self.assertEqual(self.ruf("GET", pfad)[0].status, 404, pfad)

    def test_antwortarten_und_fehler(self):
        a, b = self.ruf("GET", "/api/eigen")
        self.assertEqual((a.status, a.getheader("X-Eigen")), (201, "ja"))
        a, b = self.ruf("POST", "/api/nichts", kopf=JSON)
        self.assertEqual((a.status, b), (204, b""))
        a, b = self.ruf("GET", "/api/verboten")
        self.assertEqual((a.status, json.loads(b)), (409, {"fehler": "Geht gerade nicht."}))
        a, b = self.ruf("DELETE", "/api/loks/1", kopf=JSON)
        self.assertEqual(a.status, 405)

    def test_500_ohne_einzelheiten(self):
        with self.assertLogs("suite.web", "ERROR"):
            a, b = self.ruf("GET", "/api/kaputt")
        self.assertEqual(a.status, 500)
        self.assertNotIn(b"geheim", b)
        self.assertIn("fehler", json.loads(b))

    def test_unbekannte_methode_als_json(self):
        a, b = self.ruf("OPTIONS", "/api/info")
        self.assertEqual(a.status, 501)
        self.assertIn("fehler", json.loads(b))
        self.assertEqual(a.getheader("X-Content-Type-Options"), "nosniff")

    def test_head(self):
        c = self.verbindung()
        a, b = self.ruf("HEAD", "/api/info", c=c)
        self.assertEqual((a.status, b), (200, b""))
        self.assertGreater(int(a.getheader("Content-Length")), 0)
        self.assertEqual(self.ruf("GET", "/api/info", c=c)[0].status, 200)


class KeepAlive(Server):
    def test_bleibt_nach_fehlern_ohne_ungelesenes(self):
        c = self.verbindung()
        for methode, pfad, body, status in (("GET", "/x", None, 404), ("GET", "/api/verboten", None, 409),
                                            ("PUT", "/api/loks/1", b"{kaputt", 400), ("GET", "/api/info", None, 200),
                                            ("PUT", "/api/loks/1", b'{"a":1}', 200)):
            a, _ = self.ruf(methode, pfad, body, JSON if body else None, c)
            self.assertEqual(a.status, status, pfad)
            self.assertIsNone(a.getheader("Connection"), pfad)

    def test_schliesst_bei_ungelesenem_koerper(self):
        schmuggel = b"GET /api/info HTTP/1.1\r\nHost: localhost\r\n\r\n"
        for kopf, pfad in ((b"Content-Type: text/plain", b"/api/loks/1"), (b"Content-Type: application/json", b"/x"),
                           (b"Content-Type: application/json", b"/api/nichts")):
            antwort = self.roh(b"POST " + pfad + b" HTTP/1.1\r\nHost: localhost\r\n" + kopf +
                               b"\r\nContent-Length: %d\r\n\r\n" % len(schmuggel) + schmuggel)
            self.assertEqual(antwort.count(b"HTTP/1.1 "), 1, pfad)
            self.assertIn(b"Connection: close", antwort)

    def test_zu_gross_antwortet_trotzdem(self):
        a, b = self.ruf("PUT", "/api/loks/1", b"1" * 200_000, JSON)
        self.assertEqual((a.status, a.getheader("Connection")), (413, "close"))

    def test_unklare_laenge(self):
        for kopf in (b"Content-Length: -1", b"Content-Length: 1\r\nContent-Length: 2", b"Transfer-Encoding: chunked"):
            antwort = self.roh(b"PUT /api/loks/1 HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n"
                               + kopf + b"\r\n\r\n")
            self.assertTrue(antwort.startswith(b"HTTP/1.1 400"), kopf)

    def test_abgebrochener_koerper(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as s:
            s.sendall(b"PUT /api/loks/1 HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n"
                      b"Content-Length: 50\r\n\r\n{")
            s.shutdown(socket.SHUT_WR)
            self.assertTrue(s.recv(100).startswith(b"HTTP/1.1 400"))

    def test_leerlauf_wird_geschlossen(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=6) as s:
            self.assertEqual(s.recv(1), b"")


class Schutz(Server):
    def test_namen_aus_dem_heimnetz(self):
        for host in ("raspberrypi.fritz.box:8080", "pi.lan", "pi.home.arpa", "pi.local", "pi"):
            self.assertEqual(self.ruf("GET", "/api/info", kopf={"Host": host})[0].status, 200, host)
        for host in ("fritz.box.boese.example", "boesefritz.box", "pi.lan.example"):
            self.assertEqual(self.ruf("GET", "/api/info", kopf={"Host": host})[0].status, 403, host)

    def put(self, **kopf):
        kopf = {k.replace("_", "-"): v for k, v in kopf.items()}
        return self.ruf("PUT", "/api/loks/1", b"{}", {**JSON, **kopf})[0]

    def test_host(self):
        for host in ("192.168.1.5:8091", "localhost", "pi.local:8091", "raspi", "[::1]:8091", "[fe80::1]"):
            self.assertEqual(self.put(Host=host).status, 200, host)
            self.assertEqual(self.ruf("GET", "/api/info", kopf={"Host": host})[0].status, 200, host)
        for host in ("boese.example.com", "192.168.1.5.nip.io", "a b", "x;y", "localhost/../", "h:x", "[zz]", ""):
            for pfad in ("/api/info", "/index.html"):
                self.assertEqual(self.ruf("GET", pfad, kopf={"Host": host})[0].status, 403, host)
            self.assertEqual(self.put(Host=host).status, 403, host)
        self.assertIn(b" 403 ", self.roh(b"GET /api/info HTTP/1.1\r\nConnection: close\r\n\r\n"))
        self.assertIn(b" 403 ", self.roh(b"GET /api/info HTTP/1.1\r\nHost: a\r\nHost: b\r\nConnection: close\r\n\r\n"))

    def test_origin(self):
        self.assertEqual(self.put(Host="pi.local:8091", Origin="http://pi.local:8090").status, 200)
        self.assertEqual(self.put(Host="[::1]:8091", Origin="http://[::1]:8090").status, 200)
        for origin in ("http://boese.example", "null", "http://pi.local.boese.de", "quatsch", "http://[x"):
            self.assertEqual(self.put(Host="pi.local:8091", Origin=origin).status, 403, origin)
        # GET bleibt lesbar; der Browser gibt die Antwort fremden Seiten ohnehin nicht
        self.assertEqual(self.ruf("GET", "/api/info", kopf={"Origin": "http://boese.example"})[0].status, 200)

    def test_inhaltsart(self):
        for methode in ("POST", "PUT", "DELETE"):
            for kopf in ({}, {"Content-Type": "text/plain"}, {"Content-Type": "application/x-www-form-urlencoded"},
                         {"X-Suite": "0"}):
                self.assertEqual(self.ruf(methode, "/api/nichts", kopf=kopf)[0].status, 415, (methode, kopf))
        typ = {"Content-Type": "Application/JSON; charset=utf-8"}
        self.assertEqual(self.ruf("PUT", "/api/loks/1", b"[1]", typ)[0].status, 200)
        self.assertEqual(self.ruf("PUT", "/api/loks/1", b"1", {"X-Suite": "1"})[0].status, 415)
        self.assertEqual(self.ruf("PUT", "/api/loks/1", b"NaN", JSON)[0].status, 400)
        self.assertEqual(self.ruf("PUT", "/api/loks/1", b"[" * 99, JSON)[0].status, 400)

    def test_upload(self):
        ziel = self.ordner / "hoch.bin"
        self.assertEqual(self.ruf("POST", "/api/hoch", b"abc", JSON)[0].status, 403)
        self.assertEqual(self.ruf("POST", "/api/hoch", b"x" * 2000, {"X-Suite": "1"})[0].status, 413)
        self.assertFalse(ziel.exists())
        a, b = self.ruf("POST", "/api/hoch", b"abc", {"X-Suite": "1", "Content-Type": "application/pdf"})
        self.assertEqual((json.loads(b), ziel.read_bytes()), ({"bytes": 3}, b"abc"))
        self.roh(b"POST /api/hoch HTTP/1.1\r\nHost: a\r\nX-Suite: 1\r\nConnection: close\r\n\r\n")
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as s:
            s.sendall(b"POST /api/hoch HTTP/1.1\r\nHost: a\r\nX-Suite: 1\r\nContent-Length: 9\r\n\r\nzz")
            s.shutdown(socket.SHUT_WR)
            self.assertTrue(s.recv(100).startswith(b"HTTP/1.1 400"))
        self.assertEqual(list(self.ordner.glob(".neu-*")), [])

    def test_kopfzeilen(self):
        for host in ("pi.local:8091", "10.0.0.2", "[::1]:1", "a;script-src", "boese.example"):
            for pfad in ("/api/info", "/", "/api/pdf", "/fehlt"):
                a, _ = self.ruf("GET", pfad, kopf={"Host": host})
                self.assertEqual(a.getheader("Content-Security-Policy"), "frame-ancestors 'self'", (host, pfad))
                self.assertEqual(a.getheader("X-Content-Type-Options"), "nosniff")
                self.assertIsNone(a.getheader("X-Frame-Options"))


class Statisch(Server):
    def test_dateien(self):
        self.assertIn(b"Start", self.ruf("GET", "/")[1])
        self.assertEqual(self.ruf("GET", "/unter/")[1], b"unten")
        a, b = self.ruf("GET", "/gemeinsam/suite.css")
        self.assertEqual((a.status, a.getheader("Content-Type")), (200, "text/css; charset=utf-8"))
        self.assertIn("javascript", self.ruf("GET", "/gemeinsam/suite.js")[0].getheader("Content-Type"))
        self.assertTrue(web.__file__.endswith("web.py"))     # der Ordner web/ verdeckt das Modul nicht

    def test_kein_ausbruch(self):
        for pfad in ("/../geheim.txt", "/%2e%2e/geheim.txt", "/..%2fgeheim.txt", "/unter/../../geheim.txt",
                     "/link.txt", "/hinaus/geheim.txt", "/.geheim", "//etc/passwd", "/%2fetc/passwd",
                     "/gemeinsam/../web.py", "/gemeinsam/%2e%2e/web.py", "/unter%5c..%5cgeheim.txt", "/a%00b", "/unter"):
            self.assertEqual(self.ruf("GET", pfad)[0].status, 404, pfad)

    def test_etag_und_gzip(self):
        a, b = self.ruf("GET", "/gross.js")
        self.assertIsNone(a.getheader("Content-Encoding"))
        marke = a.getheader("ETag")
        a2, leer = self.ruf("GET", "/gross.js", kopf={"If-None-Match": marke})
        self.assertEqual((a2.status, leer), (304, b""))
        for _ in range(2):
            a3, gepackt = self.ruf("GET", "/gross.js", kopf={"Accept-Encoding": "gzip"})
            self.assertEqual((a3.getheader("Content-Encoding"), gzip.decompress(gepackt)), ("gzip", b))
        self.assertNotEqual(a3.getheader("ETag"), marke)


class Bereiche(Server):
    def test_range(self):
        ganz = (self.ordner / "doc.pdf").read_bytes()
        n = len(ganz)
        c = self.verbindung()
        a, b = self.ruf("GET", "/api/pdf", c=c)
        self.assertEqual((a.status, b, a.getheader("Accept-Ranges")), (200, ganz, "bytes"))
        self.assertEqual(a.getheader("Content-Disposition"), "inline; filename*=UTF-8''Anleitung%20%C3%A4.pdf")
        marke = a.getheader("ETag")
        for bereich, von, bis in (("0-1", 0, 1), ("100-", 100, n - 1), ("-10", n - 10, n - 1), (f"5-{n + 9}", 5, n - 1),
                                  (f"-{n + 5}", 0, n - 1), ("70000-200000", 70000, 200000)):
            a, b = self.ruf("GET", "/api/pdf", kopf={"Range": "bytes=" + bereich}, c=c)
            self.assertEqual((a.status, a.getheader("Content-Range")), (206, f"bytes {von}-{bis}/{n}"), bereich)
            self.assertEqual(b, ganz[von:bis + 1])
        for bereich in (f"bytes={n}-", "bytes=-0"):
            a, _ = self.ruf("GET", "/api/pdf", kopf={"Range": bereich}, c=c)
            self.assertEqual((a.status, a.getheader("Content-Range")), (416, f"bytes */{n}"), bereich)
        for kopf in ({"Range": "bytes=0-1,5-6"}, {"Range": "bytes=5-2"}, {"Range": "seiten=1-2"},
                     {"Range": "bytes=0-1", "If-Range": '"alt"'}):
            a, b = self.ruf("GET", "/api/pdf", kopf=kopf, c=c)
            self.assertEqual((a.status, len(b)), (200, n), kopf)
        self.assertEqual(self.ruf("GET", "/api/pdf", kopf={"Range": "bytes=0-1", "If-Range": marke}, c=c)[0].status, 206)
        self.assertEqual(self.ruf("GET", "/api/pdf", kopf={"If-None-Match": marke}, c=c)[0].status, 304)
        a, b = self.ruf("HEAD", "/api/pdf", c=c)
        self.assertEqual((int(a.getheader("Content-Length")), b), (n, b""))

    def test_aktive_inhalte_nur_als_download(self):
        self.assertTrue(self.ruf("GET", "/api/boese")[0].getheader("Content-Disposition").startswith("attachment"))
        self.assertEqual(self.ruf("GET", "/api/weg")[0].status, 404)


class Stroeme(Server):
    def strom(self):
        s = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        self.addCleanup(s.close)
        s.sendall(b"GET /api/ereignisse HTTP/1.1\r\nHost: localhost\r\n\r\n")
        f = s.makefile("rb")
        self.addCleanup(f.close)
        while f.readline() != b"\r\n":
            pass
        return s, f

    def ereignis(self, f):
        while True:
            z = f.readline()
            self.assertTrue(z, "Strom zu Ende")
            if z.startswith(b"data: "):
                return json.loads(z[6:])

    def warte(self, anzahl):
        ende = time.monotonic() + 5
        while self.verteiler.anzahl() != anzahl and time.monotonic() < ende:
            time.sleep(0.02)
        self.assertEqual(self.verteiler.anzahl(), anzahl)

    def test_anfang_senden_ping_trennen(self):
        self.warte(0)
        self.stand["n"] = 7
        s1, f1 = self.strom()
        s2, f2 = self.strom()
        for f in (f1, f2):
            self.assertEqual(self.ereignis(f), {"typ": "stand", "daten": {"n": 7}})
        self.warte(2)
        self.verteiler.senden("tempo", {"lok": "ä", "v": 3})
        for f in (f1, f2):
            self.assertEqual(self.ereignis(f), {"typ": "tempo", "daten": {"lok": "ä", "v": 3}})
        while f1.readline() != b": ping\n":
            pass
        f1.close()
        s1.close()
        self.warte(1)
        self.verteiler.schliessen()
        self.warte(0)
        self.assertNotIn(b"data", f2.read())

    def test_voller_kunde_fliegt_raus(self):
        v = web.Verteiler(platz=2)
        kunde, _ = v._anmelden()
        for i in range(3):
            v.senden("x", i)
        self.assertEqual((v.anzahl(), kunde.ab), (0, True))

    def test_nichts_geht_verloren(self):
        zahl = [0]
        v = web.Verteiler(lambda: ("stand", zahl[0]), platz=10_000)

        def zaehle():
            for _ in range(2000):
                with v.sperre:
                    zahl[0] += 1
                    v.senden("n", zahl[0])

        t = threading.Thread(target=zaehle)
        t.start()
        kunde, erste = v._anmelden()
        t.join()
        werte = [json.loads(z[6:])["daten"] for z in erste]
        while not kunde.schlange.empty():
            werte.append(json.loads(kunde.schlange.get()[6:])["daten"])
        self.assertEqual(werte, list(range(werte[0], 2001)))


class Mischen(unittest.TestCase):
    def test_haengender_anfangsstand_haelt_die_anderen_nicht_auf(self):
        los = threading.Event()
        self.addCleanup(los.set)

        def haengt():
            los.wait(20)
            return "stand", {"spaet": True}

        boese, gut = web.Verteiler(haengt), web.Verteiler(lambda: ("stand", {"n": 1}))
        app = web.App("probe", "Probe")
        app.route("GET", "/api/strom")(lambda a: web.Mischstrom([("boese", boese), ("gut", gut)]))
        server = web.erzeugen(app)
        threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        v = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
        self.addCleanup(v.close)
        v.request("GET", "/api/strom")
        strom = v.getresponse()

        def naechstes():
            while not (zeile := strom.readline()).startswith(b"data: "):
                pass
            return json.loads(zeile[6:])

        self.assertEqual(naechstes(), {"modul": "gut", "typ": "stand", "daten": {"n": 1}})
        gut.senden("neu", 2)
        self.assertEqual(naechstes()["daten"], 2)
        los.set()                                   # kommt er doch noch, folgt sein Stand
        self.assertEqual(naechstes(), {"modul": "boese", "typ": "stand", "daten": {"spaet": True}})


class Start(unittest.TestCase):
    def test_args_grund(self):
        p = argparse.ArgumentParser()
        os.environ.update(PROBE_PORT="1234", PROBE_DATEN="/tmp/x")
        self.addCleanup(lambda: [os.environ.pop(k) for k in ("PROBE_PORT", "PROBE_DATEN")])
        web.args_grund(p, "PROBE", 8091)
        a = p.parse_args([])
        self.assertEqual((a.host, a.port, a.daten), ("127.0.0.1", 1234, Path("/tmp/x")))
        self.assertEqual(p.parse_args(["--port", "5"]).port, 5)

    def test_sauberes_ende_mit_offenem_strom(self):
        code = ("import logging,sys\nfrom gemeinsam import web\nlogging.basicConfig(level=logging.INFO, stream=sys.stdout)\n"
                "app = web.App('p','P'); v = web.Verteiler(lambda: ('a', 1))\napp.route('GET','/e')(lambda a: v)\n"
                "s = web.erzeugen(app); port = s.server_port; s.server_close()\nprint(port, flush=True)\n"
                "web.starten(app, '127.0.0.1', port)\nprint('fertig')\n")
        for zeichen in (signal.SIGTERM, signal.SIGINT):
            p = subprocess.Popen([sys.executable, "-c", code], cwd=WURZEL, stdout=subprocess.PIPE, text=True)
            self.addCleanup(p.kill)
            port = int(p.stdout.readline())
            p.stdout.readline()                                  # "P auf http://…"
            s = socket.create_connection(("127.0.0.1", port), timeout=5)
            self.addCleanup(s.close)
            s.sendall(b"GET /e HTTP/1.1\r\nHost: localhost\r\n\r\n")
            self.assertTrue(s.recv(100))
            p.send_signal(zeichen)
            aus, _ = p.communicate(timeout=5)
            self.assertEqual(p.returncode, 0)
            self.assertIn("fertig", aus)


if __name__ == "__main__":
    unittest.main()
