"""Gleismelder ohne Bluetooth (Tests aus dem Stellwerk übernommen) und ihr Weg durch den Bahn-Dienst."""
import errno
import queue
import time
import unittest
from pathlib import Path

from gemeinsam.bahn import Bahn
from hub.can.dienst import CanDienst
from hub.melder import gleismelder as G
from hub.melder.__main__ import Melderdienst


class Sammler:
    def __init__(self):
        self.q = queue.Queue()

    def __call__(self, m):
        self.q.put(m)

    def naechste(self, typ=None, zeit=3.0, wo=lambda m: True):
        ende = time.monotonic() + zeit
        while True:
            m = self.q.get(timeout=max(0.01, ende - time.monotonic()))
            if (typ is None or m.get("typ") == typ) and wo(m):
                return m


M1, M2 = "E1:2A:7C:04:9B:33", "D4:88:1F:60:A2:05"
QUELLE = Path(__file__).resolve().parents[3] / "Gleismelder" / "raspi"
KOPIE = Path(__file__).resolve().parents[2] / "hub" / "melder" / "gbm"


def sim(kern, adresse, belegt=None, **mehr):
    kern.befehl({"typ": "melder_sim", "adresse": adresse, "belegt": belegt, **mehr})


def altern(kern, adresse, sekunden=10):
    """Lässt einen Melder so aussehen, als hätte man ihn `sekunden` lang nicht gehört."""
    kern.registry.nodes[adresse].last_seen -= sekunden


class Kopie(unittest.TestCase):
    @unittest.skipUnless(QUELLE.exists(), "Gleismelder-Projekt nicht daneben")
    def test_kopie_wie_im_gleismelder_projekt(self):
        for name in ("gbm_scanner.py", "gbm_hci.py"):
            self.assertEqual((KOPIE / name).read_bytes(), (QUELLE / name).read_bytes(),
                             f"dienst/gbm/{name} weicht ab – neu holen (dienst/gbm/README.md)")


class Kern(unittest.TestCase):
    def setUp(self):
        self.m = Sammler()
        self.kern = G.MelderKern("sim", self.m, takt_s=None)     # ohne Takt: Lebenszeichen von Hand
        self.kern.starten()

    def alle(self, typ):
        raus = []
        while not self.m.q.empty():
            n = self.m.q.get()
            if n["typ"] == typ:
                raus.append(n)
        return raus

    def test_erstes_paket_meldet_jeden_kanal(self):
        sim(self.kern, M1, [False, True])
        status = self.m.naechste("melderstatus")
        self.assertEqual((status["adresse"], status["online"]), (M1, True))
        self.assertEqual([(e["kanal"], e["belegt"]) for e in self.alle("melder")], [(1, False), (2, True)])
        self.assertEqual(self.kern.stand()["melder"][0]["kanaele"], 2)

    def test_nur_aenderungen_und_der_richtige_kanal(self):
        sim(self.kern, M1, [False, False, False, False])
        self.alle("melder")
        self.kern.bus.lebenszeichen()
        self.assertEqual(self.alle("melder"), [], "Lebenszeichen ohne Änderung meldet nichts")
        sim(self.kern, M1, [False, False, True, False])
        self.assertEqual(self.alle("melder"), [{"typ": "melder", "adresse": M1, "kanal": 3, "belegt": True}])

    def test_ausfall_macht_alle_kanaele_unbekannt_und_die_rueckkehr_meldet_neu(self):
        sim(self.kern, M1, [True, False])
        self.alle("melder")
        sim(self.kern, M1, aus=True)                 # Melder sendet nicht mehr (Gleisspannung weg, Platine tot)
        altern(self.kern, M1)
        self.kern.bus.lebenszeichen()
        self.assertEqual([(e["kanal"], e["belegt"]) for e in self.alle("melder")], [(1, None), (2, None)])
        self.assertFalse(self.kern.stand()["melder"][0]["online"])
        sim(self.kern, M1, [False, False], aus=False)
        self.assertEqual([(e["kanal"], e["belegt"]) for e in self.alle("melder")], [(1, False), (2, False)])

    def test_neustart_und_gleisspannung_im_melderstatus(self):
        sim(self.kern, M1, [False, False])
        self.alle("melderstatus")
        sim(self.kern, M1, neustart=True)
        self.assertEqual(self.alle("melderstatus")[-1]["neustarts"], 1)
        sim(self.kern, M1, gleisspannung=False)
        self.assertIs(self.alle("melderstatus")[-1]["gleisspannung"], False)

    def test_stand_und_abfrage(self):
        sim(self.kern, M2, [True, False, False])
        antworten = []
        self.kern.befehl({"typ": "abfrage"}, antwort=antworten.append)
        s = antworten[0]
        self.assertEqual(s["typ"], "stand")
        self.assertEqual(s["bus"]["bus"], "simulation")
        self.assertEqual([(n["adresse"], n["online"], n["belegt"]) for n in s["melder"]], [(M2, True, [True, False, False])])

    def test_befehle_werden_geprueft(self):
        with self.assertRaises(ValueError):
            sim(self.kern, "kein-melder", [True])
        with self.assertRaises(ValueError):
            sim(self.kern, M1, [True] * 5)
        with self.assertRaises(ValueError):
            self.kern.befehl({"typ": "zubehoer"})
        hci = G.MelderKern("hci:0", Sammler())
        with self.assertRaises(ValueError):
            sim(hci, M1, [True])


class FalscherScanner:
    """Steht für gbm_hci.HciScanner: liefert Rahmen wie der Controller, ohne Socket."""
    rahmen: list = []
    oeffnen_fehler = None

    def __init__(self, dev_id=0):
        self.channel = 0

    def open(self):
        if FalscherScanner.oeffnen_fehler:
            raise FalscherScanner.oeffnen_fehler

    def start_scan(self):
        pass

    def packets(self, timeout=0.5):
        while FalscherScanner.rahmen:
            yield FalscherScanner.rahmen.pop(0)
        time.sleep(0.01)

    def close(self):
        pass


class Hci(unittest.TestCase):
    def rahmen(self, zustand, zaehler, betrieb):
        return G.gbm_hci.build_adv_report(M1, G.gbm_hci.build_mfg_payload_v2(zustand, zaehler, betrieb, boot_id=0x4242))

    def test_rahmen_vom_adapter_ergeben_meldungen_und_status(self):
        m = Sammler()
        kern = G.MelderKern("hci:0", m)
        kern.bus = G.HciBus(kern, 0, scanner=FalscherScanner)
        FalscherScanner.oeffnen_fehler = None
        FalscherScanner.rahmen = [self.rahmen(0x20, 0, 1), self.rahmen(0x22, 1, 2)]
        kern.starten()
        try:
            self.assertEqual(m.naechste("status")["ok"], True)
            e = [m.naechste("melder") for _ in range(3)]
            self.assertEqual([(x["kanal"], x["belegt"]) for x in e], [(1, False), (2, False), (2, True)])
        finally:
            kern.stoppen()

    def test_ohne_adapter_meldet_der_bus_den_fehler(self):
        m = Sammler()
        kern = G.MelderKern("hci:0", m)
        kern.bus = G.HciBus(kern, 0, scanner=FalscherScanner)
        FalscherScanner.oeffnen_fehler = OSError(errno.ENODEV, "No such device")
        kern.starten()
        try:
            s = m.naechste("status")
            self.assertEqual((s["ok"], s["text"]), (False, "hci0: kein Bluetooth-Adapter"))
        finally:
            kern.stoppen()
            FalscherScanner.oeffnen_fehler = None


class AmBahnDienst(unittest.TestCase):
    def test_melden_verteilen_und_unbekannt_wenn_der_prozess_wegfaellt(self):
        dienst = CanDienst("sim", port=0)
        dienst.starten()
        self.addCleanup(dienst.stoppen)
        md = Melderdienst("sim", port=dienst.port, takt_s=None)
        md.starten()
        sim(md.kern, M1, [False, True])                  # vor dem Verbinden: kommt mit dem Stand nach
        m = Sammler()
        bahn = Bahn("stellwerk", port=dienst.port)
        bahn.beobachten(m)
        self.addCleanup(bahn.schliessen)
        ende = time.monotonic() + 4
        while time.monotonic() < ende and [n["belegt"] for n in bahn.stand().get("melder", [])] != [[False, True]]:
            time.sleep(0.02)
        self.assertEqual(bahn.stand()["melder"][0]["belegt"], [False, True])
        self.assertEqual(bahn.stand()["melderbus"]["bus"], "simulation")
        bahn.befehl({"typ": "melder_sim", "adresse": M1, "belegt": [True, True]}, warten=2)
        e = m.naechste("melder", wo=lambda x: x["belegt"] is True and x["kanal"] == 1)
        self.assertEqual(e["adresse"], M1)
        with self.assertRaisesRegex(ValueError, "Melder-Prozess"):
            bahn.befehl({"typ": "melder", "adresse": M1, "kanal": 1, "belegt": False}, warten=2)
        md.stoppen()
        for kanal in (1, 2):
            m.naechste("melder", wo=lambda x: x["kanal"] == kanal and x["belegt"] is None)
        n = dienst.stand()["melder"][0]
        self.assertEqual((n["online"], n["belegt"]), (False, [None, None]))
        with self.assertRaisesRegex(ValueError, "läuft nicht"):
            bahn.befehl({"typ": "melder_sim", "adresse": M1, "belegt": [True]}, warten=2)


if __name__ == "__main__":
    unittest.main()
