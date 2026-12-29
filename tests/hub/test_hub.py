"""Der Hub mit Stummel-Modulen und einer nachgemachten Bahn."""
import http.client
import io
import json
import os
import sys
import tempfile
import textwrap
import threading
import time
import unittest
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from gemeinsam import web
from hub.__main__ import argumente
from hub.dienst import bauen
from hub.layouts import pruefen as layout_pruefen
from hub.module import modulpfade
from hub.register import pruefen


class FakeBahn:
    """Nur die Schnittstelle von gemeinsam.bahn.Bahn."""

    def __init__(self, name, host="", port=0):
        self.name, self.verbunden, self.geschlossen = name, True, False
        self.gleisspannung, self.exklusiv, self.nur_lesen = True, None, False
        self.befehle, self.fehler, self.hoerer = [], None, []

    def beobachten(self, funktion):
        self.hoerer.append(funktion)
        return lambda: self.hoerer.remove(funktion)

    def befehl(self, m, warten=0.0):
        if self.fehler:
            raise self.fehler
        self.befehle.append((m, warten))
        if m["typ"] == "gleisspannung":
            self.melde(m["ein"])

    def melde(self, spannung):
        self.gleisspannung = spannung
        for f in self.hoerer:
            f({"typ": "gleisspannung", "ein": spannung})

    def stand(self):
        return {"gleisspannung": self.gleisspannung, "exklusiv": self.exklusiv,
                "bus": {"name": "sim", "ok": True, "text": "bereit", "nur_lesen": self.nur_lesen}}

    def schliessen(self):
        self.geschlossen = True


# Ein Modul, das alles kann, was der Hub verlangt. Der Paketname ist je Test neu (sys.modules).
MODUL = """
from gemeinsam import web
from gemeinsam.modul import Modul, Seite

LAUF = []

def modul(kontext):
    if kontext.optionen.get("kaputt"):
        raise RuntimeError("absichtlich kaputt")
    app = web.App(kontext.id, "Probe")
    app.route("GET", "/api/wer")(lambda a: {{"id": kontext.id, "optionen": kontext.optionen, "pfad": a.pfad}})
    strom = web.Verteiler(lambda: ("stand", {{"von": kontext.id}}))
    return Modul(kontext.id, "{name}", app, [Seite("alle", "{name}")], strom=strom,
                 starten=lambda: LAUF.append("start"), stoppen=lambda: LAUF.append("stopp"))
"""


class MitHub(unittest.TestCase):
    PAKETE = {"eins": MODUL.format(name="Eins"), "zwei": MODUL.format(name="Zwei"),
              "boese": "raise SystemExit('beim Import')", "ohne": None}
    umgebung: dict = {}
    oberflaeche = "auto"
    mehr: dict = {}
    abwarten = 10

    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.tmp = Path(ordner.name)
        self.daten, pakete = self.tmp / "daten", self.tmp / "pakete"
        self.bekannt = {}
        nummer = f"{id(self):x}_{time.monotonic_ns():x}"
        for mid, inhalt in self.PAKETE.items():
            paket = f"probe_{mid}_{nummer}"
            (pakete / paket).mkdir(parents=True)
            (pakete / paket / "__init__.py").write_text("")
            if inhalt:
                (pakete / paket / "modul.py").write_text(textwrap.dedent(inhalt))
            self.bekannt[mid] = (paket, mid.title(), "funktion")
        self.bekannt["fehlt"] = (f"probe_fehlt_{nummer}", "Fehlt", "funktion")
        self.bahnen, self.neustarts = {}, []
        self.hub = self.neuer_hub(pakete)
        self.server = web.erzeugen(self.hub.app)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.addCleanup(self.ende)

    def neuer_hub(self, pakete):
        def bahn(name, host, port):
            self.bahnen[name] = FakeBahn(name)
            return self.bahnen[name]
        hub = bauen(self.daten, bahn_bauen=bahn, bekannt=self.bekannt, pfade=[str(pakete)], umgebung=dict(self.umgebung),
                    oberflaeche=self.oberflaeche, neustart=lambda: self.neustarts.append(1), **self.mehr)
        hub.starten()
        hub.module.warten(self.abwarten)
        return hub

    def ende(self):
        self.server.shutdown()
        self.server.server_close()
        self.hub.stoppen()

    def anfrage(self, methode, pfad, daten=None, kopf=None, roh=None):
        v = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        self.addCleanup(v.close)
        if roh is None and daten is not None:
            roh = json.dumps(daten).encode()
        v.request(methode, pfad, roh, {"Content-Type": "application/json", **(kopf or {})})
        a = v.getresponse()
        inhalt = a.read()
        if (a.getheader("Content-Type") or "").startswith("application/json"):
            inhalt = json.loads(inhalt)
        return a.status, inhalt, a

    def status(self):
        return {m["id"]: m["status"] for m in self.anfrage("GET", "/api/stand")[1]["module"]}

    def schalten(self, **aktiv):
        return self.anfrage("PUT", "/api/einstellungen", {"module": {k: {"aktiv": v} for k, v in aktiv.items()}})


class Laden(MitHub):
    def test_kaputtes_modul_stoert_nicht(self):
        self.assertEqual(self.status(), {"eins": "laeuft", "zwei": "laeuft", "boese": "fehler", "ohne": "fehler",
                                         "fehlt": "fehlt"})
        module = {m["id"]: m for m in self.anfrage("GET", "/api/stand")[1]["module"]}
        self.assertIn("beim Import", module["boese"]["fehler"])
        self.assertIn("modul.py", module["ohne"]["fehler"])
        self.assertEqual(self.anfrage("GET", "/eins/api/wer")[1], {"id": "eins", "optionen": {}, "pfad": "/api/wer"})

    def test_ab_und_wieder_einschalten_ohne_neustart(self):
        lauf = self.hub.module.laufend["eins"]
        erste_bahn = self.bahnen["eins"]
        self.assertEqual(self.schalten(eins=False)[0], 200)
        self.assertEqual(self.status()["eins"], "aus")
        self.assertEqual(self.anfrage("GET", "/eins/api/wer")[0], 404)
        self.assertTrue(erste_bahn.geschlossen)
        self.schalten(eins=True)
        self.assertEqual(self.status()["eins"], "laeuft")
        self.assertIsNot(self.hub.module.laufend["eins"], lauf)
        self.assertEqual(self.anfrage("GET", "/eins/api/wer")[0], 200)

    def test_ein_strom_fuer_alle(self):
        v = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        self.addCleanup(v.close)
        v.request("GET", "/api/strom?von=hub,eins,zwei,fehlt,nix")
        strom = v.getresponse()

        def naechstes():
            while True:
                zeile = strom.readline()
                if zeile.startswith(b"data: "):
                    return json.loads(zeile[6:])

        erste = [naechstes() for _ in range(3)]
        self.assertEqual([e["modul"] for e in erste], ["hub", "eins", "zwei"])
        self.assertEqual(erste[1]["daten"], {"von": "eins"})
        self.assertIs(erste[0]["daten"]["gleisspannung"], True)
        self.bahnen["hub"].exklusiv = {"aktiv": True, "grund": "MS2 wird gesichert"}
        self.bahnen["hub"].melde(None)
        neu = naechstes()["daten"]
        self.assertIsNone(neu["gleisspannung"])                  # unbekannt bleibt unbekannt
        self.assertEqual(neu["exklusiv"]["grund"], "MS2 wird gesichert")

    def test_beenden(self):
        lauf = []
        for m in self.hub.module.laufend.values():
            m.stoppen = lambda mid=m.id: lauf.append(mid)
        self.hub.stoppen()
        self.assertEqual(sorted(lauf), ["eins", "zwei"])
        self.assertTrue(all(b.geschlossen for b in self.bahnen.values()))


# Ein Modul, dessen modul() und starten() erst weitergehen, wenn die Datei „los“ bzw. „weiter“ da ist
HAENGT = """
import time
from gemeinsam import web
from gemeinsam.modul import Modul, Seite

LAUF = []

def modul(kontext):
    while not (kontext.daten.parent / "los").exists():
        time.sleep(0.01)
    app = web.App(kontext.id, "Probe")
    app.route("GET", "/")(lambda a: {{"fertig": True}})

    def starten():
        while not (kontext.daten.parent / "weiter").exists():
            time.sleep(0.01)
    return Modul(kontext.id, "{name}", app, [Seite("alle", "{name}")], starten=starten, stoppen=lambda: LAUF.append(1))
"""


class Haengt(MitHub):
    PAKETE = {"eins": HAENGT.format(name="Eins"), "zwei": MODUL.format(name="Zwei")}
    mehr = {"ladezeit": 0.6}
    abwarten = 0

    def setUp(self):
        super().setUp()
        self.addCleanup(self.frei, "los", "weiter")           # vor dem Aufräumen: nichts bleibt hängen

    def frei(self, *namen):
        for name in namen:
            (self.daten / name).touch()

    def warte(self, was):
        ende = time.monotonic() + 5
        while self.status()["eins"] != was and time.monotonic() < ende:
            time.sleep(0.02)
        self.assertEqual(self.status()["eins"], was)

    def test_oberflaeche_und_stopp_sind_trotzdem_da(self):
        self.assertEqual(self.status()["eins"], "startet")
        self.warte("haengt")
        self.assertEqual(self.status()["zwei"], "laeuft")
        self.assertEqual(self.anfrage("GET", "/zwei/api/wer")[0], 200)
        self.assertEqual(self.anfrage("POST", "/api/gleisspannung", {"ein": False})[0], 200)
        self.assertEqual(self.anfrage("GET", "/eins/api/wer")[0], 503)
        self.assertEqual(self.schalten(zwei=False)[0], 200)                  # Schalten geht weiter
        self.assertEqual(self.status()["zwei"], "aus")
        self.frei("los")                                                    # hängt nun in starten()
        time.sleep(0.1)
        self.assertEqual(self.status()["eins"], "haengt")
        self.frei("weiter")
        self.warte("laeuft")
        self.assertEqual(self.anfrage("GET", "/eins/")[1], {"fertig": True})

    def test_waehrend_des_ladens_abgeschaltet(self):
        self.schalten(eins=False)
        self.assertEqual(self.status()["eins"], "aus")
        self.assertEqual(self.anfrage("GET", "/eins/")[0], 404)
        self.frei("los", "weiter")
        self.assertTrue(self.hub.module.warten(5))
        self.assertNotIn("eins", self.hub.module.laufend)
        self.assertEqual(sys.modules[self.bekannt["eins"][0] + ".modul"].LAUF, [1])      # sauber wieder gestoppt
        self.assertTrue(self.bahnen["eins"].geschlossen)


class HaengtAllein(Haengt):
    PAKETE = {"eins": HAENGT.format(name="Eins")}

    def test_oberflaeche_und_stopp_sind_trotzdem_da(self):
        status, _, antwort = self.anfrage("GET", "/")
        self.assertEqual((status, antwort.getheader("Location")), (302, "/eins/"))
        status, seite, _ = self.anfrage("GET", "/eins/")
        self.assertEqual(status, 200)
        for teil in (b"Eins startet", b'id="stopp"', b"/hub/warten.js"):
            self.assertIn(teil, seite)
        self.assertEqual(self.anfrage("GET", "/hub/warten.js")[0], 200)
        self.frei("los", "weiter")
        self.warte("laeuft")
        self.assertEqual(self.anfrage("GET", "/eins/")[1], {"fertig": True})

    def test_waehrend_des_ladens_abgeschaltet(self):
        pass


class Optionen(MitHub):
    umgebung = {"HUB_EINS_KAPUTT": "1", "HUB_ZWEI_FARBE": "rot", "HUB_MODULE": "eins,zwei"}

    def test_optionen_und_feste_auswahl(self):
        self.assertEqual(self.status(), {"eins": "fehler", "zwei": "laeuft", "boese": "aus", "ohne": "aus", "fehlt": "fehlt"})
        self.assertTrue(self.bahnen["eins"].geschlossen)          # auch ein gescheitertes Modul räumt auf
        self.assertEqual(self.anfrage("GET", "/zwei/api/wer")[1]["optionen"], {"farbe": "rot"})
        self.schalten(zwei=False)                                # HUB_MODULE geht vor
        self.assertEqual(self.status()["zwei"], "laeuft")


class Einzeln(MitHub):
    PAKETE = {"eins": MODUL.format(name="Eins"), "zwei": MODUL.format(name="Zwei")}

    def ziel(self):
        status, _, a = self.anfrage("GET", "/")
        self.assertEqual(status, 302)
        return a.getheader("Location")

    def test_ein_modul_ohne_hub_oberflaeche(self):
        self.assertEqual(self.ziel(), "/hub/")
        for allein, anderes in (("eins", "zwei"), ("zwei", "eins")):
            self.schalten(**{allein: True, anderes: False})
            self.assertEqual(self.ziel(), f"/{allein}/")
            self.assertEqual(self.anfrage("GET", "/hub/")[0], 200)       # Einstellungen bleiben erreichbar
        self.schalten(eins=False, zwei=False)
        self.assertEqual(self.ziel(), "/hub/")
        self.schalten(eins=True)
        self.hub.oberflaeche = "hub"
        self.assertEqual(self.ziel(), "/hub/")

    def test_alte_lesezeichen(self):
        for alt, neu in (("/Stelltisch.html", "/stellwerk/Stelltisch.html"), ("/planer/a.js?x=1", "/stellwerk/planer/a.js?x=1")):
            self.assertEqual(self.anfrage("GET", alt)[2].getheader("Location"), neu)


class Bahnbefehle(MitHub):
    PAKETE = {}

    def test_stopp_go_halt(self):
        bahn = self.bahnen["hub"]
        bahn.befehle.clear()                            # beim Verbinden: die Lokliste
        self.assertEqual(self.anfrage("POST", "/api/gleisspannung", {"ein": False})[0], 200)
        self.assertEqual(self.anfrage("POST", "/api/gleisspannung", {"ein": True})[0], 200)
        self.assertEqual(self.anfrage("POST", "/api/halt", {})[0], 200)
        self.assertEqual(bahn.befehle, [({"typ": "gleisspannung", "ein": False}, 1.0),
                                        ({"typ": "gleisspannung", "ein": True}, 20.0), ({"typ": "halt"}, 2.0)])

    def test_stopp_ohne_bestaetigung_ist_laut(self):
        bahn = self.bahnen["hub"]
        for fehler in (ValueError("Der Hub liest nur mit."), ConnectionError("weg"), TimeoutError()):
            bahn.fehler = fehler
            status, antwort, _ = self.anfrage("POST", "/api/gleisspannung", {"ein": False})
            self.assertEqual(status, 502)
            self.assertIn("Netzteil ziehen", antwort["fehler"])
        bahn.fehler = ValueError("Die MS2 wird gesichert.")
        self.assertEqual(self.anfrage("POST", "/api/gleisspannung", {"ein": True})[:2], (409, {"fehler": "Die MS2 wird gesichert."}))

    def test_ohne_bahn_dienst(self):
        self.bahnen["hub"].verbunden = False
        self.bahnen["hub"].befehle.clear()
        stand = self.anfrage("GET", "/api/stand")[1]
        self.assertEqual((stand["bahn"], stand["gleisspannung"], stand["bus"]["ok"]), (False, None, False))
        self.assertIn("Bahn-Dienst", stand["bus"]["text"])
        self.assertEqual(self.anfrage("POST", "/api/gleisspannung", {"ein": False})[0], 502)
        self.assertEqual(self.anfrage("POST", "/api/halt", {})[0], 503)
        self.assertEqual(self.anfrage("GET", "/hub/")[0], 200)
        self.assertEqual(self.bahnen["hub"].befehle, [])

    def test_eingaben_und_fremde_webseite(self):
        for daten in ({}, {"ein": 0}, []):
            self.assertEqual(self.anfrage("POST", "/api/gleisspannung", daten)[0], 400)
        self.assertEqual(self.anfrage("POST", "/api/halt", {}, {"Origin": "http://boese.example"})[0], 403)

    def test_neustart(self):
        self.assertEqual(self.anfrage("POST", "/api/neustart", {})[0], 200)
        self.assertEqual(self.neustarts, [1])


class BekannteLoks(MitHub):
    """Der Hub nennt dem Bahn-Dienst die Adressen der Lokliste (VERTRAG.md „Zentralen“)."""

    def gemeldet(self):
        return [m["loks"] for m, _ in self.bahnen["hub"].befehle if m["typ"] == "bekannte_loks"]

    def test_bei_aenderung_und_nach_jedem_verbinden(self):
        self.assertEqual(self.gemeldet(), [[]], "auch eine leere Lokliste zählt")
        lok = {"id": "a" * 32, "name": "V 100", "protokoll": "dcc", "adresse": 3, "funktionen": []}
        eintrag = self.hub.loks.schreibe(lok, None)
        self.hub.loks.schreibe({**lok, "name": "V 160"}, eintrag["stand"])      # dieselbe Adresse: nichts Neues
        self.assertEqual(self.gemeldet(), [[], [{"protokoll": "dcc", "adresse": 3}]])
        for hoerer in list(self.bahnen["hub"].hoerer):
            hoerer({"typ": "verbindung", "ok": True})
        self.assertEqual(len(self.gemeldet()), 3)
        self.hub.loks.loesche(lok["id"])                # im Papierkorb: die Lok steht vielleicht noch am Gleis
        self.assertEqual(self.gemeldet()[-1], [{"protokoll": "dcc", "adresse": 3}])


class Beschaeftigt(MitHub):
    PAKETE = {"eins": MODUL.format(name="Eins"), "zwei": MODUL.format(name="Zwei")}

    def test_neustart_abschalten_und_zurueckspielen_abgelehnt(self):
        satz = "Die MS2 wird gerade geschrieben."
        self.hub.module.laufend["eins"].beschaeftigt = lambda: satz
        for antwort in (self.anfrage("POST", "/api/neustart", {}), self.schalten(eins=False)):
            self.assertEqual(antwort[:2], (409, {"fehler": satz}))
        self.assertEqual(self.status()["eins"], "laeuft")
        self.assertEqual(self.neustarts, [])
        self.assertEqual(self.schalten(zwei=False)[0], 200)          # das andere darf
        roh = self.anfrage("GET", "/api/sicherung")[1]
        pruefung = self.anfrage("POST", "/api/sicherung", roh=roh, kopf={"Content-Type": "application/zip", "X-Suite": "1"})[1]
        status, antwort, _ = self.anfrage("POST", "/api/sicherung/wiederherstellen", {"kennung": pruefung["kennung"]})
        self.assertEqual((status, antwort), (409, {"fehler": satz}))

    def test_beenden_wartet_aber_nicht_ewig(self):
        ende = time.monotonic() + 0.5
        self.hub.module.laufend["eins"].beschaeftigt = lambda: "noch" if time.monotonic() < ende else None
        with self.assertLogs("hub", "WARNING") as log:
            self.hub.abwarten(5)
        self.assertGreaterEqual(time.monotonic(), ende)
        self.assertIn("BEENDEN WARTET", log.output[0])
        self.hub.module.laufend["eins"].beschaeftigt = lambda: "immer"
        start = time.monotonic()
        with self.assertLogs("hub", "ERROR") as log:
            self.hub.abwarten(0.4)
        self.assertLess(time.monotonic() - start, 2)
        self.assertIn("TROTZDEM", log.output[0])


class Netz(MitHub):
    PAKETE = {}

    def test_weiterleitung(self):
        class Dienst(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                koerper = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
                roh = json.dumps([self.path, koerper, self.headers["X-Forwarded-For"]]).encode()
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(roh)))
                self.end_headers()
                self.wfile.write(roh)

        dienst = ThreadingHTTPServer(("127.0.0.1", 0), Dienst)
        threading.Thread(target=dienst.serve_forever, daemon=True).start()
        self.addCleanup(dienst.server_close)
        self.addCleanup(dienst.shutdown)
        self.hub.netz_port = dienst.server_port
        status, antwort, _ = self.anfrage("POST", "/api/netz/suchen?x=1", roh=b"a=b",
                                          kopf={"Content-Type": "text/plain", "X-Forwarded-For": "9.9.9.9"})
        self.assertEqual((status, antwort), (201, ["/api/netz/suchen?x=1", "a=b", "127.0.0.1"]))
        self.hub.netz_port = 1
        self.assertEqual(self.anfrage("GET", "/netz")[0], 502)


class Sicherung(MitHub):
    PAKETE = {}

    def test_laden_pruefen_zurueck(self):
        status, roh, a = self.anfrage("GET", "/api/sicherung")
        self.assertEqual(status, 200)
        self.assertIn("attachment", a.getheader("Content-Disposition"))
        self.assertIn("inhalt.json", zipfile.ZipFile(io.BytesIO(roh)).namelist())
        kopf = {"Content-Type": "application/zip", "X-Suite": "1"}
        self.assertEqual(self.anfrage("POST", "/api/sicherung", roh=b"kein zip", kopf=kopf)[0], 400)
        self.assertEqual(self.anfrage("POST", "/api/sicherung", roh=roh, kopf={"Content-Type": "application/zip"})[0], 403)
        status, pruefung, _ = self.anfrage("POST", "/api/sicherung", roh=roh, kopf=kopf)
        self.assertEqual((status, pruefung["fahrzeuge"]), (200, 0))
        self.assertEqual(self.anfrage("POST", "/api/sicherung/wiederherstellen", {"kennung": "falsch"})[0], 409)
        status, ergebnis, _ = self.anfrage("POST", "/api/sicherung/wiederherstellen", {"kennung": pruefung["kennung"]})
        self.assertEqual(status, 200)
        self.assertTrue(Path(ergebnis["vorher"]).is_dir())


class Eingaben(unittest.TestCase):
    def test_einstellungen(self):
        for schlecht in ([], {"sonst": 1}, {"module": {"nix": {"aktiv": True}}}, {"module": {"a": {"aktiv": 1}}},
                         {"module": {"a": {}}}, {"eigene": [{"name": "", "url": "http://a"}]},
                         {"eigene": [{"name": "a", "url": "javascript:alert(1)"}]},
                         {"eigene": [{"name": "a", "url": "http://ich:geheim@a"}]},
                         {"eigene": [{"id": "stellwerk", "name": "a", "url": "http://a"}]},
                         {"eigene": [{"name": "a", "url": "http://a"}] * 13}):
            with self.subTest(schlecht=schlecht), self.assertRaises(ValueError):
                pruefen(schlecht, {"a": 1})
        self.assertEqual(pruefen({"eigene": [{"name": " K ", "url": "http://k/"}]}, {})["eigene"][0]["name"], "K")

    def test_anordnung(self):
        spalte = {"inhalt": "a:b", "breite": None}
        for schlecht in ({}, {"name": "x", "spalten": []}, {"name": "x", "spalten": [spalte] * 5},
                         {"name": " ", "spalten": [spalte]}, {"name": "x", "spalten": [{"inhalt": "<img>"}]},
                         {"name": "x", "spalten": [{"inhalt": "a:b", "breite": 100}]}):
            with self.subTest(schlecht=schlecht), self.assertRaises(ValueError):
                layout_pruefen(schlecht)

    def test_aufruf_und_pfade(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            a = argumente([])
            self.assertEqual((a.port, a.bahn, a.oberflaeche), (8080, "127.0.0.1:7171", "auto"))
        self.assertEqual(modulpfade({"HUB_MODULPFADE": "/gibt/es/nicht"}), [])
        self.assertIn(str(Path(__file__).resolve().parents[2]), modulpfade({}))


class Anordnungen(MitHub):
    PAKETE = {}
    LAYOUT = {"name": "Drei", "spalten": [{"inhalt": "fahrpult:links", "breite": 270}, {"inhalt": "", "breite": None}]}

    def test_anlegen_aendern_loeschen(self):
        status, e, _ = self.anfrage("POST", "/api/layouts", self.LAYOUT)
        self.assertEqual(status, 200)
        self.assertEqual(self.anfrage("PUT", "/api/layouts/" + e["id"], {**self.LAYOUT, "name": "Neu"})[0], 200)
        self.assertEqual(self.anfrage("GET", "/api/layouts")[1][0]["name"], "Neu")
        self.assertEqual(self.anfrage("DELETE", "/api/layouts/" + e["id"])[0], 204)
        self.assertEqual(self.anfrage("DELETE", "/api/layouts/" + e["id"])[0], 404)


if __name__ == "__main__":
    unittest.main()
