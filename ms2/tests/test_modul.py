"""Das Modul unter /ms2/: Schnittstelle, Sichern und Schreiben über den echten Bahn-Dienst der Suite mit einer
simulierten MS2 am Bus, Verlust der Zusage und des Dienstes, Datenordner der alten Fassung."""
import http.client
import io
import json
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import unittest
from pathlib import Path

from gemeinsam import web
from gemeinsam.bahn import Bahn
from gemeinsam.modul import Kontext
from hub.can import bus as can
from hub.can.dienst import CanDienst

from ms2suite.bus import BahnBus, Verloren
from ms2suite.can import Rahmen, rahmen
from ms2suite.modul import modul
from ms2suite.simulation import UID, SimAnlage, schein_firmware

ALT = "f13699c1f5a5"                        # letzter Stand mit eigenem Webserver
REPO = Path(__file__).resolve().parents[1]
ZEITEN = dict(suchen=0.3, warten=1, luecke=0.5, pause=0)
FLASH = dict(suchen=0.3, pause=0, warten=1)


def warte_bis(bedingung, zeit=8.0):
    ende = time.monotonic() + zeit
    while time.monotonic() < ende:
        if bedingung():
            return True
        time.sleep(0.01)
    return bool(bedingung())


def freier_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Anlage(can.Bus):
    """Die simulierte MS2 samt Gleisbox als Bus des Bahn-Dienstes."""
    simulation = True
    name = "simulation"

    def __init__(self, sim: SimAnlage):
        self.sim = sim

    def senden(self, r):
        self.sim.senden(Rahmen(r.can_id, r.daten))

    def empfangen(self, zeit):
        r = self.sim.empfangen(zeit)
        return r and can.Rahmen(r.can_id, r.daten)


class ModulTest(unittest.TestCase):
    def ordner(self) -> Path:
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        return Path(t.name)

    def dienst(self, sim: SimAnlage) -> CanDienst:
        d = CanDienst("sim", port=freier_port())
        d.kern.bus = d.kern.waechter.bus = Anlage(sim)
        d.starten()
        self.addCleanup(lambda: d.server and d.stoppen())
        return d

    def bahn(self, port, name="ms2", warten=True) -> Bahn:
        b = Bahn(name, port=port, wiederholen=0.05)
        self.addCleanup(b.schliessen)
        if warten:
            self.assertTrue(warte_bis(lambda: b.stand().get("bus", {}).get("ok")))
        return b

    def start(self, sim: SimAnlage | None = None, *, daten=None, ohne_dienst=False, **optionen):
        self.sim = sim or SimAnlage()
        self.daten = daten or self.ordner()
        self.can = None if ohne_dienst or optionen.get("simulation") else self.dienst(self.sim)
        self.verbindung = self.bahn(self.can.port if self.can else freier_port(), warten=bool(self.can))
        (self.daten / "firmware").mkdir(exist_ok=True)
        (self.daten / "firmware" / "051-ms2.bin").write_bytes(schein_firmware())
        self.modul = modul(Kontext("ms2", self.daten, None, self.verbindung, optionen))
        self.suite = self.modul.auftraege
        if not self.suite.simulation:
            self.suite.zeiten, self.suite.flash_zeiten = ZEITEN, FLASH
        wurzel = web.App("hub", "Hub")
        wurzel.einhaengen("ms2", self.modul.app)
        s = web.erzeugen(wurzel)
        self.addCleanup(s.server_close)
        self.addCleanup(s.shutdown)
        self.addCleanup(self.fertig_werden)          # läuft vor dem Schließen des Dienstes
        threading.Thread(target=s.serve_forever, args=(0.02,), daemon=True).start()
        self.port = s.server_port

    def fertig_werden(self):
        warte_bis(lambda: not (self.suite.auftrag or {}).get("laeuft"), 20)

    def roh(self, methode, pfad, koerper=None, kopf=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        c.request(methode, pfad, koerper, kopf or {})
        r = c.getresponse()
        inhalt = r.read()
        c.close()
        return r, inhalt

    def ruf(self, pfad, d=None):
        kopf = {} if d is None else {"Content-Type": "application/json"}
        r, inhalt = self.roh("GET" if d is None else "POST", "/ms2" + pfad, None if d is None else json.dumps(d), kopf)
        return r.status, inhalt

    def fertig(self):
        self.assertTrue(warte_bis(lambda: not json.loads(self.ruf("/api/stand")[1])["auftrag"]["laeuft"], 30))
        return json.loads(self.ruf("/api/stand")[1])

    def sichern(self, **d):
        self.assertEqual(self.ruf("/api/sichern", {"gleis_an": True, **d})[0], 202)


class Routen(ModulTest):
    def test_seite_unter_dem_vorsatz_mit_relativen_adressen(self):
        self.start()
        r, _ = self.roh("GET", "/ms2")
        self.assertEqual((r.status, r.getheader("Location")), (302, "/ms2/"))
        r, seite = self.roh("GET", "/ms2/")
        self.assertEqual((r.status, r.getheader("Content-Type")), (200, "text/html; charset=utf-8"))
        self.assertIn(b"modul:'ms2'", seite)
        self.assertIn(b"e.origin!==location.origin", seite)
        for absolut in (b"'/api", b"`/api", b"X-MS2-Suite"):
            self.assertNotIn(absolut, seite)
        self.assertEqual(json.loads(self.ruf("/api/firmware")[1])[0]["datei"], "051-ms2.bin")
        self.assertTrue(self.modul.braucht_bahn)

    def test_schutz_und_fehlende_dinge(self):
        self.start()
        self.assertEqual(self.roh("POST", "/ms2/api/sichern", '{"gleis_an": true}')[0].status, 415)
        fremd = {"Content-Type": "application/json", "Origin": "http://boese.example"}
        self.assertEqual(self.roh("POST", "/ms2/api/sichern", '{"gleis_an": true}', fremd)[0].status, 403)
        self.assertEqual(self.ruf("/api/sichern", {})[0], 400)
        self.assertEqual(self.ruf("/api/sichern", [1])[0], 400)
        self.assertEqual(self.ruf("/api/sichern", {"x": "y" * 5000})[0], 413)
        self.assertEqual(self.ruf("/api/update/probe", {"datei": "051-ms2.bin"})[0], 403, "Update ist ab Werk aus")
        self.assertEqual(self.ruf("/api/update/schreiben", {"uid": f"{UID:08X}"})[0], 403)
        for p in ("/api/sicherungen/..%2f..%2fetc", "/api/vergleich", "/nix", "/api/sicherungen/x.zip"):
            self.assertEqual(self.ruf(p)[0], 404, p)
        self.assertEqual(self.sim.gesendet, [])

    def test_beschaeftigt_nur_beim_schreiben(self):
        self.start(ohne_dienst=True)
        self.assertEqual((self.modul.name, self.modul.symbol, self.modul.seiten[0].symbol), ("MS2", "ms2", "ms2"))
        self.assertIsNone(self.modul.beschaeftigt())
        for art, laeuft, erwartet in (("sichern", True, False), ("probe", True, False), ("schreiben", True, True),
                                      ("schreiben", False, False)):
            self.suite.auftrag = {"art": art, "laeuft": laeuft, "log": []}
            self.assertEqual(self.modul.beschaeftigt() is not None, erwartet, (art, laeuft))
        self.suite.auftrag = None

    def test_simulation_braucht_keinen_bahn_dienst(self):
        self.start(simulation="1", ohne_dienst=True)
        self.assertFalse(self.modul.braucht_bahn)
        self.sichern()
        a = self.fertig()
        self.assertTrue(a["auftrag"]["ok"], a["auftrag"])
        self.assertTrue(a["simulation"] and a["update_erlaubt"])
        self.assertTrue(list((self.daten / "simulation" / "sicherungen").iterdir()))


class UeberDenBahnDienst(ModulTest):
    def test_sichern_ansehen_herunterladen_und_bus_wieder_frei(self):
        self.start()
        self.sichern()
        a = self.fertig()
        self.assertTrue(a["auftrag"]["ok"], a["auftrag"])
        k = a["sicherungen"][0]["kennung"]
        self.assertEqual(len(json.loads(self.ruf(f"/api/sicherungen/{k}")[1])["loks"]), 6)
        r, zip_ = self.roh("GET", f"/ms2/api/sicherungen/{k}.zip")
        self.assertEqual((zip_[:2], r.getheader("Content-Disposition")), (b"PK", f'attachment; filename="MS2-{k}.zip"'))
        self.assertEqual(json.loads(self.ruf(f"/api/vergleich?alt={k}&neu={k}")[1])["geaendert"], [])
        self.assertEqual({r.befehl for r in self.sim.gesendet}, {0x18, 0x20})
        self.assertIsNone(self.can.kern.exklusiv, "freigegeben")

    def test_bus_schon_belegt(self):
        self.start()
        anderer = self.bahn(self.can.port, "anderer")
        anderer.befehl({"typ": "exklusiv", "profil": "ms2-lesen", "grund": "Test", "sekunden": 20}, warten=2)
        self.sichern()
        a = self.fertig()
        self.assertIn("belegt", a["auftrag"]["fehler"])
        self.assertEqual(self.sim.gesendet, [])
        self.assertIsNotNone(self.can.kern.exklusiv, "die fremde Zusage bleibt")

    def test_ohne_bahn_dienst(self):
        self.start(ohne_dienst=True)
        self.sichern()
        a = self.fertig()
        self.assertFalse(a["auftrag"]["ok"])
        self.assertIn("Bahn-Dienst", a["auftrag"]["fehler"])
        self.assertEqual(a["sicherungen"], [])

    def mitten_drin(self, sim=None):
        self.start(sim or SimAnlage(tempo=0.01))
        self.sichern()
        self.assertTrue(warte_bis(lambda: self.sim.lesungen >= 1))

    def test_zusage_verloren_waehrend_der_sicherung(self):
        self.mitten_drin()
        with self.can.kern.sperre:
            self.can.kern._freigeben()           # wie nach Ablauf der Zeit
        a = self.fertig()
        self.assertFalse(a["auftrag"]["ok"])
        self.assertIn("nicht mehr für sich allein", a["auftrag"]["fehler"])
        self.assertIn("nichts abgelegt", a["auftrag"]["fehler"])
        self.assertEqual(a["sicherungen"], [])
        self.assertIsNone(self.can.kern.exklusiv, "nicht still neu belegt")

    def test_bahn_dienst_weg_waehrend_der_sicherung(self):
        self.mitten_drin()
        self.can.stoppen()
        a = self.fertig()
        self.assertIn("Bahn-Dienst ist abgebrochen", a["auftrag"]["fehler"])
        self.assertEqual(a["sicherungen"], [])

    def test_zusage_wird_erneuert(self):
        self.start()
        bus = BahnBus(self.verbindung, "liste", sekunden=0.6, erneuern=0.1)
        time.sleep(1.5)
        bus.senden(rahmen(0x18, b""))
        self.assertIsNotNone(self.can.kern.exklusiv)
        self.assertIsNotNone(bus.empfangen(2))
        bus.schliessen()
        self.assertIsNone(self.can.kern.exklusiv)

    def test_ohne_zusage_geht_nichts_hinaus(self):
        self.start()
        bus = BahnBus(self.verbindung, "liste")
        self.addCleanup(bus.schliessen)
        with self.assertRaises(Verloren):
            bus.senden(rahmen(0x1B, b""))       # im Profil ms2-lesen nicht erlaubt: der Dienst lehnt ab
        self.assertEqual(self.sim.gesendet, [])

    def test_update_nach_probe(self):
        self.start(SimAnlage(bootloader=True), update_erlauben="1")
        uid = f"{UID:08X}"
        self.assertEqual(self.ruf("/api/update/schreiben", {"uid": uid, "ohne_sicherung": True})[0], 409)
        self.assertEqual(self.ruf("/api/update/probe", {"datei": "../051-ms2.bin"})[0], 404)
        self.ruf("/api/update/probe", {"datei": "051-ms2.bin"})
        self.assertEqual(self.fertig()["probe"]["uid"], uid)
        self.assertEqual(self.ruf("/api/update/schreiben", {"uid": "00000000", "ohne_sicherung": True})[0], 400)
        self.assertEqual(self.ruf("/api/update/schreiben", {"uid": uid})[0], 409, "ohne Sicherung nur ausdrücklich")
        self.assertEqual(self.sim.flash, {})
        self.assertEqual(self.ruf("/api/update/schreiben", {"uid": uid, "ohne_sicherung": True})[0], 202)
        a = self.fertig()
        self.assertTrue(a["auftrag"]["ok"], a["auftrag"])
        self.assertIsNone(a["probe"], "jedes Schreiben braucht eine neue Probe")
        self.assertEqual(len(self.sim.flash), 6)
        self.assertEqual({r.befehl for r in self.sim.gesendet}, {0x1B})
        self.assertIsNone(self.can.kern.exklusiv)

    def test_getauschte_datei_nach_der_probe(self):
        self.start(SimAnlage(bootloader=True), update_erlauben="1")
        self.ruf("/api/update/probe", {"datei": "051-ms2.bin"})
        self.fertig()
        (self.daten / "firmware" / "051-ms2.bin").write_bytes(schein_firmware() + b"x")
        self.assertEqual(self.ruf("/api/update/schreiben", {"uid": f"{UID:08X}", "ohne_sicherung": True})[0], 409)
        self.assertEqual(self.sim.flash, {})

    def test_zusage_verloren_beim_schreiben(self):
        self.start(SimAnlage(bootloader=True), update_erlauben="1")
        self.ruf("/api/update/probe", {"datei": "051-ms2.bin"})
        self.fertig()
        self.suite.flash_zeiten = dict(FLASH, pause=0.005)
        self.assertEqual(self.ruf("/api/update/schreiben", {"uid": f"{UID:08X}", "ohne_sicherung": True})[0], 202)
        self.assertTrue(warte_bis(lambda: len(self.sim.flash) >= 1))
        with self.can.kern.sperre:
            self.can.kern._freigeben()
        a = self.fertig()
        self.assertFalse(a["auftrag"]["ok"])
        self.assertIn("bleibt im Bootloader", a["auftrag"]["fehler"])
        self.assertLess(len(self.sim.flash), 6)

    def test_fehler_legt_nichts_ab(self):
        self.start(SimAnlage(verfaelschen=True))
        self.sichern()
        a = self.fertig()
        self.assertIn("Prüfsumme", a["auftrag"]["fehler"])
        self.assertEqual(a["sicherungen"], [])


class Daten(ModulTest):
    def test_sichern_und_wiederherstellen(self):
        self.start()
        self.sichern()
        self.fertig()
        ziel = self.ordner()
        self.modul.sichern(ziel)
        self.assertEqual([p.name for p in ziel.iterdir()], ["sicherungen"])
        k = next((ziel / "sicherungen").iterdir()).name
        shutil.rmtree(self.daten / "sicherungen")
        self.modul.wiederherstellen(ziel)
        self.assertEqual(self.suite.archiv.alle()[0]["kennung"], k)
        self.assertTrue(self.suite.archiv.alle()[0]["unversehrt"])
        fremd = self.ordner()
        (fremd / "anlagen").mkdir()
        with self.assertRaises(ValueError):
            self.modul.wiederherstellen(fremd)

    def test_datenordner_der_alten_fassung(self):
        if shutil.which("git") is None or subprocess.run(
                ["git", "-C", str(REPO), "cat-file", "-e", f"{ALT}:ms2suite/web.py"], capture_output=True).returncode:
            self.skipTest("die alte Fassung ist nicht im Git-Verlauf")
        tmp, port = self.ordner(), freier_port()
        paket = subprocess.run(["git", "-C", str(REPO), "archive", ALT, "ms2suite"], capture_output=True, check=True).stdout
        with tarfile.open(fileobj=io.BytesIO(paket)) as t:
            t.extractall(tmp / "alt", filter="data")
        p = subprocess.Popen([sys.executable, "-B", "-m", "ms2suite", "web", "--simulation", "--daten", str(tmp / "daten"),
                              "--port", str(port)], cwd=tmp / "alt", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        def alt(pfad, koerper=None):
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            c.request("POST" if koerper else "GET", pfad, koerper, {"X-MS2-Suite": "1"})
            return json.loads(c.getresponse().read())

        def bereit():
            try:
                return alt("/api/stand")
            except OSError:
                return None
        try:
            self.assertTrue(warte_bis(bereit))
            alt("/api/sichern", '{"gleis_an": true}')
            self.assertTrue(warte_bis(lambda: not alt("/api/stand")["auftrag"]["laeuft"], 30))
            vorher = alt("/api/stand")["sicherungen"]
        finally:
            p.terminate()
            p.wait(10)
        daten = self.ordner()
        shutil.copytree(tmp / "daten" / "simulation" / "sicherungen", daten / "sicherungen")   # Aufbau wie bei echten
        self.start(daten=daten)
        self.assertEqual(json.loads(self.ruf("/api/stand")[1])["sicherungen"], vorher)
        k = vorher[0]["kennung"]
        self.assertEqual(len(json.loads(self.ruf(f"/api/sicherungen/{k}")[1])["loks"]), 6)


if __name__ == "__main__":
    unittest.main()
