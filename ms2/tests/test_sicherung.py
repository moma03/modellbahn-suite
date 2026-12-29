import json
import tempfile
import unittest
from pathlib import Path

from ms2suite import lokdaten
from ms2suite.archiv import Archiv
from ms2suite.firmware import crc_ccitt, tausch_beheben
from ms2suite.can import Gesperrt, Waechter, aus_datei, hash_aus_uid, nur_bootloader, nur_lesen, rahmen
from ms2suite.sicherung import HASH, Abbruch, sichern
from ms2suite.simulation import SimAnlage, beispiel_loks, lok

ZEIT = dict(suchen=0.03, warten=0.05, luecke=0.05, pause=0)


def lesen(sim, **k):
    log = []
    return sichern(Waechter(sim, nur_lesen, log), melden=lambda t: None, **ZEIT, **k), log


class Hash(unittest.TestCase):
    def test_formel_passt_zu_echten_ms2(self):
        self.assertEqual(hash_aus_uid(0x4D77E729), 0x535E)      # aus dem Mitschnitt vom 15.10.2026


class Sperre(unittest.TestCase):
    def test_beim_sichern_gehen_nur_fragen_hinaus(self):
        for r in (rahmen(0x00, bytes(5)), rahmen(0x00, bytes(4) + b"\x80"), rahmen(0x04, bytes(6)), rahmen(0x0B, bytes(6)),
                  rahmen(0x1B, b""), rahmen(0x21, bytes(8)), rahmen(0x20, bytes(8), antwort=True),
                  rahmen(0x18, bytes(6) + b"\xff\xff", antwort=True), rahmen(0x18, bytes(8))):
            sim = SimAnlage()
            with self.assertRaises(Gesperrt):
                Waechter(sim, nur_lesen).senden(r)
            self.assertEqual(sim.gesendet, [])

    def test_beim_aktualisieren_nur_bootloader(self):
        for r in (rahmen(0x00, bytes(5)), rahmen(0x0B, bytes(6)), rahmen(0x20, bytes(8)), rahmen(0x18, b"")):
            with self.assertRaises(Gesperrt):
                Waechter(SimAnlage(), nur_bootloader).senden(r)


class Sichern(unittest.TestCase):
    def test_alles_byte_fuer_byte(self):
        sim = SimAnlage()
        e, _ = lesen(sim)
        self.assertEqual({l.name: l.info for l in e.loks}, beispiel_loks())
        self.assertTrue(e.geprueft)
        self.assertEqual(sim.lesungen, 2 * len(sim.loks), "jede Lok genau zweimal, keine Wiederholungen")
        self.assertEqual({r.befehl for r in sim.gesendet}, {0x18, 0x20})
        self.assertEqual({r.hash for r in sim.gesendet}, {HASH})

    def test_vierzig_loks(self):
        loks = {f"Lok {i:02d}".encode(): lok(f"Lok {i:02d}", i + 1, "dcc", {0: 1, 31: 5}) for i in range(40)}
        self.assertEqual(len(lesen(SimAnlage(loks))[0].loks), 40)

    def test_namen_mit_umlaut_und_16_zeichen(self):
        n = "Köf III Übergabe"
        self.assertEqual(len(n), 16)
        e, _ = lesen(SimAnlage({n.encode("latin-1"): lok(n, 5, "dcc", {})}))
        self.assertEqual(lokdaten.als_text(e.loks[0].name), n)

    def test_leere_liste(self):
        self.assertEqual(lesen(SimAnlage({}))[0].loks, [])

    def test_nur_liste_fragt_keine_lok_ab(self):
        sim = SimAnlage()
        e, _ = lesen(sim, nur_liste=True)
        self.assertEqual((sim.lesungen, e.geprueft, len(lokdaten.namen(e.liste))), (0, False, 6))

    def test_lieber_gar_nicht_als_falsch(self):
        a, b = "Gleicher Name 123 A", "Gleicher Name 123 B"
        doppelt = {n.encode(): lok(n, 1, "dcc", {}) for n in (a, b)}
        for sim, text, anfragen in (
                (SimAnlage(zentrale=True), "Central Station", 0), (SimAnlage(zweite_ms2=True), "Mehrere MS2", 0),
                (SimAnlage(version=(2, 5)), "ab Version 3", 0), (SimAnlage(stop=True), "Stop", 0),
                (SimAnlage(bootloader=True), "Keine MS2", 0), (SimAnlage(stumm=True), "keine Antwort", 1),
                (SimAnlage(verfaelschen=True), "Prüfsumme", 1), (SimAnlage(verlieren=True), "unvollständig", 1),
                (SimAnlage(doppelt), "heißen gleich", 1)):
            with self.subTest(text), self.assertRaisesRegex(Abbruch, text):
                lesen(sim)
            self.assertEqual(sum(r.befehl == 0x20 for r in sim.gesendet), anfragen, text)

    def _aendern_nach_erstem_durchgang(self, neu):
        class Sim(SimAnlage):
            def senden(s, r):
                if s.lesungen >= len(s.loks):
                    s.loks[b"E 103 113"] = neu
                super().senden(r)
        return lesen(Sim())[0]

    def test_geaenderte_einstellung_faellt_auf(self):
        with self.assertRaisesRegex(Abbruch, "beim zweiten Lesen anders"):
            self._aendern_nach_erstem_durchgang(lok("E 103 113", 3, "mm2_prg", {0: 1, 3: 7}, volumen=10))

    def test_fahrende_lok_stoert_nicht(self):
        neu = beispiel_loks()[b"E 103 113"].replace(b" .velocity=0", b" .velocity=9")
        self.assertTrue(self._aendern_nach_erstem_durchgang(neu).geprueft)


class Vertauscht(unittest.TestCase):
    def test_echter_mitschnitt(self):
        """28.12.2026: dieselbe Dateiliste zweimal, beim zweiten Mal lieferte der Pi zwei Rahmen vertauscht."""
        stroeme = {}
        for r, _ in aus_datei(str(Path(__file__).parent / "daten/2026-12-28-zwei-ms2-start.log")):
            if r.befehl == 0x21:
                stroeme.setdefault(r.hash, []).append(r.daten)
        gut, schlecht = stroeme[0x535E][:81], stroeme[0x0B5F][:81]
        crc = int.from_bytes(gut[0][4:], "big")
        self.assertEqual(crc_ccitt(b"".join(gut[1:])), crc)
        self.assertNotEqual(crc_ccitt(b"".join(schlecht[1:])), crc)
        self.assertEqual(tausch_beheben(schlecht[1:], crc), b"".join(gut[1:]))

    def test_sichern_mit_tausch(self):
        class Sim(SimAnlage):
            def _konfig(s, r):
                vorher = len(s.raus)
                super()._konfig(r)
                if s.lesungen == 1 and len(s.raus) > vorher:
                    s.raus[vorher + 4], s.raus[vorher + 5] = s.raus[vorher + 5], s.raus[vorher + 4]
        e, _ = lesen(Sim())
        self.assertEqual({l.name: l.info for l in e.loks}, beispiel_loks())
        self.assertIn("1 Antworten", e.hinweise[0])


class Lokdaten(unittest.TestCase):
    def test_funktionen_ueber_f15(self):
        f = lokdaten.funktionen(beispiel_loks()[b"BR 52 Kabine"])
        self.assertEqual([(x["nr"], x["typ"]) for x in f], [(0, "1"), (2, "5"), (9, "11"), (17, "134"), (22, "20")])

    def test_mfx_name_im_block_ist_kein_lokname(self):
        self.assertEqual(lokdaten.namen(b"lok\n .name=A\n .mfxAdr\n ..name=B\n"), [b"A"])


class Ablage(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.archiv = Archiv(Path(t.name))

    def ablegen(self, loks=None):
        e, log = lesen(SimAnlage(loks))
        return self.archiv.ablegen(e, log)

    def test_original_und_mitschnitt(self):
        k = self.ablegen()
        self.assertEqual(list(self.archiv.lok_infos(k).values()), list(beispiel_loks().values()))
        self.assertGreater(len(list(aus_datei(str(self.archiv.pfad(k) / "mitschnitt.log")))), 100)
        self.assertEqual(self.archiv.ansehen(k)["loks"][2]["name"], "Köf II")
        self.assertTrue(self.archiv.hat_geprueft(0x4D530001))

    def test_nie_ueberschreiben(self):
        self.assertEqual(len({self.ablegen() for _ in range(3)}), 3)
        self.assertEqual(len(self.archiv.alle()), 3)
        self.assertFalse([p for p in self.archiv.ordner.iterdir() if p.name.startswith(".neu")])

    def test_beschaedigung_faellt_auf(self):
        k = self.ablegen()
        p = self.archiv.pfad(k) / "loks/01.txt"
        p.write_bytes(p.read_bytes().replace(b"volume=64", b"volume=65"))
        self.assertFalse(self.archiv.alle()[0]["unversehrt"])
        self.assertFalse(self.archiv.hat_geprueft(0x4D530001))

    def test_vergleich(self):
        a = self.ablegen()
        loks = beispiel_loks()
        del loks[b"V 200 058"]
        loks[b"E 103 113"] = lok("E 103 113", 3, "mm2_prg", {0: 1, 3: 7}, volumen=10)
        loks[b"Neu"] = lok("Neu", 9, "dcc", {})
        v = self.archiv.vergleichen(a, self.ablegen(loks))
        self.assertEqual((v["weg"], v["dazu"]), (["V 200 058"], ["Neu"]))
        self.assertEqual(v["geaendert"], [{"name": "E 103 113", "felder": [{"feld": "volume", "vorher": "64", "nachher": "10"}]}])

    def test_fremde_pfade(self):
        for k in ("../..", "..", "", "20261225-120000_4D530001/../.."):
            with self.assertRaises(KeyError):
                self.archiv.pfad(k)

    def test_json_ist_gueltig(self):
        json.loads((self.archiv.pfad(self.ablegen()) / "sicherung.json").read_text("utf-8"))


if __name__ == "__main__":
    unittest.main()
