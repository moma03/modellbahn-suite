"""Aufnahme als dritte MS2: nur Leseanfragen, erst nach Rückfrage, nie etwas anderes."""
import io
import unittest
from pathlib import Path

from ms2suite import dritte
from ms2suite.aufnahme import Aufnahme
from ms2suite.can import Gesperrt, als_candump, rahmen
from ms2suite.dritte import DATEILISTE, HASH, KENNUNG, UID, Teilnehmer, ablauf, erlaubt
from ms2suite.firmware import crc_ccitt
from ms2suite.simulation import SimAnlage

HAUPT = 0x0B5F


class Buehne:
    def __init__(self, antworten, sim=None, vorher=()):
        self.sim, self.log, self.text, self.antworten = sim or SimAnlage(), io.StringIO(), [], list(antworten)
        self.a = Aufnahme(self.log, Path("/gibt/es/nicht"))
        self.t = Teilnehmer(self.a, self.senden, pause=0)
        self.gesendet, self.vorher = [], [rahmen(0x18, b"", hash_=HAUPT), *vorher]
        marke = self.a.marke

        def mit_bus(text):
            marke(text)
            if "zuhören" in text:
                self.rein(self.vorher)
        self.a.marke = mit_bus

    def rein(self, rahmen_):
        for r in rahmen_:
            self.a.zeile(als_candump(r, 1.0))

    def senden(self, r):
        self.gesendet.append(r)
        self.rein([r])
        self.sim.senden(r)
        while self.sim.raus:
            self.rein([self.sim.raus.popleft()])

    def los(self):
        return ablauf(self.a, self.t, frage=lambda _: self.antworten.pop(0), sagen=self.text.append, zeit=0.004)


class Ablauf(unittest.TestCase):
    def test_liest_alle_loks(self):
        b = Buehne(["ja", "nein"])
        self.assertTrue(b.los())
        self.assertTrue(any("6 Loks" in z for z in b.text))
        self.assertEqual(sum(r.daten == b"lokinfo\0" for r in b.gesendet), 6)
        self.assertFalse(any(r.befehl == 0x18 for r in b.gesendet), "Stufe 1 gibt sich nicht als MS2 aus")

    def test_ohne_ja_wird_nichts_gesendet(self):
        b = Buehne(["nein"])
        self.assertFalse(b.los())
        self.assertEqual(b.gesendet, [])

    def test_nicht_auf_stop_und_nicht_neben_einer_zentrale(self):
        for vorher in ([rahmen(0x00, bytes(5), hash_=HAUPT)],
                       [rahmen(0x18, bytes.fromhex("435300010402FFFF"), antwort=True, hash_=1)]):
            b = Buehne(["ja", "ja"], vorher=vorher)
            self.assertFalse(b.los())
            self.assertEqual(b.gesendet, [])

    def test_stumme_ms2_wird_nicht_bestuermt(self):
        b = Buehne(["ja", "nein"], SimAnlage(stumm=True))
        self.assertFalse(b.los())
        self.assertEqual([r.daten.rstrip(b"\0") for r in b.gesendet], [b"ms2-conf", b"lokliste"])

    def test_mitmachen_beantwortet_nur_ping_und_dateiliste(self):
        b = Buehne([])
        senden = b.senden

        def mit_fragen(r):
            erstes = not b.gesendet
            senden(r)
            if erstes:
                b.rein([rahmen(0x18, b"", hash_=HAUPT), rahmen(0x20, b"files\0\0\0", hash_=HAUPT),
                        rahmen(0x20, f"{UID:08x}".encode(), hash_=HAUPT), rahmen(0x20, b"ms2x\0\0\0\0", hash_=HAUPT),
                        rahmen(0x20, b"lokliste", hash_=HAUPT)])
        b.t._senden = mit_fragen
        gefragt = b.t.melden(0.4)
        self.assertIn(f"{HAUPT:04X}: ms2x", gefragt)
        strom = b"".join(r.daten for r in b.gesendet if r.befehl == 0x21 and len(r.daten) == 8)
        self.assertEqual(strom, DATEILISTE)
        self.assertEqual({r.daten for r in b.gesendet if r.befehl == 0x20 and r.antwort}, {b"files\0\0\0"})
        self.assertIn(KENNUNG, [r.daten for r in b.gesendet if r.befehl == 0x18 and r.antwort])


class Sperre(unittest.TestCase):
    def test_dateiliste_wie_im_mitschnitt(self):
        self.assertEqual((len(DATEILISTE), crc_ccitt(DATEILISTE)), (640, 0x15B7))

    def test_nur_das_noetige(self):
        for befehl in range(0x40):
            for antwort in (False, True):
                for daten in (b"", bytes(5), bytes(8), b"\0\0\0\0\x01", UID.to_bytes(4, "big") + bytes([0, 1, 0, 0x33])):
                    for h in (HASH, HAUPT):
                        r = rahmen(befehl, daten, antwort=antwort, hash_=h)
                        if erlaubt(r):
                            self.assertEqual(h, HASH)
                            self.assertIn((befehl, antwort, len(daten)), {(0x18, False, 0), (0x20, False, 8)})
        b = Buehne([])
        with self.assertRaises(Gesperrt):
            b.t.senden(rahmen(0x00, b"\0\0\0\0\x01", hash_=HASH))
        self.assertEqual(b.gesendet, [])

    def test_seriennummer_hoeher_als_die_echten(self):
        self.assertGreater(UID, 0x4D77E729)
        self.assertGreater(UID, 0x4D756C2A)
        self.assertNotIn(HASH, (HAUPT, 0x535E, 0xE728, 0x4711))
        self.assertTrue(dritte.MAX_LOKS >= 40)


if __name__ == "__main__":
    unittest.main()
