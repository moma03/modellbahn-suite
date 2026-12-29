"""hub/can: Rahmen, Sendesperre, Kern (mit gestellter Uhr), TCP-Protokoll und Verträglichkeit mit dem Stellwerk."""
import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from gemeinsam import web
from gemeinsam.bahn import Bahn
from hub import module
from hub.dienst import bauen
from hub.can import bus as can
from hub.can import protokoll
from hub.can.dienst import CanDienst
from hub.can.kern import Abgelehnt, Kern

MM24 = {"protokoll": "mm", "adresse": 24}
SUITE = Path(__file__).resolve().parents[2]
DIENST = Path(os.environ.get("TEST_STELLWERK_DIENST") or
              SUITE / "stellwerk" / "dienst")


def warte_bis(bedingung, zeit=4.0):
    ende = time.monotonic() + zeit
    while time.monotonic() < ende:
        if bedingung():
            return True
        time.sleep(0.01)
    return bedingung()


def freier_port(art=socket.SOCK_STREAM):
    with socket.socket(socket.AF_INET, art) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Uhr:
    t = 100.0

    def __call__(self):
        return self.t


class Stand:
    """Kern ohne Threads: `laufen()` sendet alles Fällige und liest alle Antworten."""

    def __init__(self, **kw):
        self.uhr, self.bus, self.meldungen = Uhr(), can.SimBus(), []
        self.kern = Kern(self.bus, uhr=self.uhr, verteilen=self.meldungen.append, **kw)
        self.kern.bus_status(True, "ok")

    def befehl(self, typ, **felder):
        return self.kern.befehl({"typ": typ, **felder}, quelle="test")

    def lesen(self):
        while not self.bus.weg and (r := self.bus.empfangen(0)):
            self.kern.empfangen(r)

    def laufen(self):
        while self.kern.schritt():
            pass
        self.lesen()

    def spaeter(self, sekunden):
        self.uhr.t += sekunden
        self.kern.takt()
        self.laufen()

    def texte(self):
        return [r.text() for r in self.bus.gesendet]

    def lok(self, adresse=24, protokoll_="mm"):
        nummer = {"mm": 0, "mfx": 0x4000, "dcc": 0xC000}[protokoll_] + adresse
        return self.kern.lok_meldung(nummer)


class Rahmenbytes(unittest.TestCase):
    def test_hash(self):
        self.assertEqual(can.HASH, 0x0F13)
        self.assertEqual(can.HASH & 0x0380, 0x0300)

    def test_tempo_wie_im_auftrag(self):
        self.assertEqual(can.tempo(0x4005, 500).text(), "00080F13#0000400501F4")
        self.assertEqual(can.tempo(0x4005).text(), "00080F13#00004005")

    def test_richtung_funktion_nothalt_halt(self):
        self.assertEqual(can.richtung(24, 2).text(), "000A0F13#0000001802")
        self.assertEqual(can.funktion(0xC003, 2, 1).text(), "000C0F13#0000C0030201")
        self.assertEqual(can.funktion(24, 2).text(), "000C0F13#0000001802")
        self.assertEqual(can.system(can.NOTHALT, 24).text(), "00000F13#0000001803")
        self.assertEqual(can.system(can.HALT).text(), "00000F13#0000000002")

    def test_wie_das_stellwerk(self):
        self.assertEqual(can.zubehoer("mm", 1, 1, True).text(), "00164711#000030000101")
        self.assertEqual(can.zubehoer("mm", 1, 1, False).text(), "00164711#000030000100")
        self.assertEqual(can.zubehoer("dcc", 30, 0, True).daten[:4], bytes([0, 0, 0x38, 0x1D]))
        self.assertEqual(can.system(can.STOP).text(), "00004711#0000000000")
        self.assertEqual(can.system(can.GO).text(), "00004711#0000000001")
        self.assertEqual([r.text() for r in can.GLEISBOX_START], ["00360301#0000000011", "00000301#000000000807"])
        self.assertEqual((can.uid_von("mm", 1024), can.uid_von("dcc", 2048)), (0x33FF, 0x3FFF))
        self.assertEqual((can.adresse_von(0x3000), can.adresse_von(0x2800)), (("mm", 1), None))

    def test_sperre(self):
        for r in (can.tempo(24, 100), can.zubehoer("mm", 5, 0, True), can.system(can.STOP),
                  can.funktion(24, 31, 0), can.richtung(24)):
            self.assertTrue(can.erlaubt(r), r.text())
        verboten = [can.rahmen(0x01, bytes(5)), can.rahmen(0x02, bytes(6)), can.rahmen(0x20, bytes(8)),
                    can.rahmen(0x1B, bytes(5)), can.rahmen(0x00, bytes([0, 0, 0, 0, 9, 1])),
                    can.rahmen(0x00, bytes([0, 0, 0, 0, 0x09])), can.rahmen(0x04, can.tempo(24, 1).daten, True),
                    can.rahmen(0x04, can.tempo(24, 1).daten, hash_=0x1234), can.tempo(24, 1001),
                    can.rahmen(0x04, bytes([0, 0, 0x30, 0, 0, 1]))]
        for r in verboten:
            self.assertFalse(can.erlaubt(r), r.text())
            with self.assertRaises(can.Gesperrt):
                can.Waechter(can.SimBus()).senden(r)

    def test_udp_wie_eine_cs2(self):
        cs2_port, unser = freier_port(socket.SOCK_DGRAM), freier_port(socket.SOCK_DGRAM)
        cs2 = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        cs2.bind(("127.0.0.1", cs2_port))
        cs2.settimeout(2)
        bus = can.UdpBus("127.0.0.1", cs2_port, unser)
        bus.oeffnen()
        self.addCleanup(cs2.close)
        self.addCleanup(bus.schliessen)
        bus.senden(can.zubehoer("mm", 5, 0, True))
        paket = cs2.recv(100)
        self.assertEqual(len(paket), 13)
        self.assertEqual(struct.unpack(">IB8s", paket)[:2], (0x00164711, 6))
        zwei = struct.pack(">IB8s", 0x0016775E, 6, bytes.fromhex("0000381D0101")) + \
            struct.pack(">IB8s", 0x00004711, 5, bytes(5))
        cs2.sendto(zwei, ("127.0.0.1", unser))
        self.assertEqual(bus.empfangen(2).befehl, 0x0B)
        self.assertEqual(bus.empfangen(2).befehl, 0x00)


class Loks(unittest.TestCase):
    def test_beim_start_wird_nichts_gesendet(self):
        s = Stand()
        s.laufen()
        s.spaeter(10)
        self.assertEqual(s.texte(), [])
        self.assertIsNone(s.lok()["tempo"])
        self.assertIsNone(s.kern.gleisspannung)

    def test_nur_das_neueste_tempo(self):
        s = Stand()
        for wert in (100, 200, 300):
            s.befehl("lok_tempo", **MM24, tempo=wert)
        s.befehl("lok_tempo", protokoll="dcc", adresse=3, tempo=50)
        s.laufen()
        self.assertEqual(s.texte(), [can.tempo(24, 300).text(), can.tempo(0xC003, 50).text()])
        self.assertEqual((s.lok()["tempo"], s.lok()["bestaetigt"], s.lok()["quelle"]), (300, True, "test"))

    def test_momentfunktion_wird_nicht_verschluckt(self):
        s = Stand()
        s.befehl("lok_funktion", **MM24, nr=3, an=True)
        s.befehl("lok_funktion", **MM24, nr=3, an=False)
        s.laufen()
        self.assertEqual([t[-2:] for t in s.texte()], ["01", "00"])

    def test_stopp_hat_vorrang_und_loescht_wartende_tempi(self):
        s = Stand()
        s.befehl("lok_funktion", **MM24, nr=0, an=True)
        s.befehl("lok_tempo", **MM24, tempo=400)
        offen = s.befehl("gleisspannung", ein=False)
        s.laufen()
        self.assertEqual(s.texte()[0], "00004711#0000000000")
        self.assertNotIn(can.tempo(24, 400).text(), s.texte())
        self.assertTrue(offen.ok)
        self.assertIs(s.kern.gleisspannung, False)

    def test_fahrt_frei_nullt_zuerst(self):
        s = Stand()
        s.befehl("lok_tempo", **MM24, tempo=400)
        s.laufen()
        s.befehl("gleisspannung", ein=False)
        s.laufen()
        s.befehl("lok_tempo", protokoll="dcc", adresse=3, tempo=200)      # bei Strom aus gestellt, noch wartend
        s.bus.gesendet.clear()
        s.befehl("gleisspannung", ein=True)
        s.laufen()
        self.assertEqual(s.texte(), [can.system(can.HALT).text(), can.tempo(24, 0).text(), can.tempo(0xC003, 0).text(),
                                     "00004711#0000000001"])
        self.assertEqual(s.lok()["tempo"], 0)

    def test_fahrt_frei_nach_neustart_haelt_auch_unbekannte_loks(self):
        s = Stand()                                      # frisch gestartet: weder Strom noch Tempo bekannt
        s.befehl("gleisspannung", ein=True)
        s.laufen()
        self.assertEqual(s.texte(), [can.system(can.HALT).text(), "00004711#0000000001"])

    def test_fahrt_frei_bei_strom_an_haelt_niemanden_an(self):
        s = Stand()
        s.befehl("gleisspannung", ein=True)
        s.laufen()
        s.befehl("lok_tempo", **MM24, tempo=400)
        s.laufen()
        s.bus.gesendet.clear()
        s.befehl("gleisspannung", ein=True)
        s.laufen()
        self.assertEqual(s.texte(), ["00004711#0000000001"])
        self.assertEqual(s.lok()["tempo"], 400)

    def test_richtungswechsel_in_fahrt(self):
        s = Stand()
        s.befehl("lok_tempo", **MM24, tempo=400)
        s.laufen()
        s.bus.gesendet.clear()
        s.befehl("lok_richtung", **MM24, richtung="zurueck")
        s.befehl("lok_tempo", **MM24, tempo=100)
        s.laufen()
        self.assertEqual(s.texte(), [can.tempo(24, 0).text(), can.richtung(24, 2).text(), can.tempo(24, 100).text()])
        self.assertEqual((s.lok()["tempo"], s.lok()["richtung"]), (100, "zurueck"))
        s.bus.gesendet.clear()
        s.befehl("lok_richtung", **MM24, richtung="zurueck")             # schon so: nichts tun
        s.laufen()
        self.assertEqual(s.texte(), [])

    def test_fremde_rahmen(self):
        s = Stand()
        s.bus.fremd(can.tempo(0x4005, 500))
        s.bus.fremd(can.funktion(0x4005, 1, 1))
        s.lesen()
        m = s.lok(5, "mfx")
        self.assertEqual((m["tempo"], m["funktionen"], m["quelle"]), (500, {"1": True}, "bus"))
        s.kern.empfangen(can.rahmen(0x05, can.richtung(0x4005, 2).daten, False, 0x6F2A))
        self.assertEqual(s.lok(5, "mfx")["richtung"], "zurueck")
        s.kern.empfangen(can.rahmen(0x00, bytes(5), False, 0x4711))       # STOPP eines anderen
        self.assertIs(s.kern.gleisspannung, False)
        self.assertEqual(s.texte(), [])

    def test_unbeantwortet(self):
        s = Stand()
        s.bus.stumm = True
        s.befehl("lok_tempo", **MM24, tempo=300)
        s.laufen()
        self.assertEqual((s.lok()["tempo"], s.lok()["bestaetigt"]), (300, False))     # noch unterwegs
        s.spaeter(0.7)
        self.assertEqual((s.lok()["tempo"], s.lok()["bestaetigt"]), (None, False))    # nicht ausgeführt
        s.spaeter(5)
        self.assertEqual(len(s.texte()), 1)                                           # kein Wiederholen
        s.bus.gesendet.clear()
        s.befehl("lok_tempo", **MM24, tempo=0)
        s.laufen()
        s.spaeter(0.7)
        s.spaeter(0.7)
        s.spaeter(0.7)
        self.assertEqual(s.texte(), [can.tempo(24, 0).text()] * 2)                    # Anhalten: einmal nochmal
        offen = s.befehl("gleisspannung", ein=False)
        s.laufen()
        for _ in range(3):
            s.spaeter(0.7)
        self.assertFalse(offen.ok)
        self.assertIsNone(s.kern.gleisspannung)

    def test_unbekannte_lok_und_abfrage(self):
        s = Stand()
        s.bus.unbekannt.add(77)
        s.befehl("lok_abfrage", protokoll="mm", adresse=77, funktionen=[0])
        s.befehl("lok_abfrage", **MM24, funktionen=[0, 1])
        s.laufen()
        self.assertIsNone(s.lok(77)["tempo"])
        self.assertEqual((s.lok()["tempo"], s.lok()["richtung"], s.lok()["funktionen"]),
                         (0, "vor", {"0": False, "1": False}))

    def test_hoechstens_s(self):
        s = Stand()
        an = lambda: s.befehl("lok_funktion", **MM24, nr=3, an=True, hoechstens_s=10)
        an()
        s.laufen()
        s.spaeter(8)
        an()                                                # verlängert nur
        s.spaeter(8)
        self.assertEqual(len(s.texte()), 1)
        s.spaeter(3)
        self.assertEqual(s.texte()[-1], can.funktion(24, 3, 0).text())
        self.assertEqual(s.lok()["funktionen"], {"3": False})

    def test_lange_frist_und_erneutes_an(self):
        """Zeitfunktion (bis 3600 s): der Dienst beendet sie ohne weiteres Zutun; erneutes „an“ setzt die Frist neu."""
        s = Stand()
        an = lambda: s.befehl("lok_funktion", **MM24, nr=4, an=True, hoechstens_s=60)
        an()
        s.laufen()
        s.spaeter(40)
        an()
        s.spaeter(40)
        self.assertEqual(s.lok()["funktionen"], {"4": True})
        s.spaeter(21)
        self.assertEqual(s.lok()["funktionen"], {"4": False})

    def test_busverlust_macht_alles_unbekannt(self):
        s = Stand()
        s.befehl("lok_tempo", **MM24, tempo=300)
        s.laufen()
        s.kern.empfangen(can.rahmen(0x00, bytes([0, 0, 0, 0, 1]), False, 0x4711))
        s.kern.bus_status(False, "weg")
        self.assertIsNone(s.lok()["tempo"])
        self.assertIsNone(s.kern.gleisspannung)
        with self.assertRaisesRegex(Abgelehnt, "Bus nicht bereit"):
            s.befehl("lok_tempo", **MM24, tempo=1)
        s.kern.bus_status(True, "da")
        s.bus.gesendet.clear()
        s.befehl("gleisspannung", ein=True)                 # die Lok könnte noch 300 haben: erst 0
        s.laufen()
        self.assertEqual(s.texte()[:2], [can.system(can.HALT).text(), can.tempo(24, 0).text()])

    def test_nur_lesen_sendet_gar_nichts(self):
        s = Stand(nur_lesen=True, gleisbox_starten=True)
        for typ, felder in (("lok_tempo", dict(MM24, tempo=1)), ("gleisspannung", {"ein": False}), ("halt", {}),
                            ("lok_nothalt", MM24), ("zubehoer", dict(protokoll="mm", adresse=1, stellung=0)),
                            ("lok_abfrage", MM24), ("exklusiv", dict(profil="ms2-lesen", sekunden=5))):
            with self.assertRaisesRegex(Abgelehnt, "liest nur mit"):
                s.befehl(typ, **felder)
        s.kern._oeffnen()
        s.laufen()
        with self.assertRaises(can.Gesperrt):
            s.kern.waechter.senden(can.system(can.STOP))
        self.assertEqual(s.texte(), [])
        s.bus.fremd(can.tempo(24, 100))
        s.lesen()
        self.assertEqual(s.lok()["tempo"], 100)             # mitlesen geht

    def test_gleisbox_starten_einmal(self):
        s = Stand(gleisbox_starten=True)
        s.kern._oeffnen()
        s.kern._oeffnen()
        self.assertEqual(s.texte(), [r.text() for r in can.GLEISBOX_START])


class Zubehoer(unittest.TestCase):
    def stellen(self, s, adresse, stellung=1, ms=200):
        s.befehl("zubehoer", protokoll="mm", adresse=adresse, stellung=stellung, schaltzeit_ms=ms)

    def test_strom_an_schaltzeit_aus_und_nacheinander(self):
        s = Stand()
        self.stellen(s, 5, 0)
        self.stellen(s, 6)
        s.laufen()
        self.assertEqual(s.texte(), ["00164711#000030040001"])
        m = [x for x in s.meldungen if x["typ"] == "zubehoer"]
        self.assertEqual((len(m), m[0]["adresse"], m[0]["stellung"], m[0]["quelle"]), (1, 5, 0, "test"))
        s.spaeter(0.19)
        self.assertEqual(len(s.texte()), 1)
        s.spaeter(0.02)
        self.assertEqual(s.texte()[1], "00164711#000030040000")
        s.spaeter(0.01)
        self.assertEqual(len(s.texte()), 2)                 # 30 ms Abstand
        s.spaeter(0.03)
        self.assertEqual(s.texte()[2], "00164711#000030050101")
        self.assertEqual(len([x for x in s.meldungen if x["typ"] == "zubehoer"]), 2)   # Quittung meldet nicht doppelt

    def test_ein_impuls_haelt_loks_und_stopp_nicht_auf(self):
        s = Stand()
        self.stellen(s, 5, ms=2000)
        self.stellen(s, 6, ms=2000)
        s.laufen()
        s.befehl("lok_tempo", **MM24, tempo=10)
        s.laufen()
        s.befehl("gleisspannung", ein=False)
        s.laufen()
        self.assertEqual(s.texte()[1:], [can.tempo(24, 10).text(), "00004711#0000000000"])

    def test_ms2_wird_mitgelesen(self):
        s = Stand()
        ms2 = can.Rahmen(0x0016775E, bytes.fromhex("0000381D0101"))
        s.kern.empfangen(ms2)
        s.kern.empfangen(ms2)
        s.kern.empfangen(can.Rahmen(0x0016775E, bytes.fromhex("0000381D0100")))
        self.assertEqual([m for m in s.meldungen if m["typ"] == "zubehoer"],
                         [{"typ": "zubehoer", "protokoll": "dcc", "adresse": 30, "stellung": 1, "quelle": "bus"}])
        self.assertEqual(s.kern.stand()["zubehoer"], [{"protokoll": "dcc", "adresse": 30, "stellung": 1}])

    def test_falsche_befehle(self):
        s = Stand()
        for falsch in ({"typ": "zubehoer", "protokoll": "sx", "adresse": 1, "stellung": 0},
                       {"typ": "zubehoer", "protokoll": "mm", "adresse": 0, "stellung": 0},
                       {"typ": "zubehoer", "protokoll": "mm", "adresse": 1, "stellung": 4},
                       {"typ": "gleisspannung", "ein": "ja"}, {"typ": "lok"},
                       {"typ": "lok_tempo", "protokoll": "mm", "adresse": 1, "tempo": 1001},
                       {"typ": "lok_richtung", **MM24, "richtung": "links"},
                       {"typ": "lok_funktion", **MM24, "nr": 1, "an": True, "hoechstens_s": 3601},
                       {"typ": "rahmen", "id": 1, "daten": "zz"}, []):
            with self.assertRaises(ValueError):
                s.kern.befehl(falsch)


class Exklusiv(unittest.TestCase):
    def test_profil_sperrt_und_gibt_frei(self):
        s = Stand()
        ms2, andere = object(), object()
        s.kern.befehl({"typ": "exklusiv", "profil": "ms2-lesen", "grund": "Sicherung", "sekunden": 5}, besitzer=ms2)
        with self.assertRaisesRegex(Abgelehnt, "Sicherung"):
            s.befehl("lok_tempo", **MM24, tempo=5)
        with self.assertRaisesRegex(Abgelehnt, "Sicherung"):
            s.befehl("gleisspannung", ein=True)
        with self.assertRaisesRegex(Abgelehnt, "schon belegt"):
            s.kern.befehl({"typ": "exklusiv", "profil": "ms2-bootloader", "sekunden": 5}, besitzer=andere)
        for typ, felder in (("gleisspannung", {"ein": False}), ("halt", {}), ("lok_nothalt", MM24)):
            s.befehl(typ, **felder)
        ping = {"typ": "rahmen", "id": 0x00300300, "daten": ""}
        s.kern.befehl(ping, besitzer=ms2)
        s.kern.befehl({"typ": "rahmen", "id": 0x00400300, "daten": "00" * 8}, besitzer=ms2)
        for falsch, wer in ((ping, andere), ({"typ": "rahmen", "id": 0x00360301, "daten": ""}, ms2),
                            ({"typ": "rahmen", "id": 0x00080300, "daten": "0000001801F4"}, ms2),
                            ({"typ": "rahmen", "id": 0x00310300, "daten": ""}, ms2)):
            with self.assertRaises(Abgelehnt):
                s.kern.befehl(falsch, besitzer=wer)
        s.laufen()
        self.assertIn("00300300#", s.texte())
        self.assertNotIn(can.tempo(24, 0).text(), s.texte())
        s.spaeter(6)                                        # abgelaufen
        self.assertIsNone(s.kern.exklusiv)
        s.befehl("lok_tempo", **MM24, tempo=5)
        with self.assertRaises(Abgelehnt):
            s.kern.befehl(ping, besitzer=ms2)

    def test_bootloader_nur_0x1b(self):
        self.assertTrue(can.erlaubt_roh(can.Rahmen(0x00360301, bytes(5)), "ms2-bootloader"))
        self.assertFalse(can.erlaubt_roh(can.Rahmen(0x00300300, b""), "ms2-bootloader"))


class Kunde:
    def __init__(self, port):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=3)
        self.leser, self.puffer = protokoll.ZeilenLeser(), []

    def schicke(self, m):
        self.sock.sendall(protokoll.kodiere(m))

    def naechste(self, typ, wo=lambda m: True):
        while True:
            while self.puffer:
                m = self.puffer.pop(0)
                if m.get("typ") == typ and wo(m):
                    return m
            daten = self.sock.recv(4096)
            if not daten:
                raise ConnectionError("getrennt")
            self.puffer += self.leser.futtern(daten)


class Tcp(unittest.TestCase):
    def setUp(self):
        self.meldungen = []
        self.d = CanDienst("sim", port=0, melden=self.meldungen.append, zeiten={"antwort": 0.3})
        self.d.starten()
        self.addCleanup(self.d.stoppen)
        self.assertTrue(warte_bis(lambda: self.d.kern.bus_ok))

    def kunde(self):
        k = Kunde(self.d.port)
        self.addCleanup(k.sock.close)
        k.naechste("stand")
        return k

    def test_begruessung_befehle_und_antworten(self):
        k = Kunde(self.d.port)
        self.addCleanup(k.sock.close)
        hallo = k.naechste("hallo")
        self.assertEqual((hallo["protokoll"], hallo["version"], hallo["rolle"]), ("stellwerk-gateway", 1, "gateway"))
        self.assertTrue(k.naechste("stand")["bus"]["ok"])
        andere = self.kunde()
        k.schicke(protokoll.hallo("stelltisch", "test"))
        k.schicke({"typ": "zubehoer", "protokoll": "dcc", "adresse": 12, "stellung": 1, "schaltzeit_ms": 10,
                   "nr_befehl": 1})
        self.assertEqual(k.naechste("ok")["nr_befehl"], 1)
        m = andere.naechste("zubehoer")
        self.assertEqual((m["adresse"], m["quelle"]), (12, "test@127.0.0.1"))
        k.schicke({"typ": "zubehoer", "protokoll": "mm", "adresse": 9999, "stellung": 1, "nr_befehl": 2})
        f = k.naechste("fehler")
        self.assertEqual((f["nr_befehl"], "adresse" in f["text"]), (2, True))
        k.schicke({"typ": "gleisspannung", "ein": False, "nr_befehl": 3})
        self.assertIs(andere.naechste("gleisspannung")["ein"], False)
        self.assertEqual(k.naechste("ok")["nr_befehl"], 3)
        k.schicke({"typ": "lok_tempo", **MM24, "tempo": 250})
        self.assertEqual(andere.naechste("lok", lambda m: m["bestaetigt"])["tempo"], 250)
        k.schicke({"typ": "abfrage"})
        self.assertEqual(k.naechste("stand")["loks"][0]["tempo"], 250)
        k.schicke({"typ": "sim_ms2", "befehl": {"typ": "lok_tempo", **MM24, "tempo": 700}})
        self.assertEqual(andere.naechste("lok", lambda m: m["quelle"] == "bus")["tempo"], 700)
        k.schicke({"typ": "sim_ms2", "stumm": True})
        k.schicke({"typ": "gleisspannung", "ein": True, "nr_befehl": 4})
        self.assertIn("Keine Antwort", k.naechste("fehler")["text"])

    def test_exklusiv_mithoeren_und_verbindungsende(self):
        a, b = self.kunde(), self.kunde()
        a.schicke({"typ": "mithoeren", "an": True})
        a.schicke({"typ": "exklusiv", "profil": "ms2-lesen", "grund": "Sicherung", "sekunden": 20})
        self.assertIs(a.naechste("exklusiv")["meins"], True)
        self.assertIs(b.naechste("exklusiv")["meins"], False)
        a.schicke({"typ": "rahmen", "id": 0x00300300, "daten": ""})
        self.assertEqual(a.naechste("rahmen")["id"], 0x00317B31)           # die Antwort der Box
        self.assertTrue(self.d.stand()["exklusiv"]["aktiv"])
        with self.assertRaises(ValueError):
            self.d.befehl({"typ": "lok_tempo", **MM24, "tempo": 1})
        self.assertTrue(self.d.stopp())
        a.sock.close()
        self.assertIs(b.naechste("exklusiv", lambda m: not m["aktiv"])["meins"], False)

    def test_toter_kunde_haelt_nichts_auf(self):
        stumm = socket.create_connection(("127.0.0.1", self.d.port))
        stumm.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 2048)
        self.addCleanup(stumm.close)
        self.assertTrue(warte_bis(lambda: self.d.server.kunden))
        for tot in list(self.d.server.kunden):             # Linux puffert sonst Megabytes, bevor es auffällt
            tot.sock.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 4096)
        k = self.kunde()
        gesehen = []

        def lesen():                                       # der zweite Kunde liest brav mit
            try:
                gesehen.append(k.naechste("gleisspannung", lambda m: m["quelle"] == "ende"))
            except OSError:
                pass

        leser = threading.Thread(target=lesen)
        leser.start()
        start = time.monotonic()
        for i in range(6000):
            with self.d.kern.sperre:
                self.d.server.verteilen({"typ": "gleisspannung", "ein": bool(i % 2), "quelle": "x" * 200})
            if i % 100 == 0:
                time.sleep(0.005)
        with self.d.kern.sperre:
            self.d.server.verteilen({"typ": "gleisspannung", "ein": True, "quelle": "ende"})
        leser.join(8)
        self.assertEqual(len(gesehen), 1)
        self.assertTrue(warte_bis(lambda: len(self.d.server.kunden) == 1))     # der tote ist getrennt
        self.assertLess(time.monotonic() - start, 8)
        self.assertTrue(self.d.stopp())

    def test_dienst_schnittstelle(self):
        self.d.befehl({"typ": "lok_tempo", **MM24, "tempo": 100})
        self.assertTrue(self.d.stopp())
        stand = self.d.stand()
        self.assertIs(stand["gleisspannung"], False)
        for feld in ("zubehoer", "loks", "bus", "nur_lesen", "exklusiv"):
            self.assertIn(feld, stand)
        self.assertTrue(warte_bis(lambda: any(m["typ"] == "gleisspannung" for m in self.meldungen)))
        with self.assertRaisesRegex(ValueError, "zwischen"):
            self.d.befehl({"typ": "lok_tempo", **MM24, "tempo": -1})


class EchterMitschnitt(unittest.TestCase):
    """13.10.2026, Gleisbox 60116 (Software 1.39) mit MS2, can0 nur hörend: Start, Go, MM 1 zwölfmal umgeschaltet, Stop."""
    DATEI = Path(__file__).parent / "daten" / "gleisbox-60116-ms2-2026-10-13.log"

    def test_jede_aenderung_genau_einmal_und_nichts_gesendet(self):
        stand = Stand(nur_lesen=True)
        zeilen = self.DATEI.read_text("ascii").split("\n")
        for zeile in filter(None, zeilen):
            kennung, daten = zeile.split()[2].split("#")
            stand.kern.empfangen(can.Rahmen(int(kennung, 16), bytes.fromhex(daten)))
            stand.kern.takt()
            stand.laufen()
        folge = []
        for m in stand.meldungen:
            if m["typ"] == "zubehoer":
                folge.append((m["protokoll"], m["adresse"], m["stellung"], m["quelle"]))
            elif m["typ"] == "gleisspannung":
                folge.append(("gleisspannung", m["ein"]))
        mm1 = [("mm", 1, i % 2 ^ 1, "bus") for i in range(12)]          # grün, rot, grün, … – je einmal
        self.assertEqual(folge, [("gleisspannung", True)] + mm1 + [("gleisspannung", False)])
        self.assertEqual(stand.bus.gesendet, [])


@unittest.skipUnless((DIENST / "stellwerk" / "modul.py").is_file(), "der Ordner des Stellwerks fehlt")
class MitDemStellwerk(unittest.TestCase):
    """Das Stellwerk als Modul des Hubs, gegen einen echten `python3 -m hub.can --bus sim`."""

    def setUp(self):
        self.bahn_port = freier_port()
        self.dienst = None
        self.addCleanup(self.dienst_aus)
        self.dienst_an()
        daten = tempfile.TemporaryDirectory()
        self.addCleanup(daten.cleanup)
        self.hub = bauen(Path(daten.name), bahn_adresse=("127.0.0.1", self.bahn_port), pfade=[str(DIENST)],
                         bekannt={"stellwerk": module.BEKANNT["stellwerk"]},
                         umgebung={"HUB_STELLWERK_STELLWERK": "browser"})
        self.hub.starten()
        self.addCleanup(self.hub.stoppen)
        self.assertTrue(self.hub.module.warten(30), "Modul lädt nicht")
        self.assertEqual(self.hub.module.fehler, {})
        self.server = web.erzeugen(self.hub.app)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        # der „andere am Bus“: sieht, was der Bahn-Dienst allen meldet, und spielt die MS2
        self.zeuge = Bahn("zeuge", "127.0.0.1", self.bahn_port, wiederholen=0.1)
        self.addCleanup(self.zeuge.schliessen)
        self.verbunden_abwarten(True)

    def dienst_an(self):
        self.dienst = subprocess.Popen([sys.executable, "-B", "-m", "hub.can", "--bus", "sim", "--port", str(self.bahn_port)],
                                       cwd=SUITE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def dienst_aus(self):
        if self.dienst:
            self.dienst.terminate()
            self.dienst.wait(5)
            self.dienst = None

    def anfrage(self, pfad, daten=None):
        anfrage = urllib.request.Request(f"http://127.0.0.1:{self.server.server_port}{pfad}",
                                         None if daten is None else json.dumps(daten).encode(),
                                         {"Content-Type": "application/json"})
        with urllib.request.urlopen(anfrage, timeout=5) as antwort:
            return json.load(antwort)

    def stand(self):
        return self.anfrage("/stellwerk/api/stand")

    def stellung(self, adresse, stand):
        return next((z["stellung"] for z in stand.get("zubehoer", []) if z["adresse"] == adresse), None)

    def verbunden_abwarten(self, ja):
        self.assertTrue(warte_bis(lambda: self.stand()["verbindung"]["anbindung"]["verbunden"] is ja and
                                  (not ja or self.zeuge.verbunden), 12), f"verbunden={ja} kommt nicht")

    def stellen(self, adresse, stellung):
        self.anfrage("/stellwerk/api/befehl", {"typ": "zubehoer", "protokoll": "mm", "adresse": adresse,
                                               "stellung": stellung, "schaltzeit_ms": 50})
        self.assertTrue(warte_bis(lambda: self.stellung(adresse, self.zeuge.stand()) == stellung))
        self.assertTrue(warte_bis(lambda: self.stellung(adresse, self.stand()) == stellung))

    def test_zubehoer_in_beide_richtungen(self):
        for stellung in (0, 1):
            self.stellen(5, stellung)
        for stellung in (0, 1):                                    # von der MS2 aus
            self.zeuge.befehl({"typ": "sim_ms2", "befehl": {"typ": "zubehoer", "protokoll": "mm", "adresse": 7,
                                                            "stellung": stellung, "schaltzeit_ms": 50}})
            self.assertTrue(warte_bis(lambda: self.stellung(7, self.stand()) == stellung))

    def test_strom_aus_und_ein(self):
        for ein in (False, True, False):
            self.anfrage("/stellwerk/api/befehl", {"typ": "gleisspannung", "ein": ein})
            self.assertTrue(warte_bis(lambda: self.stand()["gleisspannung"] is ein))
            self.assertIs(self.zeuge.stand()["gleisspannung"], ein)
        self.anfrage("/api/gleisspannung", {"ein": True})          # STOPP und Go der Hub-Leiste sieht es auch
        self.assertTrue(warte_bis(lambda: self.stand()["gleisspannung"] is True))

    def test_verbindung_weg_und_wieder_da(self):
        self.stellen(5, 0)
        self.dienst_aus()
        self.verbunden_abwarten(False)
        self.assertIsNone(self.stand()["gleisspannung"])           # unbekannt, nicht geraten
        with self.assertRaises(urllib.error.HTTPError) as f:
            self.anfrage("/stellwerk/api/befehl", {"typ": "gleisspannung", "ein": False})
        self.assertGreaterEqual(f.exception.code, 400)
        f.exception.close()
        self.dienst_an()
        self.verbunden_abwarten(True)
        self.stellen(5, 1)


if __name__ == "__main__":
    unittest.main()
