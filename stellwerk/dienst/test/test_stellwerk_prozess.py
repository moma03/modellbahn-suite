"""Stellwerk-Prozess (Node) und seine Einbindung in den Server – mit echtem node, ohne node übersprungen."""
import http.client
import json
import shutil
import tempfile
import time
import unittest
from pathlib import Path

from stellwerk.stellwerk_prozess import StellwerkProzess

from gemeinsam.bahn import Bahn

from .hilfe import Dienst, Haengt, Sammler, warte_bis

WURZEL = Path(__file__).resolve().parents[2]
SKRIPT = WURZEL / "app" / "stellwerk-dienst.js"
DEMO = json.loads((WURZEL / "app" / "demo-spurplan.json").read_text(encoding="utf-8"))
DEMO["elemente"]["B1"]["schliesszeit"] = 0       # das Warten auf den Bahnübergang prüft app/test/zusatztasten.test.js
NODE = shutil.which("node")


def feld(plan, id_):
    f = next(f for f in plan["felder"] if f.get("id") == id_)
    return f"{f['x']},{f['y']}"


@unittest.skipUnless(NODE, "node nicht installiert")
class ProzessTest(unittest.TestCase):
    def setUp(self):
        self.befehle, self.zustaende, self.logs = Sammler(), Sammler(), Sammler()
        self.p = StellwerkProzess(SKRIPT, NODE, bei_befehl=self.befehle, bei_zustand=self.zustaende, bei_log=self.logs,
                                  pause_min=0.05, pause_max=0.2)
        self.addCleanup(self.p.stoppen)

    def test_plan_laden_und_zustand(self):
        self.p.starten()
        self.p.setze_plan(DEMO, {})
        warte_bis(lambda: self.p.schnappschuss is not None)
        snap = self.p.schnappschuss
        self.assertIsNotNone(snap)
        self.assertEqual(snap["elemente"]["A"]["begriff"], "Hp0")
        self.assertEqual(snap["fahrstrassen"], [])
        self.assertTrue(any("Stellwerk geladen" in z["text"] for z in self.p.protokoll()))

    def test_tasten_stellen_fahrstrasse_und_senden_befehle(self):
        self.p.starten()
        self.p.setze_plan(DEMO, {})
        warte_bis(lambda: self.p.schnappschuss is not None)
        self.assertTrue(self.p.senden({"typ": "anlage", "bereit": True, "grund": ""}))
        self.p.senden({"typ": "taste", "feld": feld(DEMO, "A"), "rolle": "zt"})
        self.p.senden({"typ": "taste", "feld": feld(DEMO, "P2"), "rolle": "zt"})
        b = self.befehle.naechste()
        self.assertEqual(b["typ"], "zubehoer")
        self.assertTrue(warte_bis(lambda: self.p.schnappschuss and len(self.p.schnappschuss["fahrstrassen"]) == 1))
        self.assertTrue(warte_bis(lambda: self.p.schnappschuss["fahrstrassen"][0]["festgelegt"] and
                                  self.p.schnappschuss["elemente"]["A"]["begriff"] in ("Hp1", "Hp2"), zeit=5))
        nrs = [self.zustaende.q.get(timeout=1)["nr"] for _ in range(2)]
        self.assertLess(nrs[0], nrs[1])

    def test_schlechte_eingabe_stuerzt_nicht(self):
        self.p.starten()
        self.p.setze_plan(DEMO, {})
        warte_bis(lambda: self.p.schnappschuss is not None)
        self.p.senden({"typ": "gibtsnicht"})
        self.p.senden({"typ": "taste"})
        self.p.senden({"typ": "extern", "m": 5})
        with self.p._schreiben:
            self.p._proc.stdin.write("{kaputt\n")
            self.p._proc.stdin.flush()
        self.assertTrue(warte_bis(lambda: sum("Stellwerk-Prozess:" in z["text"] for z in self.p.protokoll()) >= 4))
        self.assertTrue(self.p.laeuft)
        self.assertEqual(self.p.starts, 1)

    def test_neustart_schickt_plan_und_stand_noch_einmal(self):
        stand = []
        p = StellwerkProzess(SKRIPT, NODE, pause_min=0.05, pause_max=0.2,
                             beim_start=lambda: stand.append(p.senden({"typ": "stand", "s": {"gleisspannung": False}})))
        self.addCleanup(p.stoppen)
        p.starten()
        p.setze_plan(DEMO, {})
        self.assertTrue(warte_bis(lambda: p.schnappschuss is not None))
        p.beende_hart()
        self.assertTrue(warte_bis(lambda: p.starts == 2 and p.schnappschuss is not None, zeit=8))
        self.assertEqual(len(stand), 2)
        self.assertTrue(warte_bis(lambda: p.schnappschuss["gleisspannung"] is False))
        self.assertTrue(any("beendet" in z["text"] for z in p.protokoll()))

    def test_ohne_plan_ruht_es(self):
        self.p.starten()
        self.p.setze_plan(DEMO, {})
        warte_bis(lambda: self.p.schnappschuss is not None)
        self.p.setze_plan(None)
        self.assertTrue(warte_bis(lambda: self.p.schnappschuss is None))
        self.p.senden({"typ": "taste", "gt": "WGT"})
        self.assertTrue(warte_bis(lambda: any("noch kein Plan" in z["text"] for z in self.p.protokoll())))

    def test_node_fehlt_startet_spaeter_nicht_abstuerzen(self):
        p = StellwerkProzess(SKRIPT, "/gibt/es/nicht/node", pause_min=0.05, pause_max=0.1)
        p.starten()
        self.assertTrue(warte_bis(lambda: any("lässt sich nicht starten" in z["text"] for z in p.protokoll())))
        self.assertFalse(p.senden({"typ": "schnappschuss"}))
        p.stoppen()


@unittest.skipUnless(NODE, "node nicht installiert")
class ServerModusTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        web = Path(self.tmp.name, "web")
        (web / "app").mkdir(parents=True)
        (web / "Stelltisch.html").write_text("<!doctype html>")
        # die echte Logik, wie sie neben den Seiten liegt
        for name in ("app", "kacheln.js"):
            ziel = web / name
            if ziel.is_dir():
                ziel.rmdir()
            ziel.symlink_to(WURZEL / name)
        self.dienst = Dienst()
        self.addCleanup(self.dienst.stoppen)
        self.server = Haengt(Path(self.tmp.name, "daten"), web, self.dienst.port, stellwerk="server", node=NODE)
        self.addCleanup(self.server.stoppen)
        self.betrieb, self.port = self.server.betrieb, self.server.port
        self.gesendet = []
        original = self.server.bahn.befehl
        self.server.bahn.befehl = lambda b, warten=0.0: (self.gesendet.append(b), original(b, warten))[1]
        self.assertTrue(warte_bis(lambda: self.betrieb.zustand.bus.get("ok")))

    def api(self, methode, pfad, daten=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request(methode, "/stellwerk" + pfad, body=json.dumps(daten) if daten is not None else None,
                  headers={"Content-Type": "application/json"})
        r = c.getresponse()
        roh = r.read()
        c.close()
        return r.status, json.loads(roh) if roh else None

    def spurplan_speichern(self):
        self.assertEqual(self.api("PUT", "/api/spurplan", DEMO)[0], 200)

    def test_info_und_leer(self):
        self.assertEqual(self.api("GET", "/api/info")[1]["stellwerk"], "server")
        status, s = self.api("GET", "/api/stellwerk")
        self.assertEqual((status, s["modus"], s["snap"]), (200, "server", None))

    def test_tasten_stellen_eine_fahrstrasse_und_der_server_sendet(self):
        self.spurplan_speichern()
        self.assertTrue(warte_bis(lambda: self.api("GET", "/api/stellwerk")[1]["snap"] is not None, zeit=5))
        self.assertTrue(warte_bis(lambda: self.api("POST", "/api/taste", {"feld": feld(DEMO, "A"), "rolle": "zt"})[0] == 200))
        self.assertEqual(self.api("POST", "/api/taste", {"feld": feld(DEMO, "P2"), "rolle": "zt"})[0], 200)
        self.assertTrue(warte_bis(lambda: any(b["typ"] == "zubehoer" for b in self.gesendet), zeit=5))
        self.assertTrue(warte_bis(lambda: len(self.api("GET", "/api/stellwerk")[1]["snap"]["fahrstrassen"]) == 1, zeit=5))
        s = self.api("GET", "/api/stellwerk")[1]
        self.assertIn("P2", s["snap"]["fahrstrassen"][0]["name"])
        self.assertTrue(s["log"])
        self.assertTrue(warte_bis(lambda: self.betrieb.zustand.zubehoer), "die Befehle des Stellwerks kamen als Ereignisse zurück")

    def test_ungueltige_tasten(self):
        self.assertEqual(self.api("POST", "/api/taste", {"gt": "x;rm"})[0], 400)
        self.assertEqual(self.api("POST", "/api/taste", {"feld": "1,2", "rolle": "xx"})[0], 400)
        self.assertEqual(self.api("POST", "/api/taste", {"gt": "Hs1"})[0], 200)
        for rolle in ("glt", "eat", "buet"):               # jede Taste, die der Stelltisch kennt
            self.assertEqual(self.api("POST", "/api/taste", {"feld": "1,2", "rolle": rolle})[0], 200)
        self.assertEqual(self.api("POST", "/api/taste", [1])[0], 400)
        self.assertEqual(self.api("POST", "/api/stellwerk", {"typ": "nix"})[0], 400)

    def snap(self):
        return self.api("GET", "/api/stellwerk")[1]["snap"]

    def weiche_tippen(self):
        self.assertEqual(self.api("POST", "/api/taste", {"gt": "WGT"})[0], 200)
        self.assertEqual(self.api("POST", "/api/taste", {"feld": feld(DEMO, "W3"), "rolle": "wt"})[0], 200)

    def fahrstrasse_tippen(self):
        for name in ("A", "P2"):
            self.assertEqual(self.api("POST", "/api/taste", {"feld": feld(DEMO, name), "rolle": "zt"})[0], 200)

    def test_bus_belegt_sperrt_das_stellwerk(self):
        self.spurplan_speichern()
        self.assertTrue(warte_bis(lambda: (self.snap() or {}).get("anlage", {}).get("bereit"), zeit=5))
        fremd = Bahn("ms2", port=self.dienst.port, wiederholen=0.05)
        self.addCleanup(fremd.schliessen)
        self.assertTrue(warte_bis(lambda: fremd.verbunden))
        fremd.befehl({"typ": "exklusiv", "profil": "ms2-lesen", "grund": "Sicherung", "sekunden": 20}, warten=2)
        self.assertTrue(warte_bis(lambda: self.snap()["anlage"] == {"bereit": False, "grund": "Bus belegt: Sicherung"}, zeit=5))
        lage, anzahl = self.snap()["elemente"]["W3"]["lage"], len(self.gesendet)
        self.weiche_tippen()
        self.fahrstrasse_tippen()
        time.sleep(0.5)
        self.assertEqual((self.snap()["elemente"]["W3"]["lage"], self.snap()["fahrstrassen"], len(self.gesendet)), (lage, [], anzahl))
        fremd.befehl({"typ": "exklusiv", "sekunden": 0}, warten=2)
        self.assertTrue(warte_bis(lambda: self.snap()["anlage"]["bereit"], zeit=5))
        self.fahrstrasse_tippen()
        self.assertTrue(warte_bis(lambda: len(self.snap()["fahrstrassen"]) == 1, zeit=5))

    def test_abgelehnter_stellbefehl_gilt_nicht_als_ausgefuehrt(self):
        self.spurplan_speichern()
        self.assertTrue(warte_bis(lambda: (self.snap() or {}).get("anlage", {}).get("bereit"), zeit=5))
        lage = self.snap()["elemente"]["W3"]["lage"]

        def ablehnen(b, warten=0.0):
            self.gesendet.append(b)
            raise ValueError("Der Bus ist gerade belegt: Test")
        self.server.bahn.befehl = ablehnen
        self.weiche_tippen()
        self.assertTrue(warte_bis(lambda: self.gesendet, zeit=5))
        time.sleep(4)                                   # länger als die Laufzeit der Weiche
        self.assertEqual(self.snap()["elemente"]["W3"]["lage"], lage)
        self.assertTrue(any("nicht ausgeführt" in z["text"] for z in self.api("GET", "/api/stellwerk")[1]["log"]))
        self.assertEqual(self.betrieb.zustand.zubehoer, {})

    def test_befehl_vom_browser_geht_weiter(self):
        status, _ = self.api("POST", "/api/befehl", {"typ": "zubehoer", "protokoll": "mm", "adresse": 5, "stellung": 1})
        self.assertEqual(status, 200)
        self.assertTrue(any(b["adresse"] == 5 for b in self.gesendet))


class BrowserModusTest(unittest.TestCase):
    def test_tasten_nur_im_servermodus(self):
        with tempfile.TemporaryDirectory() as tmp:
            web = Path(tmp, "web")
            web.mkdir()
            dienst = Dienst()
            server = Haengt(Path(tmp, "daten"), web, dienst.port)
            try:
                c = http.client.HTTPConnection("127.0.0.1", server.port, timeout=5)
                c.request("POST", "/stellwerk/api/taste", body=b'{"gt":"WGT"}', headers={"Content-Type": "application/json"})
                self.assertEqual(c.getresponse().status, 409)
                c = http.client.HTTPConnection("127.0.0.1", server.port, timeout=5)
                c.request("GET", "/stellwerk/api/info")
                self.assertEqual(json.loads(c.getresponse().read())["stellwerk"], "browser")
            finally:
                server.stoppen()
                dienst.stoppen()


if __name__ == "__main__":
    unittest.main()
