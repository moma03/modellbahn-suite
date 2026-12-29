import tempfile
import unittest
from pathlib import Path

from ms2suite.aktualisierung import Abbruch, abbild_lesen, probe, schreiben
from ms2suite.can import Waechter, nur_bootloader
from ms2suite.simulation import UID, SimAnlage, schein_firmware

ZEIT = dict(suchen=0.03, pause=0, warten=0.05)


class Aktualisieren(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.ordner = Path(t.name)

    def abbild(self, typ=0x0033, name="051-ms2.bin", daten=None):
        p = self.ordner / name
        p.write_bytes(daten or schein_firmware(typ))
        return abbild_lesen(p)

    def test_probe_dann_schreiben(self):
        sim, a = SimAnlage(bootloader=True), self.abbild()
        bus = Waechter(sim, nur_bootloader)
        self.assertEqual(probe(bus, a, lambda t: None, **ZEIT), UID)
        self.assertEqual(sim.flash, {}, "die Probe schreibt nichts")
        schreiben(bus, UID, a, lambda t: None, **ZEIT)
        self.assertEqual(b"".join(sim.flash[n] for n in sorted(sim.flash))[:a.groesse], a.daten)
        self.assertEqual(min(sim.flash), 4)
        self.assertFalse(sim.bootloader)

    def test_falsche_variante_schreibt_nichts(self):
        sim, a = SimAnlage(bootloader=True, typ=0x0034), self.abbild()
        with self.assertRaisesRegex(Abbruch, "Nichts geschrieben"):
            probe(Waechter(sim, nur_bootloader), a, lambda t: None, **ZEIT)
        self.assertEqual(len(sim.gesendet), 1)

    def test_andere_ms2_als_bei_der_probe(self):
        sim, a = SimAnlage(bootloader=True), self.abbild()
        with self.assertRaisesRegex(Abbruch, "die Probe war für"):
            schreiben(Waechter(sim, nur_bootloader), UID + 5, a, lambda t: None, **ZEIT)
        self.assertEqual(sim.flash, {})

    def test_laufende_ms2_wird_nicht_angefasst(self):
        sim = SimAnlage()
        with self.assertRaisesRegex(Abbruch, "Keine MS2 im Bootloader"):
            probe(Waechter(sim, nur_bootloader), self.abbild(), lambda t: None, **ZEIT)

    def test_falsche_dateien(self):
        for k in (dict(typ=0x0034), dict(name="016-gb2.bin"), dict(daten=b"\5\6\0\x33")):
            with self.subTest(k), self.assertRaises(Abbruch):
                self.abbild(**k)


if __name__ == "__main__":
    unittest.main()
