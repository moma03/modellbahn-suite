"""Z21 und DCC-EX: die Bytes gegen die Beispiele der Beschreibungen, und dieselben Sicherheitsfälle für jede
Zentrale (Märklin, Z21, DCC-EX) über die nachgebauten Zentralen auf 127.0.0.1."""
import threading
import time
import unittest

from gemeinsam import lokformat
from gemeinsam.bahn import einarbeiten
from hub.can import bus as can
from hub.can import dccex, z21
from hub.can.attrappen import AttrappeDccEx, AttrappeZ21
from hub.can.dienst import CanDienst
from hub.can.kern import Kern
from hub.can.treiber import Befehl

SCHNELL = {"antwort": 0.25, "antwort_stopp": 0.1, "pruefen": 0.05, "wiederholen": 0.1}


def nummer(adresse, protokoll="dcc"):
    return lokformat.can_id({"protokoll": protokoll, "adresse": adresse})


def warte_bis(bedingung, zeit=3.0):
    ende = time.monotonic() + zeit
    while time.monotonic() < ende:
        if bedingung():
            return True
        time.sleep(0.01)
    return bool(bedingung())


class Bytes(unittest.TestCase):
    def test_z21_wie_in_der_beschreibung(self):
        t = z21.Z21("127.0.0.1")
        h = lambda b, **s: t.pakete(b, s).hex(" ")
        self.assertEqual(h(Befehl("stop")), "07 00 40 00 21 80 a1")
        self.assertEqual(h(Befehl("go")), "07 00 40 00 21 81 a0")
        self.assertTrue(h(Befehl("halt")).startswith("06 00 40 00 80 80"))
        frage = "09 00 40 00 e3 f0 00 03 10"
        self.assertEqual(h(Befehl("tempo", nummer(3), 1000), richtung=1), f"0a 00 40 00 e4 13 00 03 ff 0b {frage}")
        self.assertEqual(z21.fahrbyte(2, z21.stufe(1)), 0x02)          # Stufe 1 rückwärts
        self.assertEqual(z21.fahrbyte(1, 0, True), 0x81)               # Nothalt vorwärts
        self.assertEqual(z21.adresse_bytes(127), (0x00, 0x7F))
        self.assertEqual(z21.adresse_bytes(128), (0xC0, 0x80))
        self.assertEqual(z21.adresse_bytes(10239), (0xE7, 0xFF))
        self.assertTrue(h(Befehl("funktion", nummer(3), 1, 0)).startswith("0a 00 40 00 e4 f8 00 03 40"))
        # Spec 5.2: „Activate turnout #7 / A2 (6,0x89) … deactivate (6,0x81)“
        an = Befehl("zubehoer", protokoll="dcc", adresse=7, wert=1, strom=True)
        self.assertEqual(h(an), "09 00 40 00 53 00 06 89 dc")
        self.assertEqual(h(an._replace(strom=False)), "09 00 40 00 53 00 06 81 d4")
        self.assertEqual(z21.satz(z21.FLAGS, z21.BROADCAST.to_bytes(4, "little")).hex(" "), "08 00 50 00 07 00 08 08")
        self.assertEqual(z21.satz(z21.LOGOFF).hex(" "), "04 00 30 00")
        self.assertEqual([len(s) for s in z21.saetze(bytes.fromhex("04003000" "07004000616160" "ff"))], [4, 7])

    def test_z21_lokinfo(self):
        x = bytes([0xEF, 0xC1, 0x02, 0x04, 0x80 | 3, 0b00010001, 0x01, 0x80, 0x00, 0x04])
        i = z21.lok_info(x)
        self.assertEqual((i["adresse"], i["schritt"], i["hoechste"], i["richtung"]), (258, 2, 126, 1))
        self.assertEqual([n for n, w in i["funktionen"].items() if w], [0, 1, 5, 20, 31])
        self.assertNotIn(29, z21.lok_info(x[:9])["funktionen"])         # alte Firmware: kürzere Meldung
        stufen = lambda v: z21.lok_info(bytes([0xEF, 0, 3, 2, v, 0]))["schritt"]      # 28 Stufen
        self.assertEqual((stufen(0x02), stufen(0x12), stufen(0x1F), stufen(0x01)), (1, 2, 28, 0))

    def test_z21_melder_und_railcom(self):
        t, m = z21.Z21("127.0.0.1", rbus_module=0), []
        k = Kern(t, verteilen=m.append)
        k.bus_status(True, "da")
        # Spec 7.1: Modul 11 Eingang 1; Modul 13 Eingänge 8, 7, 3 und 1
        k.empfangen(bytes.fromhex("0f008000" "01" "0100c500000000000000"))
        belegt = [(x["adresse"], x["kanal"]) for x in m if x["typ"] == "melder" and x["belegt"]]
        self.assertEqual(belegt, [("rbus:11", 1)] + [("rbus:13", e) for e in (1, 3, 7, 8)])
        self.assertEqual({x["adresse"] for x in m if x["typ"] == "melder"}, {"rbus:11", "rbus:13"})  # nichts geraten
        m.clear()
        # RailCom: little endian, längere Meldungen sind erlaubt
        k.empfangen(z21.satz(z21.RAILCOM, bytes.fromhex("0301" "01000000" "0000" "00" "07" "2c" "05" "00" "eeee")))
        self.assertEqual({k_: v for k_, v in m[-1].items() if k_ != "zeit"},
                         {"typ": "railcom", "protokoll": "dcc", "adresse": 259, "kmh": 300, "guete": 5})
        # CAN-Melder: Loks im Abschnitt mit Richtung
        k.empfangen(bytes.fromhex("0e00c400" "01c1" "0500" "02" "11" "0380" "07c0"))
        self.assertEqual(m[-1:], [m[-1]])
        self.assertNotIn("block", [x["typ"] for x in m[1:]])            # die Liste läuft noch
        k.empfangen(bytes.fromhex("0e00c400" "01c1" "0500" "02" "12" "0000" "0000"))
        self.assertEqual(m[-1], {"typ": "block", "melder": "can:49409:5/3", "loks": [
            {"protokoll": "dcc", "adresse": 3, "richtung": "vor"}, {"protokoll": "dcc", "adresse": 7, "richtung": "zurueck"}]})
        k.empfangen(bytes.fromhex("0a00a400" "02" "1100" "0300"))       # LocoNet: Lok 3 fährt in Block 17 ein
        self.assertEqual(m[-1]["melder"], "loconet:17")
        stand = k.stand()
        self.assertEqual(len(stand["bloecke"]), 2)
        k.bus_status(False, "weg")
        self.assertTrue(all(x["loks"] is None for x in m if x["typ"] == "block" and x is m[-1]))
        self.assertEqual((k.stand()["bloecke"], k.stand()["railcom"]), ([], []))
        self.assertTrue(all(b is None for n in k.stand()["melder"] for b in n["belegt"]))

    def test_dccex_befehle(self):
        t = dccex.DccEx("127.0.0.1")
        h = lambda b, **s: t.befehle(b, s)
        self.assertEqual((h(Befehl("stop")), h(Befehl("go")), h(Befehl("halt"))), ("<0>", "<1>", "<!><#>"))
        self.assertEqual(h(Befehl("tempo", nummer(3), 1000), richtung=2), "<t 3 126 0><t 3>")
        self.assertEqual(h(Befehl("tempo", nummer(3), 0), richtung=None), "<t 3 -1 1><t 3>")
        self.assertEqual(h(Befehl("funktion", nummer(3), 1, 28)), "<F 3 28 1><t 3>")
        self.assertEqual(h(Befehl("zubehoer", protokoll="dcc", adresse=5, wert=1, strom=True)), "<a 5 1>")
        self.assertEqual(h(Befehl("zubehoer", protokoll="dcc", adresse=5, wert=1, strom=False)), "")

    def test_zubehoer_versatz(self):
        for t, erwartet in ((z21.Z21("127.0.0.1", versatz=4), "53 00 08"), (dccex.DccEx("127.0.0.1", versatz=4), "<a 9 0>")):
            paket = (t.befehle if isinstance(t, dccex.DccEx) else t.pakete)(
                Befehl("zubehoer", protokoll="dcc", adresse=5, wert=0, strom=True))
            self.assertIn(erwartet, paket if isinstance(paket, str) else paket.hex(" "))


# ---------------------------------------------------------------- Dieselben Fälle für jede Zentrale

class Anlage(unittest.TestCase):
    """Basis: ein echter Dienst mit Threads an einer nachgebauten Zentrale."""
    BUS = None

    def setUp(self):
        self.meldungen, self.kw = [], {}
        self.d = self.dienst()

    def dienst(self, **kw):
        d = CanDienst(self.BUS, port=0, zeiten=SCHNELL, melden=self.meldungen.append, verlust=0.6, **kw)
        d.starten()
        self.addCleanup(d.stoppen)
        self.assertTrue(warte_bis(lambda: d.kern.bus_ok), d.kern.bus_text)
        d.kern.befehl({"typ": "bekannte_loks", "loks": []})      # wie der Hub: auch eine leere Lokliste wird genannt
        return d

    # ---- was je Zentrale anders heißt
    @property
    def zentrale(self):
        return self.d.kern.treiber.attrappe

    def faehrt(self):
        return self.zentrale.faehrt()

    def angekommen(self):
        with self.zentrale.sperre:
            return list(self.zentrale.gesendet)

    def schaltendes(self):
        """Was an der Zentrale etwas bewegt, schaltet oder verstellt."""
        return [n for n in self.angekommen() if self.schaltet(n)]

    def stumm(self, ja):
        self.zentrale.stumm = ja

    def trennen(self, ja):
        self.zentrale.weg = ja

    def fremd(self, **m):
        from hub.can import protokoll
        self.zentrale.fremd(protokoll.pruefe_befehl(m))

    # ----
    lok = {"protokoll": "dcc", "adresse": 3}

    def befehl(self, typ, **felder):
        self.d.befehl({"typ": typ, **felder})

    def stand_lok(self, adresse=3):
        return self.d.kern.lok_meldung(nummer(adresse))

    def lok_wartet(self, **werte):
        ok = warte_bis(lambda: all(self.stand_lok()[k] == v for k, v in werte.items()))
        self.assertTrue(ok, self.stand_lok())

    def strom(self, ein):
        offen = self.d.kern.befehl({"typ": "gleisspannung", "ein": ein})
        self.assertTrue(offen.fertig.wait(3) and offen.ok, f"gleisspannung {ein} nicht bestätigt")

    def fahren(self, tempo=500):
        self.strom(True)
        self.befehl("lok_tempo", **self.lok, tempo=tempo)
        self.lok_wartet(tempo=tempo, bestaetigt=True)
        self.assertEqual(self.faehrt(), [3])


class Sicherheit:
    def test_start_sendet_nichts_bewegendes(self):
        time.sleep(0.3)
        self.assertEqual(self.schaltendes(), [])
        self.assertIsNone(self.stand_lok()["tempo"])

    def test_stopp_bei_voller_schlange(self):
        self.fahren()
        for i in range(150):
            self.befehl("lok_tempo", protokoll="dcc", adresse=10 + i, tempo=0)
            self.befehl("zubehoer", protokoll="dcc", adresse=1 + i, stellung=0)
        start = time.monotonic()
        self.assertTrue(self.d.stopp())
        self.assertLess(time.monotonic() - start, 0.5)
        self.assertEqual(self.faehrt(), [])
        self.assertIs(self.d.kern.gleisspannung, False)

    def test_stopp_ohne_antwort_ist_nicht_bestaetigt(self):
        self.fahren()
        self.stumm(True)
        self.assertFalse(self.d.stopp())
        self.assertIsNot(self.d.kern.gleisspannung, False)

    def test_fahrt_frei_waehrend_stopp_wird_abgelehnt(self):
        self.fahren()
        self.stumm(True)
        stopp = self.d.kern.befehl({"typ": "gleisspannung", "ein": False})
        with self.assertRaisesRegex(ValueError, "STOPP ist noch nicht bestätigt"):
            self.befehl("gleisspannung", ein=True)
        self.assertTrue(stopp.fertig.wait(3))
        self.assertFalse(stopp.ok)
        self.stumm(False)
        self.assertTrue(warte_bis(lambda: self.d.kern.bus_ok))
        self.strom(True)                                  # nach dem endgültigen Scheitern wieder möglich

    def abreissen_und_wieder_da(self, befehl):
        """`befehl` geht in eine stumme Zentrale, dann reißt die Verbindung ab und kommt wieder."""
        self.stumm(True)
        offen = self.d.kern.befehl(befehl)
        self.trennen(True)
        self.assertTrue(warte_bis(lambda: not self.d.kern.bus_ok, 8))
        self.stumm(False)
        self.trennen(False)
        self.assertTrue(warte_bis(lambda: self.d.kern.bus_ok, 8), self.d.kern.bus_text)
        return offen

    def test_stopp_wird_nach_verbindungsabriss_nachgeholt(self):
        self.fahren()
        stopp = self.abreissen_und_wieder_da({"typ": "gleisspannung", "ein": False})
        self.assertFalse(stopp.ok)
        self.assertTrue(warte_bis(lambda: self.faehrt() == [] and self.d.kern.gleisspannung is False, 8))

    def test_tempo_null_wird_nach_verbindungsabriss_nachgeholt(self):
        self.fahren()
        self.abreissen_und_wieder_da({"typ": "lok_tempo", **self.lok, "tempo": 0})
        self.assertTrue(warte_bis(lambda: self.faehrt() == [], 8), self.stand_lok())

    def test_hupe_geht_auch_nach_verbindungsabriss_aus(self):
        self.fahren()
        self.befehl("lok_funktion", **self.lok, nr=3, an=True, hoechstens_s=10)
        self.assertTrue(warte_bis(lambda: self.stand_lok()["funktionen"].get("3") is True
                                  and self.stand_lok()["bestaetigt"]), self.stand_lok())
        self.stumm(True)
        self.befehl("lok_funktion", **self.lok, nr=3, an=False)
        self.trennen(True)
        self.assertTrue(warte_bis(lambda: not self.d.kern.bus_ok, 8))
        self.stumm(False)
        self.trennen(False)
        self.assertTrue(warte_bis(lambda: self.d.kern.bus_ok, 8), self.d.kern.bus_text)
        self.assertTrue(warte_bis(lambda: self.stand_lok()["funktionen"].get("3") is False, 8), self.stand_lok())

    def test_fahrt_frei_laesst_keinen_zug_anfahren(self):
        self.fahren()
        self.assertTrue(self.d.stopp())
        self.assertEqual(self.faehrt(), [])
        self.strom(True)
        time.sleep(0.2)
        self.assertEqual(self.faehrt(), [])
        self.lok_wartet(tempo=0)

    def test_nur_lesen(self):
        self.d.stoppen()
        self.d = self.dienst(nur_lesen=True)
        for typ, felder in (("lok_tempo", dict(self.lok, tempo=1)), ("gleisspannung", {"ein": False}),
                            ("gleisspannung", {"ein": True}), ("halt", {}), ("lok_nothalt", self.lok),
                            ("lok_funktion", dict(self.lok, nr=0, an=True)), ("lok_abfrage", self.lok),
                            ("zubehoer", dict(protokoll="dcc", adresse=1, stellung=0))):
            with self.assertRaisesRegex(ValueError, "liest nur mit"):
                self.befehl(typ, **felder)
        time.sleep(0.4)
        self.assertEqual(self.schaltendes(), [])

    def test_neustart_waehrend_der_fahrt(self):
        self.fahren()
        zentrale = self.zentrale
        self.d.kern.treiber.attrappe = None          # die Anlage läuft weiter, nur der Dienst startet neu
        self.d.stoppen()
        self.addCleanup(zentrale.beenden)
        vorher = len(zentrale.gesendet)
        neu = CanDienst(self.ziel(zentrale), port=0, zeiten=SCHNELL, verlust=0.6)
        neu.starten()
        self.addCleanup(neu.stoppen)
        self.assertTrue(warte_bis(lambda: neu.kern.bus_ok))
        time.sleep(0.3)
        self.assertEqual([n for n in zentrale.gesendet[vorher:] if self.schaltet(n)], [])
        self.assertEqual(zentrale.faehrt(), [3])
        neu.befehl({"typ": "lok_abfrage", **self.lok})
        self.assertTrue(warte_bis(lambda: neu.kern.lok_meldung(nummer(3))["tempo"] == 500))
        self.assertTrue(neu.stopp())
        self.assertEqual(zentrale.faehrt(), [])

    def test_zweiter_fahrregler(self):
        self.fahren()
        self.fremd(typ="lok_tempo", **self.lok, tempo=1000)
        self.lok_wartet(tempo=1000, quelle="bus")
        self.fremd(typ="lok_tempo", **self.lok, tempo=0)
        self.lok_wartet(tempo=0)
        self.fremd(typ="gleisspannung", ein=False)
        self.assertTrue(warte_bis(lambda: self.d.kern.gleisspannung is False))

    def test_funktion_mit_frist(self):
        self.strom(True)
        self.befehl("lok_funktion", **self.lok, nr=3, an=True, hoechstens_s=0.4)
        self.lok_wartet(funktionen=self.funktionen(True))
        self.assertTrue(warte_bis(lambda: self.stand_lok()["funktionen"].get("3") is False, 2))

    def test_verbindung_weg_und_wieder_da(self):
        self.fahren()
        self.trennen(True)
        self.assertTrue(warte_bis(lambda: not self.d.kern.bus_ok, 3))
        with self.d.kern.sperre:                        # bus_status ist dann ganz durch
            self.assertIsNone(self.d.kern.gleisspannung)
        self.assertIsNone(self.stand_lok()["tempo"])
        with self.assertRaisesRegex(ValueError, "Bus nicht bereit"):
            self.befehl("lok_tempo", **self.lok, tempo=100)
        vorher = len(self.angekommen())
        self.trennen(False)
        self.assertTrue(warte_bis(lambda: self.d.kern.bus_ok, 3))
        time.sleep(0.3)
        self.assertEqual([n for n in self.angekommen()[vorher:] if self.schaltet(n)], [])

    def test_nothalt_und_halt(self):
        self.fahren()
        self.befehl("lok_nothalt", **self.lok)
        self.assertTrue(warte_bis(lambda: self.faehrt() == []))
        self.lok_wartet(tempo=0, bestaetigt=True)
        self.befehl("lok_tempo", **self.lok, tempo=500)
        self.lok_wartet(tempo=500, bestaetigt=True)
        offen = self.d.kern.befehl({"typ": "halt"})
        self.assertTrue(offen.fertig.wait(3) and offen.ok)
        self.assertEqual(self.faehrt(), [])


class Maerklin(Sicherheit, Anlage):
    BUS = "sim"
    lok = {"protokoll": "dcc", "adresse": 3}

    class _Sim:
        """Die simulierte Gleisbox so ansehen wie die Attrappen (sie selbst kennt keine Gleisspannung)."""

        def __init__(self, bus):
            self.bus = bus

        def faehrt(self):
            strom = False
            for r in list(self.bus.gesendet):
                if r.befehl == can.SYSTEM and r.daten[:4] == bytes(4) and r.daten[4] in (can.STOP, can.GO):
                    strom = r.daten[4] == can.GO
            return [lokformat.aus_can_id(n)[1] for n, l in list(self.bus.loks.items()) if strom and l["tempo"]]

    def faehrt(self):
        return self._Sim(self.d.kern.bus).faehrt()

    def angekommen(self):
        return list(self.d.kern.bus.gesendet)

    def schaltet(self, r):
        abfrage = r.befehl in (can.TEMPO, can.RICHTUNG) and len(r.daten) == 4 or r.befehl == can.FUNKTION and len(r.daten) == 5
        return not abfrage

    def stumm(self, ja):
        self.d.kern.bus.stumm = ja

    def trennen(self, ja):
        self.d.kern.bus.weg = ja

    def fremd(self, **m):
        self.d.befehl({"typ": "sim_ms2", "befehl": m})

    def funktionen(self, an):
        return {"3": an}

    def test_neustart_waehrend_der_fahrt(self):
        self.skipTest("die Simulation gehört zum Dienst – am Kern geprüft in test_dienst")


class Z21Anlage(Sicherheit, Anlage):
    BUS = "sim:z21"
    gemerkt = [{"protokoll": "dcc", "adresse": 7}, {"protokoll": "mm", "adresse": 9}]

    def merkt_sich_fahrt(self):
        """Loks, die der Dienst nie gesehen hat, mit Fahrstufe in der angehaltenen Z21."""
        self.fremd(typ="gleisspannung", ein=False)
        self.assertTrue(warte_bis(lambda: self.d.kern.gleisspannung is False))
        time.sleep(0.2)                                  # der Rundruf dazu ist sicher gelesen
        with self.zentrale.sperre:
            for adresse in (7, 9):
                self.zentrale.lok(adresse)["rv"] = 0x80 | 60

    def go(self):
        offen = self.d.kern.befehl({"typ": "gleisspannung", "ein": True})
        self.assertTrue(offen.fertig.wait(8))
        return offen

    def test_ohne_lokliste_kein_fahrt_frei(self):
        self.d.kern.bekannte = None                      # frisch gestartet, der Hub hat noch nichts genannt
        with self.assertRaisesRegex(ValueError, "Lokliste ist noch nicht da"):
            self.d.kern.befehl({"typ": "gleisspannung", "ein": True})
        self.assertTrue(self.d.kern.befehl({"typ": "gleisspannung", "ein": False}).fertig.wait(8), "STOPP geht immer")

    def test_lok_die_in_keiner_liste_steht_faehrt_los(self):
        self.merkt_sich_fahrt()                          # das bekannte Restrisiko (VERTRAG.md „Zentralen“)
        self.assertTrue(self.go().ok)
        self.assertEqual(sorted(self.faehrt()), [7, 9])

    def test_bekannte_loks_stehen_vor_fahrt_frei(self):
        self.merkt_sich_fahrt()
        vorher = len(self.angekommen())
        self.befehl("bekannte_loks", loks=self.gemerkt + [{"protokoll": "mfx", "adresse": 5}])
        time.sleep(0.2)
        self.assertEqual([n for n in self.angekommen()[vorher:] if self.schaltet(n)], [], "die Liste allein sendet nichts")
        self.assertTrue(self.go().ok)
        time.sleep(0.2)
        self.assertEqual(self.faehrt(), [])
        gesendet = self.angekommen()[vorher:]
        frei = next(i for i, s in enumerate(gesendet) if s == z21.xbus(0x21, 0x81))
        for adresse in (7, 9):                           # jede Null liegt vor „Spannung ein“
            self.assertTrue(any(z21.xbus(0x92, 0, adresse) == s for s in gesendet[:frei]), adresse)

    def test_nicht_bestaetigt_ist_ein_satz_und_wiederholbar(self):
        self.merkt_sich_fahrt()
        self.befehl("bekannte_loks", loks=self.gemerkt)
        self.zentrale.verliere(z21.get_lok_info(7), 99)
        start = time.monotonic()
        offen = self.go()
        self.assertFalse(offen.ok)
        self.assertLess(time.monotonic() - start, 5)
        self.assertRegex(offen.fehler, "nicht bestätigt, dass alle Loks stehen")
        self.assertIs(self.d.kern.gleisspannung, False)
        self.zentrale._verluste.clear()
        self.assertTrue(self.go().ok)
        self.assertEqual(self.faehrt(), [])

    def test_stopp_ueberholt_das_nullen(self):
        self.merkt_sich_fahrt()
        self.befehl("bekannte_loks", loks=[{"protokoll": "dcc", "adresse": a} for a in range(100, 600)])
        los = self.d.kern.befehl({"typ": "gleisspannung", "ein": True})
        start = time.monotonic()
        self.assertTrue(self.d.stopp())
        self.assertLess(time.monotonic() - start, 0.5)
        self.assertTrue(los.fertig.is_set() and not los.ok)
        vorher = len(self.angekommen())
        time.sleep(0.3)
        self.assertNotIn(z21.xbus(0x21, 0x81), self.angekommen()[vorher:])
        self.assertEqual(self.faehrt(), [])

    def test_liste_wird_geprueft_und_gilt_auch_beim_nur_lesen(self):
        for loks in (None, [3], [{"protokoll": "dcc"}], [{"protokoll": "dcc", "adresse": 1}] * 501):
            with self.assertRaises(ValueError):
                self.befehl("bekannte_loks", loks=loks)
        self.d.stoppen()
        self.d = self.dienst(nur_lesen=True)
        self.befehl("bekannte_loks", loks=self.gemerkt)
        time.sleep(0.2)
        self.assertEqual(self.schaltendes(), [])

    def schaltet(self, s):
        return not z21.Z21._ist_frage(s)

    def ziel(self, zentrale):
        return f"z21:127.0.0.1:{zentrale.port}"

    def funktionen(self, an):
        return {str(n): an and n == 3 for n in range(32)}

    def test_faehigkeiten_und_ablehnungen(self):
        z = self.d.stand()["zentrale"]
        self.assertEqual((z["art"], z["protokolle"], z["railcom"], z["ms2"], z["stopp_bestaetigt"]),
                         ("z21", ["mm", "dcc"], "block", False, True))
        for typ, felder, satz in (
                ("lok_tempo", {"protokoll": "mfx", "adresse": 3, "tempo": 1}, "kein mfx"),
                ("lok_funktion", {"protokoll": "mm", "adresse": 3, "nr": 5, "an": True}, "F0 bis F4"),
                ("exklusiv", {"profil": "ms2-lesen", "sekunden": 5}, "Märklin"),
                ("rahmen", {"id": 1, "daten": ""}, "Märklin"), ("mithoeren", {"an": True}, "Märklin"),
                ("zubehoer", {"protokoll": "dcc", "adresse": 1, "stellung": 2}, "Rot und Grün")):
            with self.assertRaisesRegex(ValueError, satz):
                self.befehl(typ, **felder)

    def test_nach_halt_faehrt_erst_nach_fahrt_frei_wieder(self):
        self.fahren()
        offen = self.d.kern.befehl({"typ": "halt"})
        self.assertTrue(offen.fertig.wait(2) and offen.ok)
        self.assertTrue(self.d.stand()["angehalten"])
        with self.assertRaisesRegex(ValueError, "Nothalt"):
            self.befehl("lok_tempo", **self.lok, tempo=100)
        self.strom(True)                                # obwohl der Strom an ist: erst Halt und Null
        time.sleep(0.2)
        self.assertEqual(self.faehrt(), [])
        self.assertFalse(self.d.stand()["angehalten"])

    def test_fahrt_frei_ohne_bestaetigte_null_bleibt_aus(self):
        self.fahren()
        self.assertTrue(self.d.stopp())
        self.zentrale.verliere(z21.xbus(0x80), 99)       # der Halt vor „Fahrt frei“ kommt nie an
        offen = self.d.kern.befehl({"typ": "gleisspannung", "ein": True})
        self.assertTrue(offen.fertig.wait(3))
        self.assertFalse(offen.ok)
        time.sleep(0.2)
        self.assertNotIn(z21.xbus(0x21, 0x81), self.angekommen()[-6:])
        self.assertFalse(self.zentrale.strom)

    def test_fahrt_frei_bei_verlorenen_paketen(self):
        self.fahren()
        self.assertTrue(self.d.stopp())
        self.zentrale.verliere(z21.xbus(0x80), 2)
        self.zentrale.verliere(bytes.fromhex("0a004000e413"), 1)
        self.strom(True)
        time.sleep(0.2)
        self.assertEqual(self.faehrt(), [])

    def test_stopp_wird_wiederholt(self):
        self.fahren()
        self.zentrale.verliere(z21.xbus(0x21, 0x80), 3)
        self.assertTrue(self.d.stopp())
        self.assertEqual(self.faehrt(), [])

    def test_richtung_unbekannt_wird_erst_erfragt(self):
        self.zentrale.lok(3)["rv"] = 0                   # steht, Richtung rückwärts
        self.strom(True)
        self.befehl("lok_tempo", **self.lok, tempo=500)
        self.lok_wartet(tempo=500, richtung="zurueck", bestaetigt=True)
        self.assertEqual(self.zentrale.lok(3)["rv"], 63 + 1)

    def test_richtung_nie_erfahren_faehrt_nichts(self):
        self.strom(True)
        self.zentrale.verliere(z21.get_lok_info(3), 99)
        self.befehl("lok_tempo", **self.lok, tempo=500)
        time.sleep(0.6)
        self.assertEqual(self.faehrt(), [])
        self.assertFalse(self.stand_lok()["bestaetigt"])
        self.assertFalse([s for s in self.angekommen() if s[4:6] == b"\xe4\x13"])

    def test_richtungswechsel_haelt_erst_an(self):
        self.fahren()
        self.befehl("lok_richtung", **self.lok, richtung="zurueck")
        self.lok_wartet(richtung="zurueck", tempo=0, bestaetigt=True)
        fahr = [s[8] for s in self.angekommen() if s[4:6] == b"\xe4\x13"]
        self.assertEqual(fahr[-2:], [0x80, 0x00])

    def test_melder_weichen_und_abonnements(self):
        self.befehl("zubehoer", protokoll="dcc", adresse=5, stellung=1, schaltzeit_ms=0)
        self.assertTrue(warte_bis(lambda: self.zentrale.weichen.get(4) == 2))
        self.assertTrue(warte_bis(lambda: z21.xbus(0x53, 0, 4, 0x81) in self.angekommen()))
        self.zentrale.melde_rbus(1, 3, True)
        self.zentrale.melde_can(7, 2, 0, True)
        self.assertTrue(warte_bis(lambda: len(self.d.stand()["melder"]) == 2))
        stand = {}
        einarbeiten(stand, self.d.stand())
        for m in list(self.meldungen):
            if m["typ"].startswith("melder"):
                einarbeiten(stand, m)
        self.assertEqual({(n["adresse"], tuple(n["belegt"]).index(True) + 1) for n in stand["melder"]},
                         {("rbus:1", 3), ("can:7:2", 1)})
        for a in range(1, 19):                           # nur 16 Loks meldet die Z21: die ältesten werden unbekannt
            self.befehl("lok_tempo", protokoll="dcc", adresse=a, tempo=0)
        self.assertTrue(warte_bis(lambda: self.d.kern.loks[nummer(18)]["tempo"] == 0))
        self.assertTrue(warte_bis(lambda: self.stand_lok(1)["tempo"] is None))

    def test_mm_und_dcc_sind_dieselbe_adresse(self):
        self.strom(True)
        self.befehl("lok_tempo", protokoll="mm", adresse=3, tempo=500)
        self.assertTrue(warte_bis(lambda: self.faehrt() == [3]))
        self.befehl("lok_richtung", protokoll="dcc", adresse=3, richtung="zurueck")
        self.lok_wartet(richtung="zurueck", tempo=0)
        self.assertIsNone(self.d.kern.lok_meldung(nummer(3, "mm"))["tempo"])


class DccExAnlage(Sicherheit, Anlage):
    BUS = "sim:dccex"

    def schaltet(self, text):
        return not dccex._FRAGEN.fullmatch(text)

    def ziel(self, zentrale):
        return f"dccex:127.0.0.1:{zentrale.port}"

    def funktionen(self, an):
        return {str(n): an and n == 3 for n in range(29)}

    def test_verlorener_halt_zeigt_keine_fahrende_lok_als_stehend(self):
        self.strom(True)
        self.befehl("lok_tempo", **self.lok, tempo=300)
        nummer = lokformat.can_id(self.lok)
        self.assertTrue(warte_bis(lambda: self.faehrt() and (self.d.kern.loks.get(nummer) or {}).get("tempo")))
        self.stumm(True)                                 # der Halt und seine Rückfrage gehen verloren
        self.d.kern.befehl({"typ": "halt"})
        time.sleep(0.15)
        self.stumm(False)
        with self.d.kern.sperre:                         # nur das Lebenszeichen kommt noch an
            self.d.kern.treiber.auswerten(self.d.kern, "iDCC-EX V-5.0.0 / ATTRAPPE")
            self.assertNotEqual(self.d.kern.loks[nummer]["tempo"], 0)

    def test_faehigkeiten_und_ablehnungen(self):
        z = self.d.stand()["zentrale"]
        self.assertEqual((z["art"], z["protokolle"], z["funktion_max"], z["ms2"]), ("dccex", ["dcc"], 28, False))
        for typ, felder, satz in (("lok_tempo", {"protokoll": "mm", "adresse": 3, "tempo": 1}, "kein mm"),
                                  ("lok_funktion", {**self.lok, "nr": 29, "an": True}, "F0 bis F28"),
                                  ("zubehoer", {"protokoll": "mm", "adresse": 1, "stellung": 0}, "nur DCC"),
                                  ("exklusiv", {"profil": "ms2-lesen", "sekunden": 5}, "Märklin")):
            with self.assertRaisesRegex(ValueError, satz):
                self.befehl(typ, **felder)

    def test_bekannte_loks_braucht_dccex_nicht(self):
        self.befehl("bekannte_loks", loks=[{"protokoll": "dcc", "adresse": a} for a in (7, 8)])
        self.strom(True)
        time.sleep(0.2)
        self.assertFalse([t for t in self.schaltendes() if t.startswith("<t ")])

    def test_fahrt_frei_haelt_auch_unbekannte_loks(self):
        self.zentrale.lok(9)[0] = 0x80 | 50             # die Zentrale merkt sich ein Tempo, der Dienst weiß nichts
        self.strom(True)
        time.sleep(0.1)
        self.assertEqual(self.faehrt(), [])

    def test_sensoren_und_zubehoer(self):
        self.zentrale.melde_sensor(12, True)
        self.assertTrue(warte_bis(lambda: any(n["adresse"] == "dccex:12" and n["belegt"] == [True]
                                              for n in self.d.stand()["melder"])))
        self.befehl("zubehoer", protokoll="dcc", adresse=5, stellung=1)
        self.assertTrue(warte_bis(lambda: self.zentrale.weichen.get(5) == 1))

    def test_seriell(self):
        zentrale = AttrappeDccEx(seriell=True)
        self.addCleanup(zentrale.beenden)
        d = CanDienst(f"dccex:{zentrale.pfad}", port=0, zeiten=SCHNELL, verlust=0.6)
        d.starten()
        self.addCleanup(d.stoppen)
        self.assertTrue(warte_bis(lambda: d.kern.bus_ok), d.kern.bus_text)
        d.befehl({"typ": "lok_tempo", **self.lok, "tempo": 0})
        self.assertTrue(d.stopp())
        self.assertIn("<0>", zentrale.gesendet)




def load_tests(loader, tests, muster):
    """`Anlage` selbst ist nur die Basis."""
    return unittest.TestSuite(loader.loadTestsFromTestCase(k)
                              for k in (Bytes, Maerklin, Z21Anlage, DccExAnlage))


if __name__ == "__main__":
    unittest.main()
