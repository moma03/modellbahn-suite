"""Alles zusammen als echte Prozesse: hub.can (sim), hub.melder (sim) und der Hub mit allen vorhandenen Modulen."""
import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from gemeinsam.bahn import Bahn
from hub.module import BEKANNT, modulpfade

SUITE = Path(__file__).resolve().parents[1]
VORHANDEN = [mid for mid, (paket, _, _) in BEKANNT.items()
             if any((Path(p) / paket / "modul.py").is_file() for p in modulpfade({}))]


def freier_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@unittest.skipUnless({"fahrpult", "betriebswerk"} <= set(VORHANDEN), "Fahrpult oder Betriebswerk fehlt")
class Alles(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.tmp = Path(ordner.name)
        self.port, self.bahn_port = freier_port(), freier_port()
        self.umgebung = {k: v for k, v in os.environ.items() if not k.startswith(("HUB_", "BAHN_", "MELDER_"))}
        self.prozesse: list[subprocess.Popen] = []
        self.addCleanup(self.aufraeumen)
        self.start("can", "hub.can", "--bus", "sim", "--port", str(self.bahn_port))
        self.start("melder", "hub.melder", "--bus", "sim", "--port", str(self.bahn_port))
        self.hub = self.hub_starten()
        self.zeuge = Bahn("zeuge", "127.0.0.1", self.bahn_port, wiederholen=0.1)
        self.addCleanup(self.zeuge.schliessen)

    def start(self, name, *befehl):
        with open(self.tmp / f"{name}.log", "ab") as log:
            p = subprocess.Popen([sys.executable, "-B", "-m", *befehl], cwd=SUITE, env=self.umgebung,
                                 stdout=log, stderr=log)
        self.prozesse.append(p)
        return p

    def aufraeumen(self):
        for p in reversed(self.prozesse):
            p.terminate()
        for p in self.prozesse:
            try:
                p.wait(30)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait(5)

    def hub_starten(self):
        hub = self.start("hub", "hub", "--port", str(self.port), "--daten", str(self.tmp / "daten"),
                         "--bahn", f"127.0.0.1:{self.bahn_port}")

        def bereit():
            try:
                stand = self.anfrage("GET", "/api/stand")[1]
                return stand["bahn"] and not any(m["status"] == "startet" for m in stand["module"])
            except OSError:
                return False
        self.warte(bereit, "Hub mit Bahn-Dienst", 20)
        return hub

    def warte(self, bedingung, was, zeit=8.0):
        ende = time.monotonic() + zeit
        while not bedingung():
            if time.monotonic() > ende:
                logs = "".join(f"\n--- {p.name}\n{p.read_text(errors='replace')[-3000:]}" for p in self.tmp.glob("*.log"))
                self.fail(f"Kommt nicht: {was}{logs}")
            time.sleep(0.05)

    def anfrage(self, methode, pfad, daten=None, roh=None, kopf=None):
        v = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        try:
            if daten is not None:
                roh = json.dumps(daten).encode()
            v.request(methode, pfad, roh, {"Content-Type": "application/json", **(kopf or {})})
            a = v.getresponse()
            inhalt = a.read()
            if (a.getheader("Content-Type") or "").startswith("application/json"):
                inhalt = json.loads(inhalt)
            return a.status, inhalt, a.getheader("Location")
        finally:
            v.close()

    def ok(self, methode, pfad, daten=None, **mehr):
        status, inhalt, _ = self.anfrage(methode, pfad, daten, **mehr)
        self.assertIn(status, (200, 201, 202, 204), f"{methode} {pfad}: {inhalt}")
        return inhalt

    def tempo_am_gleis(self):
        return next((l.get("tempo") for l in self.zeuge.stand().get("loks", [])
                     if (l["protokoll"], l["adresse"]) == ("mm", 24)), None)

    def sperre_pruefen(self):
        weiche = {"typ": "zubehoer", "protokoll": "mm", "adresse": 5, "stellung": 1, "schaltzeit_ms": 50}
        belegt = lambda: self.ok("GET", "/stellwerk/api/stand")["verbindung"]["belegt"]
        self.warte(lambda: self.anfrage("POST", "/stellwerk/api/befehl", weiche)[0] == 200, "Stellbefehl")
        halter = Bahn("halter", "127.0.0.1", self.bahn_port, wiederholen=0.1)
        self.addCleanup(halter.schliessen)
        self.warte(lambda: halter.verbunden, "zweiter Kunde")
        halter.befehl({"typ": "exklusiv", "profil": "ms2-lesen", "grund": "Probe-Sperre", "sekunden": 20}, warten=3)
        self.warte(lambda: belegt() == "Probe-Sperre", "Sperre im Stellwerk")
        status, antwort, _ = self.anfrage("POST", "/stellwerk/api/befehl", {**weiche, "stellung": 0})
        self.assertEqual(status, 503, antwort)
        halter.befehl({"typ": "exklusiv", "profil": "ms2-lesen", "grund": "", "sekunden": 0}, warten=3)
        self.warte(lambda: belegt() is None, "Freigabe")
        self.ok("POST", "/stellwerk/api/befehl", {**weiche, "stellung": 0})

    def test_alles_zusammen(self):
        # alle vorhandenen Module laufen
        module = {m["id"]: m for m in self.ok("GET", "/api/stand")["module"]}
        self.assertEqual({i: m["fehler"] for i, m in module.items() if i in VORHANDEN and m["status"] != "laeuft"}, {})
        self.assertEqual(self.anfrage("GET", "/")[2], "/hub/")

        # nur ein Modul: „/“ führt direkt dorthin, und die Seite ist da
        for allein in VORHANDEN:
            self.ok("PUT", "/api/einstellungen", {"module": {m: {"aktiv": m == allein} for m in BEKANNT}, "eigene": []})
            self.assertEqual(self.anfrage("GET", "/")[2], f"/{allein}/")
            self.assertEqual(self.anfrage("GET", f"/{allein}/")[0], 200, allein)
            self.assertEqual(self.anfrage("GET", "/hub/")[0], 200)
        self.ok("PUT", "/api/einstellungen", {"module": {m: {"aktiv": True} for m in BEKANNT}, "eigene": []})
        self.assertEqual(self.anfrage("GET", "/")[2], "/hub/")

        # eine Lokliste: im Fahrpult angelegt, im Betriebswerk umbenannt, im Fahrpult zu sehen
        lok = self.ok("POST", "/fahrpult/api/loks", {"name": "Probelok", "protokoll": "mm", "adresse": 24, "funktionen": [
            {"nr": 0, "name": "Licht", "symbol": "licht", "art": "dauer", "dauer_s": None, "sichtbar": True}]})["lok"]
        alt = lok["funktionen"][0]
        self.ok("PUT", f"/betriebswerk/api/fahrzeuge/{lok['id']}/funktionen",
                {"aenderungen": [{"nr": 0, "alt": alt, "neu": {**alt, "name": "Spitzenlicht"}}]})
        self.assertEqual(self.ok("GET", f"/fahrpult/api/loks/{lok['id']}")["funktionen"][0]["name"], "Spitzenlicht")

        # Neustart des Hubs während der Fahrt: der Bahn-Dienst behält das Tempo
        self.ok("POST", "/api/gleisspannung", {"ein": True})
        self.ok("POST", f"/fahrpult/api/loks/{lok['id']}/tempo", {"wert": 300})
        self.warte(lambda: self.tempo_am_gleis() == 300, "Tempo 300 am Gleis")
        self.ok("POST", "/api/neustart", {})
        self.assertEqual(self.hub.wait(30), 0)
        self.assertEqual(self.tempo_am_gleis(), 300)
        self.hub = self.hub_starten()
        self.assertEqual(self.tempo_am_gleis(), 300)
        self.assertEqual(self.ok("GET", f"/fahrpult/api/loks/{lok['id']}")["name"], "Probelok")

        # STOPP
        self.ok("POST", "/api/gleisspannung", {"ein": False})
        self.warte(lambda: self.zeuge.stand().get("gleisspannung") is False, "Gleisspannung aus")
        self.assertIs(self.ok("GET", "/api/stand")["gleisspannung"], False)

        # solange ein anderer den Bus allein hat, stellt das Stellwerk nicht, und seine Eingabe zeigt die Sperre
        if "stellwerk" in VORHANDEN:
            self.sperre_pruefen()

        # alles sichern, etwas ändern, zurückspielen
        sicherung = self.ok("GET", "/api/sicherung")
        self.ok("DELETE", f"/fahrpult/api/loks/{lok['id']}")
        self.ok("POST", "/fahrpult/api/loks", {"name": "Später", "protokoll": "dcc", "adresse": 3})
        pruefung = self.ok("POST", "/api/sicherung", roh=sicherung,
                           kopf={"Content-Type": "application/zip", "X-Suite": "1"})
        self.assertEqual(pruefung["fahrzeuge"], 1)
        self.assertLessEqual({"fahrpult", "betriebswerk"}, set(pruefung["module"]))
        self.ok("POST", "/api/sicherung/wiederherstellen", {"kennung": pruefung["kennung"]})
        loks = self.ok("GET", "/fahrpult/api/loks")["loks"]
        self.assertEqual([(l["name"], l["funktionen"][0]["name"]) for l in loks], [("Probelok", "Spitzenlicht")])


if __name__ == "__main__":
    unittest.main()
