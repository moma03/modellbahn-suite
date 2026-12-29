"""Die Schnittstelle des Moduls unter /stellwerk/: Seiten, Spurplan, Befehle, Ereignisse, Verlust des Bahn-Dienstes."""
import gzip
import http.client
import json
import os
import queue
import socket
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from hub.can import bus as can
from stellwerk import ablage, protokoll

from .hilfe import Dienst, Haengt, freier_port, warte_bis

PLAN = {"name": "Test", "raster": {"spalten": 4, "zeilen": 2}, "felder": [], "elemente": {}}
V = "/stellwerk"


class Ereignisse:
    """Liest den Server-Sent-Events-Strom in einem eigenen Faden mit."""

    def __init__(self, port):
        self.q = queue.Queue()
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=5)
        self.sock.sendall(b"GET /stellwerk/api/ereignisse HTTP/1.1\r\nHost: test\r\nAccept: text/event-stream\r\n\r\n")
        threading.Thread(target=self._lesen, daemon=True).start()

    def _lesen(self):
        puffer = b""
        try:
            while True:
                daten = self.sock.recv(4096)
                if not daten:
                    return
                puffer += daten
                while b"\n\n" in puffer:
                    block, puffer = puffer.split(b"\n\n", 1)
                    for zeile in block.split(b"\n"):
                        if zeile.startswith(b"data: "):
                            self.q.put(json.loads(zeile[6:]))
        except OSError:
            return

    def naechste(self, typ, zeit=3):
        while True:
            m = self.q.get(timeout=zeit)
            if m["typ"] == typ:
                return m

    def schliessen(self):
        self.sock.close()


class ServerTest(unittest.TestCase):
    optionen: dict = {}
    nur_lesen = False

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        web = Path(self.tmp.name, "web")
        web.mkdir()
        (web / "Stelltisch.html").write_text("<!doctype html><title>Stelltisch</title>" + "x" * 2000)
        (web / "Stelltisch-Editor.html").write_text("<!doctype html><title>Editor</title>")
        self.web = web
        self.vorbereiten(web)
        self.daten = Path(self.tmp.name, "daten")
        self.jetzt = 1_800_000_000.0                 # die Uhr der Ablage; Tests stellen sie vor
        self.dienst = self.baue_dienst()
        self.server = Haengt(self.daten, web, self.dienst.port if self.dienst else freier_port(),
                             uhr=lambda: self.jetzt, **self.optionen)
        self.port = self.server.port
        self.betrieb = self.server.betrieb
        if self.dienst:
            self.warte_auf_bus()

    def warte_auf_bus(self):
        self.assertTrue(warte_bis(lambda: self.betrieb.zustand.bus.get("ok")), "der Bahn-Dienst meldet den Bus")

    def vorbereiten(self, web):
        """Haken für Unterklassen: weitere Dateien im Webordner anlegen, bevor der Server startet."""

    def baue_dienst(self):
        return Dienst(nur_lesen=self.nur_lesen)

    def tearDown(self):
        self.server.stoppen()
        if self.dienst:
            self.dienst.stoppen()
        self.tmp.cleanup()

    def anfrage(self, methode, pfad, koerper=None, kopf=None, roh_kopf=False):
        """Wie die Seiten: schreibende Aufrufe mit X-Suite, JSON mit Content-Type (roh_kopf=True: nichts dazu)."""
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        daten = json.dumps(koerper).encode() if koerper is not None and not isinstance(koerper, bytes) else koerper
        kopf = dict(kopf or {})
        if methode not in ("GET", "HEAD") and not roh_kopf:
            kopf.setdefault("X-Suite", "1")
            if not isinstance(koerper, bytes):
                kopf.setdefault("Content-Type", "application/json")
        c.request(methode, V + pfad, body=daten, headers=kopf)
        r = c.getresponse()
        roh = r.read()
        c.close()
        return r, roh

    def json(self, methode, pfad, koerper=None):
        r, roh = self.anfrage(methode, pfad, koerper)
        return r.status, json.loads(roh)


class BefehlPruefen(unittest.TestCase):
    def test_nur_bekannte_felder_und_grenzen(self):
        self.assertEqual(protokoll.pruefe_befehl({"typ": "zubehoer", "protokoll": "mm", "adresse": 1, "stellung": 1, "x": 2}),
                         {"typ": "zubehoer", "protokoll": "mm", "adresse": 1, "stellung": 1, "schaltzeit_ms": 200})
        for falsch in (None, {}, {"typ": "zubehoer", "protokoll": "mm", "adresse": 0, "stellung": 1},
                       {"typ": "zubehoer", "protokoll": "mm", "adresse": True, "stellung": 1},
                       {"typ": "zubehoer", "protokoll": "sx", "adresse": 1, "stellung": 1},
                       {"typ": "gleisspannung", "ein": 1}, {"typ": "rahmen"}):
            with self.assertRaises(ValueError, msg=repr(falsch)):
                protokoll.pruefe_befehl(falsch)


class Seiten(ServerTest):
    def test_seiten_und_gzip(self):
        r, roh = self.anfrage("GET", "/")
        self.assertEqual(r.status, 200)
        self.assertIn(b"<title>Stelltisch", roh)
        r, roh = self.anfrage("GET", "/Stelltisch.html", kopf={"Accept-Encoding": "gzip"})
        self.assertEqual(r.getheader("Content-Encoding"), "gzip")
        self.assertIn(b"<title>Stelltisch", gzip.decompress(roh))
        self.assertEqual(self.anfrage("GET", "/Stelltisch-Editor.html")[0].status, 200)
        self.assertEqual(self.anfrage("GET", "/geheim")[0].status, 404)

    def test_info(self):
        status, info = self.json("GET", "/api/info")
        self.assertEqual((status, info["name"], info["spurplan"]), (200, "stellwerk", False))
        self.assertEqual(info["anbindung"]["art"], "gateway")
        self.assertEqual(self.anfrage("GET", "/api/nix")[0].status, 404)


class Spurplan(ServerTest):
    def test_speichern_laden_und_ereignis(self):
        self.assertEqual(self.json("GET", "/api/spurplan")[0], 404)
        self.assertEqual(self.json("PUT", "/api/spurplan", {"name": "kaputt"})[0], 400)
        self.assertEqual(self.anfrage("PUT", "/api/spurplan", b"{nein", {"Content-Type": "application/json"})[0].status, 400)
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            editor_datei = {"format": "stellwerk-editor", "version": 1, "editor": {}, "spurplan": PLAN}
            self.assertEqual(self.json("PUT", "/api/spurplan", editor_datei), (200, {"ok": True}))
            self.assertEqual(ev.naechste("spurplan")["name"], "Test")
        finally:
            ev.schliessen()
        self.assertEqual(self.json("GET", "/api/spurplan"), (200, editor_datei))
        self.assertTrue(self.json("GET", "/api/info")[1]["spurplan"])


class Einstellungen(ServerTest):
    def test_fuer_alle_tablets_gleich(self):
        self.assertEqual(self.json("GET", "/api/einstellungen"), (200, {}))
        self.assertEqual(self.json("PUT", "/api/einstellungen", [1, 2])[0], 400)
        self.assertEqual(self.json("PUT", "/api/einstellungen", {"tief": {"x": 1}})[0], 400)
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            werte = {"sperreOhneGleisspannung": True, "zeitAufloesung": 10}
            self.assertEqual(self.json("PUT", "/api/einstellungen", werte), (200, {"ok": True}))
            self.assertEqual(ev.naechste("einstellungen")["werte"], werte)
        finally:
            ev.schliessen()
        self.assertEqual(self.json("GET", "/api/einstellungen"), (200, werte))
        self.assertTrue((self.daten / "einstellungen.json").exists(), "überlebt einen Neustart")


class BeschaedigteDateien(ServerTest):
    """Eine wackelnde Speicherkarte lieferte Dateien mit gekippten Bits – das darf nichts blockieren."""

    def test_einstellungen_kaputt_gibt_grundeinstellungen(self):
        (self.daten / "einstellungen.json").write_bytes(bytes(b | 0x88 for b in b'{"zeitfenster": 5}'))
        self.assertEqual(self.json("GET", "/api/einstellungen"), (200, {}))

    def test_spurplan_kaputt_gibt_klare_meldung(self):
        (self.daten / "anlagen" / "a1" / "spurplan.json").write_bytes(bytes(b | 0x88 for b in json.dumps(PLAN).encode()))
        status, antwort = self.json("GET", "/api/spurplan")
        self.assertEqual(status, 500)
        self.assertIn("nicht lesbar", antwort["fehler"])


class ZustandSchreiben(unittest.TestCase):
    def test_haengende_karte_blockiert_weder_meldungen_noch_stand(self):
        from stellwerk import zustand as S
        frei, aufrufe, original = threading.Event(), [], S.schreibe_atomar

        def haengt(pfad, daten):
            aufrufe.append(json.loads(daten))
            frei.wait(5)
            original(pfad, daten)

        with tempfile.TemporaryDirectory() as tmp:
            S.schreibe_atomar = haengt
            try:
                z = S.Zustand(Path(tmp, "zustand.json"))
                z.uebernehmen({"typ": "zubehoer", "protokoll": "mm", "adresse": 1, "stellung": 1})
                self.assertTrue(warte_bis(lambda: aufrufe))           # der Schreiber hängt jetzt
                for stellung in (0, 1, 0):
                    z.uebernehmen({"typ": "zubehoer", "protokoll": "mm", "adresse": 2, "stellung": stellung})
                self.assertEqual(z.stand()["zubehoer"][1]["stellung"], 0, "Stand antwortet, obwohl die Karte hängt")
                frei.set()
                datei = Path(tmp, "zustand.json")
                self.assertTrue(warte_bis(lambda: datei.exists() and json.loads(datei.read_text())["zubehoer"] == {"mm:1": 1, "mm:2": 0}))
                self.assertLessEqual(len(aufrufe), 2, "Zwischenstände werden übersprungen")
            finally:
                S.schreibe_atomar = original


class GrosseSicherung(ServerTest):
    """Die Grenze der Komplettsicherung (64 MB) gilt für die Ordner des Hubs nicht."""

    def fuellen(self):
        self.assertEqual(self.json("PUT", "/api/spurplan", PLAN)[0], 200)
        (self.daten / "anlagen" / "a1" / "versionen").mkdir(exist_ok=True)
        (self.daten / "anlagen" / "a1" / "versionen" / "gross.bin").write_bytes(os.urandom(5000))

    def bild(self):
        return {p.relative_to(self.daten).as_posix(): p.read_bytes() for p in sorted(self.daten.rglob("*"))
                if p.is_file() and p.name != "zustand.json"}

    def test_wiederherstellen_ohne_groessengrenze_und_download_wird_abgelehnt(self):
        self.fuellen()
        ziel = Path(self.tmp.name, "kopie")
        self.server.modul.sichern(ziel)
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Anders"})
        with mock.patch.object(ablage, "MAX_KOMPLETT", 1000):
            status, antwort = self.json("GET", "/api/komplett")
            self.assertEqual(status, 413)
            self.assertIn("Sicherung des Hubs", antwort["fehler"])
            self.server.modul.wiederherstellen(ziel)
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Test")
        self.assertEqual((self.daten / "anlagen" / "a1" / "versionen" / "gross.bin").stat().st_size, 5000)

    def test_fehler_beim_tauschen_laesst_alles_wie_es_war(self):
        self.fuellen()
        self.json("PUT", "/api/einstellungen", {"zeitfenster": 4})
        ziel = Path(self.tmp.name, "kopie")
        self.server.modul.sichern(ziel)
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Anders"})
        self.json("PUT", "/api/einstellungen", {"zeitfenster": 9})
        vorher, echt = self.bild(), ablage.schreibe_atomar

        def kaputt(pfad, daten):
            if pfad == self.daten / "einstellungen.json" and b"4" in daten:
                raise OSError("Karte voll")
            echt(pfad, daten)
        with mock.patch.object(ablage, "schreibe_atomar", kaputt), self.assertRaises(ValueError):
            self.server.modul.wiederherstellen(ziel)
        self.assertEqual(self.bild(), vorher)
        (ziel / "anlagen" / "a1" / "spurplan.json").write_text("{kaputt")
        with self.assertRaises(ValueError):
            self.server.modul.wiederherstellen(ziel)
        self.assertEqual(self.bild(), vorher)


class Befehle(ServerTest):
    def test_befehl_geht_auf_den_bus_und_an_alle_browser(self):
        a, b = Ereignisse(self.port), Ereignisse(self.port)
        try:
            self.assertIs(a.naechste("stand")["verbindung"]["bus"]["ok"], True)
            b.naechste("stand")
            status, antwort = self.json("POST", "/api/befehl",
                                        {"typ": "zubehoer", "protokoll": "mm", "adresse": 7, "stellung": 0, "schaltzeit_ms": 10})
            self.assertEqual((status, antwort), (200, {"ok": True}))
            for ev in (a, b):
                m = ev.naechste("zubehoer")
                self.assertEqual((m["protokoll"], m["adresse"], m["stellung"]), ("mm", 7, 0))
            self.assertTrue(warte_bis(lambda: [r.text() for r in self.dienst.sim.gesendet][:1] == ["00164711#000030060001"]))
            # die MS2 stellt die Weiche zurück → alle Browser erfahren es
            self.dienst.sim.fremd(can.zubehoer("mm", 7, 1, True))
            m = a.naechste("zubehoer")
            self.assertEqual((m["stellung"], m["quelle"]), (1, "bus"))
            self.assertEqual(b.naechste("zubehoer")["stellung"], 1)
        finally:
            a.schliessen()
            b.schliessen()
        # Zustand überlebt den Neustart
        datei = self.daten / "zustand.json"
        self.assertTrue(warte_bis(lambda: datei.exists() and json.loads(datei.read_text()).get("zubehoer") == {"mm:7": 1}))
        self.assertEqual(self.json("GET", "/api/stand")[1]["zubehoer"], [{"protokoll": "mm", "adresse": 7, "stellung": 1}])

    def test_falsche_befehle(self):
        self.assertEqual(self.json("POST", "/api/befehl", {"typ": "zubehoer", "protokoll": "mm", "adresse": 1})[0], 400)
        self.assertEqual(self.json("POST", "/api/befehl", {"typ": "lok", "adresse": 3})[0], 400)
        self.assertEqual(self.json("POST", "/api/nix", {})[0], 404)

    def test_gleisspannung(self):
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            self.assertEqual(self.json("POST", "/api/befehl", {"typ": "gleisspannung", "ein": False})[0], 200)
            self.assertIs(ev.naechste("gleisspannung")["ein"], False)
        finally:
            ev.schliessen()

    def test_unbestaetigte_gleisspannung_wird_nicht_geraten(self):
        self.dienst.sim.stumm = True
        status, antwort = self.json("POST", "/api/befehl", {"typ": "gleisspannung", "ein": False})
        self.assertEqual(status, 503)
        self.assertIn("Keine Antwort", antwort["fehler"])
        self.assertIsNot(self.json("GET", "/api/stand")[1]["gleisspannung"], False)

    def test_bus_belegt_wird_abgelehnt(self):
        from gemeinsam.bahn import Bahn
        fremd = Bahn("ms2", port=self.dienst.port, wiederholen=0.05)
        self.addCleanup(fremd.schliessen)
        self.assertTrue(warte_bis(lambda: fremd.verbunden))
        fremd.befehl({"typ": "exklusiv", "profil": "ms2-lesen", "grund": "Sicherung", "sekunden": 10}, warten=2)
        status, antwort = self.json("POST", "/api/befehl", {"typ": "zubehoer", "protokoll": "mm", "adresse": 1, "stellung": 1})
        self.assertEqual(status, 503)
        self.assertIn("belegt", antwort["fehler"])
        self.assertEqual(self.json("GET", "/api/stand")[1]["zubehoer"], [])


class BusBelegt(ServerTest):
    def test_sperrt_wie_ohne_verbindung_und_gibt_wieder_frei(self):
        from gemeinsam.bahn import Bahn
        fremd = Bahn("ms2", port=self.dienst.port, wiederholen=0.05)
        self.addCleanup(fremd.schliessen)
        self.assertTrue(warte_bis(lambda: fremd.verbunden))
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            fremd.befehl({"typ": "exklusiv", "profil": "ms2-lesen", "grund": "Sicherung", "sekunden": 20}, warten=2)
            self.assertEqual(ev.naechste("verbindung")["belegt"], "Sicherung")
            self.assertEqual(self.betrieb.anlage_bereit(), (False, "Bus belegt: Sicherung"))
            self.assertEqual(self.json("GET", "/api/info")[1]["belegt"], "Sicherung")
            fremd.befehl({"typ": "exklusiv", "sekunden": 0}, warten=2)
            self.assertIsNone(ev.naechste("stand")["verbindung"]["belegt"], "mit dem Stand wieder frei")
            self.assertEqual(self.betrieb.anlage_bereit(), (True, ""))
        finally:
            ev.schliessen()


class NurLesend(ServerTest):
    nur_lesen = True

    def test_stellbefehle_gesperrt_meldungen_kommen_an(self):
        self.assertTrue(warte_bis(lambda: self.betrieb.zustand.bus.get("nur_lesen")))
        status, antwort = self.json("POST", "/api/befehl", {"typ": "zubehoer", "protokoll": "mm", "adresse": 1, "stellung": 1})
        self.assertEqual(status, 503)
        self.assertIn("liest nur mit", antwort["fehler"])
        ev = Ereignisse(self.port)
        try:
            self.assertTrue(ev.naechste("stand")["verbindung"]["bus"]["nur_lesen"])
            self.dienst.sim.fremd(can.zubehoer("mm", 1, 0, True))
            self.assertEqual(ev.naechste("zubehoer")["stellung"], 0)
        finally:
            ev.schliessen()
        self.assertEqual(self.dienst.sim.gesendet, [])


class OhneBahnDienst(ServerTest):
    def baue_dienst(self):
        return None

    def test_befehl_ohne_bahn_dienst_gibt_503(self):
        status, antwort = self.json("POST", "/api/befehl", {"typ": "zubehoer", "protokoll": "mm", "adresse": 1, "stellung": 1})
        self.assertEqual(status, 503)
        self.assertIn("nicht verbunden", antwort["fehler"])
        self.assertEqual(self.json("GET", "/api/stand")[1]["zubehoer"], [])
        self.assertEqual(self.betrieb.anlage_bereit()[0], False)

    def test_start_zustand_der_ereignisse(self):
        ev = Ereignisse(self.port)
        try:
            m = ev.q.get(timeout=3)
            self.assertEqual(m["typ"], "stand")
            self.assertFalse(m["verbindung"]["anbindung"]["verbunden"])
            self.assertFalse(m["verbindung"]["melder"]["verbunden"])
            self.assertEqual((m["zubehoer"], m["gleisspannung"], m["melder"]), ([], None, []))
        finally:
            ev.schliessen()


class VerlustDesBahnDienstes(ServerTest):
    M = "E1:2A:7C:04:9B:33"

    def test_verlust_macht_melder_unbekannt_und_sperrt_positionen_bleiben(self):
        from gemeinsam.bahn import Bahn
        melder = Bahn("melder", port=self.dienst.port, wiederholen=0.05)
        self.addCleanup(melder.schliessen)
        self.assertTrue(warte_bis(lambda: melder.verbunden))
        # wie der Melder-Prozess: sein „hallo“ trägt die Rolle „melder“
        melder.befehl({"typ": "melder", "adresse": self.M, "kanal": 1, "belegt": False}, warten=2)
        self.json("POST", "/api/befehl", {"typ": "zubehoer", "protokoll": "mm", "adresse": 3, "stellung": 1})
        self.assertTrue(warte_bis(lambda: self.betrieb.zustand.melder.get(self.M, {}).get("belegt") == [False]))
        ev = Ereignisse(self.port)
        try:
            self.assertEqual(ev.q.get(timeout=3)["typ"], "stand", "der Strom beginnt mit dem Stand")
            self.dienst.stoppen()
            v = melder_frei = None
            while v is None or melder_frei is None:            # Reihenfolge beliebig
                m = ev.q.get(timeout=3)
                if m["typ"] == "verbindung" and not m["anbindung"]["verbunden"]:
                    v = m
                if m["typ"] == "melder":
                    melder_frei = m
            self.assertIsNone(v["bus"]["ok"])
            self.assertIsNone(melder_frei["belegt"], "unbekannt gilt als besetzt")
        finally:
            ev.schliessen()
        stand = self.json("GET", "/api/stand")[1]
        self.assertEqual(stand["melder"][0]["belegt"], [None])
        self.assertEqual(stand["zubehoer"], [{"protokoll": "mm", "adresse": 3, "stellung": 1}], "wie bisher gemerkt")
        self.assertEqual(self.json("POST", "/api/befehl", {"typ": "gleisspannung", "ein": True})[0], 503)
        # kommt der Dienst wieder, verbindet sich das Modul von selbst
        self.dienst = Dienst(port=self.dienst.port)
        self.assertTrue(warte_bis(lambda: self.betrieb.zustand.anbindung["verbunden"] and self.betrieb.zustand.bus.get("ok"), 5))


class Sicherung(ServerTest):
    def test_sichern_und_wiederherstellen(self):
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Gesichert"})
        ziel = Path(self.tmp.name, "kopie")
        ziel.mkdir()
        self.server.modul.sichern(ziel)
        self.assertTrue((ziel / "anlagen" / "a1" / "spurplan.json").is_file())
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "danach"})
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            self.server.modul.wiederherstellen(ziel)
            self.assertEqual(ev.naechste("spurplan")["name"], "Gesichert")
        finally:
            ev.schliessen()
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Gesichert")
        leer = Path(self.tmp.name, "leer")
        leer.mkdir()
        with self.assertRaises(ValueError):
            self.server.modul.wiederherstellen(leer)
        (leer / "spurplan.json").write_text("{kaputt")
        with self.assertRaises(ValueError):
            self.server.modul.wiederherstellen(leer)
        self.assertEqual((leer / "spurplan.json").read_text(), "{kaputt", "die Quelle bleibt, wie sie ist")
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Gesichert")


if __name__ == "__main__":
    unittest.main()
