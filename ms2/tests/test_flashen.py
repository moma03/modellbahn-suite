import collections
import unittest

from ms2suite.can import Rahmen
from ms2suite.firmware import crc_ccitt
from ms2suite.flashen import Abbruch, Flasher, bloecke

UID = 0x4D77E729


class SimBootloader:
    """Verhält sich wie der Bootloader der MS2 am 15.10.2026 (Abfrage → 4D77E729 0.1 Typ 0x0033)
    und wie GBerts gb2-update es für Blockwahl, Daten und CRC erwartet. Schreibt in einen Flash."""

    def __init__(self, typ=0x0033, ablehnen=None):
        self.typ, self.ablehnen = typ, ablehnen or set()
        self.flash, self.block, self.puffer = {}, None, b""
        self.raus = collections.deque()
        self.gesendet = []
        self.reihenfolge = []

    def antwort(self, daten):
        self.raus.append(Rahmen(0x00375EAA, daten))

    def senden(self, r):
        self.gesendet.append(r)
        u = UID.to_bytes(4, "big")
        d = r.daten
        if r.befehl != 0x1B or r.antwort:
            return
        if not d:
            self.antwort(u + bytes([0, 1]) + self.typ.to_bytes(2, "big"))
        elif r.can_id & 0xFF00 == 0x0300 and len(d) == 8:
            self.puffer += d
        elif d[:4] == u and len(d) == 6 and d[4] == 0x44 and d[5] < 4:
            self.antwort(u + b"\xf1")                      # 0–3 nimmt der echte Bootloader nicht an
        elif d[:4] == u and len(d) == 6 and d[4] == 0x44:
            self.block, self.puffer = d[5], b""
            self.antwort(u + bytes([0x44, d[5]]))
        elif d[:4] == u and len(d) == 7 and d[4] == 0x88:
            if self.block in self.ablehnen or crc_ccitt(self.puffer) != int.from_bytes(d[5:7], "big"):
                self.antwort(u + b"\xf2")
            else:
                self.flash[self.block] = self.puffer
                self.reihenfolge.append(self.block)
                self.antwort(u + b"\x88")

    def empfangen(self, zeit):
        return self.raus.popleft() if self.raus else None


def bild(groesse=5000):
    return bytes([5, 6, 0x00, 0x33]) + bytes((i * 7) & 0xFF for i in range(groesse - 4))


class Flashen(unittest.TestCase):
    def flasher(self, sim, b, **k):
        return Flasher(sim, UID, 0x0033, b, pause=0, warten=0.05, protokoll=lambda t: None, **k)

    def test_ganzes_bild_rueckwaerts_und_ende(self):
        sim, b = SimBootloader(), bild()
        self.flasher(sim, b).flashen()
        self.assertEqual(sim.reihenfolge, [8, 7, 6, 5, 4], "letzter Block zuerst, Block 4 mit dem Kopf zuletzt")
        geflasht = b"".join(sim.flash[i] for i in range(4, 9))
        self.assertEqual(geflasht[:len(b)], b)
        self.assertEqual(geflasht[len(b):], b"\xff" * (5120 - len(b)), "aufgefüllt mit 0xFF")
        self.assertEqual([r.text() for r in sim.gesendet[-2:]], ["00364711#00000000F5", "00364711#0000000011"])

    def test_probe_schreibt_nichts(self):
        sim = SimBootloader()
        self.flasher(sim, bild()).probe()
        self.assertEqual(sim.flash, {})
        self.assertEqual([r.text() for r in sim.gesendet], ["00364711#", "00364711#4D77E7294408"])

    def test_falscher_typ_bricht_vor_dem_schreiben_ab(self):
        sim = SimBootloader(typ=0x0034)
        with self.assertRaisesRegex(Abbruch, "falsche Firmware"):
            self.flasher(sim, bild()).flashen()
        self.assertEqual(len(sim.gesendet), 1, "nur die Abfrage")

    def test_ablehnung_wird_wiederholt_dann_abgebrochen(self):
        sim = SimBootloader(ablehnen={7})
        with self.assertRaisesRegex(Abbruch, "abgelehnt mit 0xF2"):
            self.flasher(sim, bild()).flashen()
        self.assertEqual(sim.reihenfolge, [8], "Block 4 mit dem Kopf wird nie geschrieben")

    def test_ohne_versatz_lehnt_der_bootloader_die_ersten_bloecke_ab(self):
        # so lief der erste Versuch am 15.10.2026: 155…4 geschrieben, Block 3 mit 0xF1 abgelehnt
        sim = SimBootloader()
        with self.assertRaisesRegex(Abbruch, "Block 3 wählen: abgelehnt mit 0xF1"):
            self.flasher(sim, bild(), startblock=0).flashen()

    def test_rahmen_wie_bei_gbert(self):
        sim = SimBootloader()
        f = self.flasher(sim, bild(1024))
        f.abfragen()
        f.waehlen(4)
        f.schreiben(4, bloecke(bild(1024))[0])
        daten = [r for r in sim.gesendet if r.can_id & 0xFFFFFF00 == 0x00360300]
        self.assertEqual(len(daten), 128)
        self.assertEqual([r.can_id & 0xFF for r in daten], list(range(128)))
        self.assertEqual(sim.gesendet[-1].daten[:5], bytes.fromhex("4D77E72988"))


if __name__ == "__main__":
    unittest.main()
