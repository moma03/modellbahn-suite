"""Das Fahrpult-Modul: mit der Bahn-Attrappe (Fristen mit gestellter Uhr) und einmal mit dem echten Bahn-Dienst."""
import json
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from gemeinsam import web
from gemeinsam.bahn import Bahn
from gemeinsam.modul import Kontext
from hub.can.dienst import CanDienst
from hub.loks import Loks
from tests.bahn_attrappe import LEER, BahnAttrappe
from fahrpult.app import Fahrpult
from fahrpult.modul import modul

LOK = {"name": "V 100", "protokoll": "dcc", "adresse": 3, "vmax": 100, "funktionen": [
    {"nr": 0, "name": "Licht", "symbol": "licht"}, {"nr": 1, "name": "Horn", "symbol": "horn", "art": "moment"},
    {"nr": 2, "name": "Kupplung", "symbol": "kupplung", "art": "zeit", "dauer_s": 4}]}
NUMMER = 0xC003
ZIEL = {"protokoll": "dcc", "adresse": 3}


def warte_bis(bedingung, zeit=4.0):
    ende = time.monotonic() + zeit
    while time.monotonic() < ende:
        if bedingung():
            return True
        time.sleep(0.01)
    return bedingung()


class Uhr:
    t = 100.0

    def __call__(self):
        return self.t


class Grund(unittest.TestCase):
    def bahn_bauen(self):
        return BahnAttrappe()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.ordner = Path(tmp.name)
        (self.ordner / "fahrpult").mkdir()
        self.loks = Loks(self.ordner / "hub")
        self.addCleanup(self.loks.schliessen)
        self.bahn = self.bahn_bauen()
        self.nachbarn = set()
        self.uhr = Uhr()
        self.f = Fahrpult(Kontext("fahrpult", self.ordner / "fahrpult", self.loks, self.bahn,
                                  nachbar=self.nachbarn.__contains__), uhr=self.uhr)
        self.bahn.beobachten(self.f.fahren.meldung)
        self.loks.beobachten(lambda _: self.f.liste_geaendert())
        self.f.fahren.meldung(self.bahn.stand() or {"typ": "nichts"})
        self.server = web.erzeugen(self.f.app)
        threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def ruf(self, methode, pfad, daten=None, roh=None):
        kopf = {"Content-Type": "application/json"}
        koerper = None if daten is None else json.dumps(daten).encode()
        if roh is not None:
            koerper, kopf = roh, {"X-Suite": "1", "Content-Type": "application/zip"}
        anfrage = urllib.request.Request(f"http://127.0.0.1:{self.server.server_port}{pfad}", koerper, kopf,
                                         method=methode)
        try:
            with urllib.request.urlopen(anfrage, timeout=8) as a:
                return a.status, json.loads(a.read() or b"null")
        except urllib.error.HTTPError as f:
            with f:
                return f.code, json.loads(f.read())

    def neu(self, **anders):
        status, a = self.ruf("POST", "/api/loks", {**LOK, **anders})
        self.assertEqual(status, 200, a)
        return a["lok"]

    def spaeter(self, sekunden):
        self.uhr.t += sekunden
        self.f.fahren.takt()


class MitAttrappe(Grund):
    def test_fahrbefehle(self):
        k = self.neu()["id"]
        self.assertEqual(self.ruf("POST", f"/api/loks/{k}/tempo", {"wert": 500})[0], 204)
        self.ruf("POST", f"/api/loks/{k}/richtung", {"richtung": 2})
        self.ruf("POST", f"/api/loks/{k}/halt", {})
        self.ruf("POST", "/api/halt", {})
        self.ruf("POST", "/api/gleisspannung", {"ein": False})
        self.assertEqual(self.bahn.befehle, [
            {"typ": "lok_tempo", **ZIEL, "tempo": 500}, {"typ": "lok_richtung", **ZIEL, "richtung": "zurueck"},
            {"typ": "lok_nothalt", **ZIEL}, {"typ": "halt"}, {"typ": "gleisspannung", "ein": False}])
        self.assertEqual(self.ruf("POST", f"/api/loks/{k}/tempo", {"wert": 1001})[0], 400)

    def test_ablehnung_und_kein_bahndienst(self):
        k = self.neu()["id"]
        self.bahn.ablehnen = "Der Bus ist gerade belegt: Sicherung"
        self.assertEqual(self.ruf("POST", f"/api/loks/{k}/tempo", {"wert": 1}),
                         (409, {"fehler": "Der Bus ist gerade belegt: Sicherung"}))
        self.bahn.ablehnen = "Keine Antwort vom Gleis."
        self.assertEqual(self.ruf("POST", "/api/gleisspannung", {"ein": False})[0], 504)
        self.bahn.verbinden(False)
        self.assertEqual(self.ruf("POST", f"/api/loks/{k}/tempo", {"wert": 1})[0], 503)
        self.assertFalse(self.f.stand()["anlage"]["bahn"])
        self.assertEqual(self.ruf("GET", "/api/loks")[1]["loks"][0]["name"], "V 100")      # Liste geht weiter

    def test_nur_fahrzeuge_mit_protokoll_und_ohne_adresse_nicht_fahrbar(self):
        self.neu(name="Wagen", protokoll=None, adresse=None, funktionen=[])
        mfx = self.neu(name="ICE", protokoll="mfx", adresse=None)
        self.assertEqual([l["name"] for l in self.f.liste()["loks"]], ["ICE"])
        status, a = self.ruf("POST", f"/api/loks/{mfx['id']}/tempo", {"wert": 1})
        self.assertEqual(status, 409)
        self.assertIn("anlernen", a["fehler"])

    def test_momentfunktion_waechter(self):
        k = self.neu()["id"]
        ruf = lambda **d: self.ruf("POST", f"/api/loks/{k}/funktion", {"nr": 1, **d})
        ruf(an=True)
        self.assertEqual(self.bahn.befehle[-1], {"typ": "lok_funktion", **ZIEL, "nr": 1, "an": True, "hoechstens_s": 10.0})
        self.f.fahren.takt()
        self.spaeter(8)
        ruf(an=True, erneuern=True)
        self.spaeter(8)
        self.assertTrue(self.bahn.befehle[-1]["an"])
        self.spaeter(3)
        self.assertEqual(self.bahn.befehle[-1], {"typ": "lok_funktion", **ZIEL, "nr": 1, "an": False})
        n = len(self.bahn.befehle)
        ruf(an=True, erneuern=True)                      # verspätetes Erneuern schaltet nie wieder ein
        self.assertEqual(len(self.bahn.befehle), n)

    def test_ueberholte_fahrbefehle_werden_verworfen(self):
        k = self.neu()["id"]
        def ruf(was, folge, geraet="a", **daten):
            self.assertEqual(self.ruf("POST", f"/api/loks/{k}/{was}", {**daten, "geraet": geraet, "folge": folge})[0], 204)
        arten = lambda: [b.get("tempo", b.get("richtung", b["typ"])) for b in self.bahn.befehle]
        ruf("richtung", 2, richtung=2)
        ruf("tempo", 1, wert=500)                        # altes Tempo nach dem Richtungswechsel
        ruf("halt", 4)
        ruf("tempo", 3, wert=600)                        # altes Tempo nach HALT
        ruf("tempo", 6, wert=700)
        ruf("tempo", 5, wert=800)                        # älteres Tempo nach neuerem
        ruf("halt", 5)                                   # HALT gilt immer
        ruf("tempo", 1, wert=100, geraet="b")            # ein anderes Gerät zählt für sich
        self.assertEqual(arten(), ["zurueck", "lok_nothalt", 700, "lok_nothalt", 100])
        self.bahn.befehle.clear()
        self.assertEqual(self.ruf("POST", "/api/halt", {"geraet": "a", "folge": 20})[0], 204)
        ruf("tempo", 19, wert=300)
        self.assertEqual(arten(), ["halt"])

    def test_zeitfunktion_uebersteht_neustart_des_hubs(self):
        k = self.neu()["id"]
        self.ruf("POST", f"/api/loks/{k}/funktion", {"nr": 2, "an": True})
        self.assertEqual(self.bahn.befehle[-1],
                         {"typ": "lok_funktion", **ZIEL, "nr": 2, "an": True, "hoechstens_s": 4})

    def test_zeitfunktion_und_nachholen_nach_neuverbinden(self):
        k = self.neu()["id"]
        self.ruf("POST", f"/api/loks/{k}/funktion", {"nr": 2, "an": True})
        self.f.fahren.takt()
        self.spaeter(4.1)
        self.assertEqual(self.bahn.befehle[-1], {"typ": "lok_funktion", **ZIEL, "nr": 2, "an": False})
        self.ruf("POST", f"/api/loks/{k}/funktion", {"nr": 1, "an": True})
        self.bahn.verbinden(False)
        self.bahn.befehle.clear()
        self.bahn.verbinden(True)
        self.assertEqual(self.bahn.befehle, [{"typ": "lok_funktion", **ZIEL, "nr": 1, "an": False}])

    def test_fremde_meldungen_unbekannte_und_anlernen(self):
        ice = self.neu(name="ICE", protokoll="mfx", adresse=None)
        lok = {"typ": "lok", "protokoll": "mfx", "adresse": 5, "tempo": 300, "richtung": "vor",
               "funktionen": {"0": True}, "bestaetigt": True}
        self.bahn.melde(lok)
        self.assertEqual(self.f.stand()["zustaende"][str(0x4005)],
                         {"can": 0x4005, "tempo": 300, "richtung": 1, "funktionen": {"0": 1}, "bestaetigt": True})
        self.assertEqual([u["can_id"] for u in self.ruf("GET", "/api/unbekannt")[1]["loks"]], [0x4005])
        status, a = self.ruf("POST", "/api/unbekannt", {"can_id": 0x4005, "lok": ice["id"]})
        self.assertEqual((status, a["lok"]["adresse"]), (200, 5))
        self.assertEqual(self.ruf("GET", "/api/unbekannt")[1]["loks"], [])
        self.bahn.melde({**lok, "protokoll": "mm", "adresse": 24})
        status, a = self.ruf("POST", "/api/unbekannt", {"can_id": 24})
        self.assertEqual((status, a["lok"]["name"]), (200, "MM 24"))

    def test_veralteter_stand_ueberschreibt_nichts(self):
        lok = self.neu()
        status, a = self.ruf("PUT", f"/api/loks/{lok['id']}", {"name": "V 100.2", "stand": lok["stand"]})
        self.assertEqual(status, 200)
        status, b = self.ruf("PUT", f"/api/loks/{lok['id']}", {"name": "anders", "stand": lok["stand"]})
        self.assertEqual((status, b["lok"]["name"], b["lok"]["stand"]), (409, "V 100.2", a["lok"]["stand"]))
        self.assertEqual(self.loks.lies(lok["id"])["konfig"]["name"], "V 100.2")
        self.assertEqual(self.ruf("PUT", f"/api/loks/{lok['id']}", {"name": "x"})[0], 400)

    def test_doppelte_adresse_warnt_und_loeschen_ist_papierkorb(self):
        a = self.neu()
        status, b = self.ruf("POST", "/api/loks", {**LOK, "name": "Zwilling"})
        self.assertIn("V 100", b["warnung"])
        self.assertEqual(self.ruf("DELETE", f"/api/loks/{a['id']}", {})[0], 204)
        self.assertTrue(self.loks.lies(a["id"])["geloescht"])
        self.assertEqual([l["name"] for l in self.f.liste()["loks"]], ["Zwilling"])

    def test_plaetze_favoriten_und_sicherung(self):
        k = self.neu()["id"]
        self.ruf("POST", "/api/plaetze/links", {"lok": k})
        self.ruf("POST", f"/api/loks/{k}/favorit", {"an": True})
        self.ruf("PUT", "/api/einstellungen", {"stopp_bei_trennung": True})
        liste = self.f.liste()
        self.assertEqual((liste["plaetze"], liste["loks"][0]["favorit"]), ({"links": k}, True))
        self.assertGreater(liste["loks"][0]["zuletzt"], 0)
        sicherung = self.ordner / "sicherung"
        sicherung.mkdir()
        self.f.eigen.sichern(sicherung)
        self.ruf("POST", "/api/plaetze/links", {"lok": None})
        self.f.wiederherstellen(sicherung)
        self.assertEqual(self.f.liste()["plaetze"], {"links": k})
        (sicherung / "fahrpult.json").write_text('{"version": 1, "plaetze": []}')
        with self.assertRaises(ValueError):
            self.f.wiederherstellen(sicherung)

    def test_fahrzeit_geht_in_die_lokliste(self):
        k = self.neu()["id"]
        self.bahn.melde({"typ": "lok", **ZIEL, "tempo": 100, "funktionen": {}, "bestaetigt": True})
        for _ in range(12):
            self.spaeter(3)
        self.f.fahren.speichern()
        self.assertEqual(self.loks.lies(k)["laufzeit_s"], 33)
        self.bahn.melde({"typ": "gleisspannung", "ein": False})
        self.spaeter(3)
        self.f.fahren.speichern()
        self.assertEqual(self.loks.lies(k)["laufzeit_s"], 33)

    def test_letztes_geraet_weg(self):
        self.bahn.melde({"typ": "lok", **ZIEL, "tempo": 100, "funktionen": {}, "bestaetigt": True})
        self.ruf("PUT", "/api/einstellungen", {"stopp_bei_trennung": True})
        self.ruf("POST", "/api/da", {"geraet": "ipad"})
        self.f.fahren.takt()
        self.spaeter(4.5)
        self.spaeter(4)
        self.assertEqual(self.bahn.befehle, [])          # noch in der Gnadenfrist
        self.spaeter(2)
        self.assertEqual(self.bahn.befehle, [{"typ": "lok_tempo", **ZIEL, "tempo": 0}])

    def test_nachbarn_und_modul(self):
        self.assertEqual(self.f.liste()["nachbarn"], {"betriebswerk": False, "ms2": False})
        self.nachbarn.add("betriebswerk")
        self.assertTrue(self.f.liste()["nachbarn"]["betriebswerk"])
        m = modul(Kontext("fahrpult", self.ordner / "fahrpult", self.loks, BahnAttrappe()))
        self.assertEqual((m.id, m.braucht_bahn, [s.id for s in m.seiten]), ("fahrpult", True, ["pulte", "links", "rechts"]))
        m.starten()
        m.stoppen()


class Zentrale(Grund):
    """Was die angeschlossene Zentrale kann und meldet, kommt bei den Browsern an."""
    Z21 = {"art": "z21", "name": "Z21 (nachgebaut)", "protokolle": ["mm", "dcc"], "funktion_max": 31,
           "stopp_bestaetigt": True, "railcom": "block", "rueckmelder": True, "ms2": False}

    def anlage(self):
        return self.f.stand()["anlage"]

    def test_faehigkeiten_halt_und_railcom(self):
        self.assertIsNone(self.anlage()["zentrale"], "alter Dienst: gilt als Märklin")
        self.bahn.melde({**LEER, "zentrale": self.Z21, "gleisspannung": True, "angehalten": True,
                         "railcom": [{**ZIEL, "kmh": 40, "zeit": 1.0}]})
        a = self.anlage()
        self.assertEqual((a["zentrale"]["name"], a["angehalten"], a["simulation"]), ("Z21 (nachgebaut)", True, True))
        self.assertEqual(self.f.stand()["railcom"][str(NUMMER)]["kmh"], 40)
        self.bahn.melde({"typ": "gleisspannung", "ein": True, "angehalten": False})
        self.assertFalse(self.anlage()["angehalten"])
        self.bahn.melde({"typ": "railcom", **ZIEL, "kmh": 55, "guete": 90, "zeit": 2.0})
        self.uhr.t += 3
        self.assertEqual(self.f.stand()["railcom"][str(NUMMER)], {"can": NUMMER, "kmh": 55, "guete": 90, "alter": 3.0})
        self.bahn.melde({"typ": "status", "bus": "z21", "ok": False, "text": "weg"})
        self.assertEqual((self.f.stand()["railcom"], self.anlage()["angehalten"]), ({}, False))

    def test_abgelehnter_befehl_nennt_den_grund(self):
        k = self.neu()["id"]
        self.bahn.ablehnen = "Die Zentrale steht im Nothalt – erst „Fahrt frei“."
        self.assertEqual(self.ruf("POST", f"/api/loks/{k}/tempo", {"wert": 100}), (409, {"fehler": self.bahn.ablehnen}))


class MitBahnDienst(Grund):
    def bahn_bauen(self):
        self.dienst = CanDienst("sim", port=0)
        self.dienst.starten()
        self.addCleanup(self.dienst.stoppen)
        bahn = Bahn("fahrpult", port=self.dienst.port)
        self.addCleanup(bahn.schliessen)
        self.assertTrue(warte_bis(lambda: bahn.stand().get("bus", {}).get("ok")))
        return bahn

    def test_vom_browser_bis_zum_gleis_und_zurueck(self):
        k = self.neu()["id"]
        self.assertEqual(self.ruf("POST", f"/api/loks/{k}/tempo", {"wert": 500})[0], 204)
        self.assertTrue(warte_bis(lambda: self.f.fahren.zustaende.get(NUMMER, {}).get("tempo") == 500
                                  and self.f.fahren.zustaende[NUMMER]["bestaetigt"]))
        self.assertEqual(self.ruf("POST", "/api/gleisspannung", {"ein": False}), (200, {"gleisspannung": False}))
        self.assertTrue(warte_bis(lambda: self.f.fahren.anlage["gleisspannung"] is False))
        self.ruf("POST", "/api/gleisspannung", {"ein": True})       # nullt zuerst
        self.assertTrue(warte_bis(lambda: self.f.fahren.zustaende[NUMMER]["tempo"] == 0))
        self.dienst.stoppen()
        self.assertTrue(warte_bis(lambda: not self.f.fahren.anlage["bahn"]))
        self.assertEqual(self.ruf("POST", f"/api/loks/{k}/tempo", {"wert": 1})[0], 503)


if __name__ == "__main__":
    unittest.main()
