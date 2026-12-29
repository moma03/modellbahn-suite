"""Nichts gilt, bevor die Zentrale es bestätigt hat – am Kern ohne Threads, für alle drei Treiber.
Gesendet wird in eine Liste; die Berichte der Zentrale spielt der Test selbst."""
import unittest

from gemeinsam import lokformat
from hub.can import bus as can
from hub.can import dccex, z21
from hub.can.kern import Kern

LOK = {"protokoll": "dcc", "adresse": 3}
NR = lokformat.can_id(LOK)
STOPP_OFFEN = "STOPP ist noch nicht bestätigt"


class Uhr:
    t = 100.0

    def __call__(self):
        return self.t


class Faelle:
    """Basis: ein Kern, dessen Treiber nur mitschreibt."""

    def setUp(self):
        self.uhr, self.gesendet, self.fehler = Uhr(), [], None
        self.kern = Kern(self.treiber(), uhr=self.uhr)

        def senden(befehl, stand=None):
            if self.fehler and self.fehler(befehl):
                self.fehler = None
                raise can.BusFehler("Kabel ab")
            self.gesendet.append(befehl)
            return befehl

        self.kern.treiber.senden = senden
        self.kern.bus_status(True, "ok")
        self.befehl("bekannte_loks", loks=[])
        self.richtung(1)                 # die Richtung ist bekannt, sonst wird erst gefragt

    def befehl(self, typ, **felder):
        return self.kern.befehl({"typ": typ, **felder}, quelle="test")

    def laufen(self):
        for _ in range(100):
            self.uhr.t += 0.01
            self.kern.schritt()

    def spaeter(self, sekunden):
        self.uhr.t += sekunden
        self.kern.takt()
        self.laufen()

    def arten(self, art):
        return [b for b in self.gesendet if b.art == art]

    def aus_bis_zum_ende(self, offen):
        for _ in range(20):
            if offen.fertig.is_set():
                return
            self.spaeter(3)

    def neu_verbunden(self):
        self.kern.bus_status(False, "weg")
        self.gesendet.clear()
        self.kern.bus_status(True, "da")
        self.spaeter(0.1)

    def strom_aus(self):
        offen = self.befehl("gleisspannung", ein=False)
        self.laufen()
        self.strom(False)
        self.assertTrue(offen.ok)

    def go_gesendet(self):
        offen = self.befehl("gleisspannung", ein=True)
        for _ in range(3):
            self.laufen()
            if self.kern.treiber.go_erst_nach_halt and not self.arten("go"):
                self.alle_halt()
                self.tempo(0)
        self.assertEqual(len(self.arten("go")), 1)
        return offen

    # ------------------------------------------------ STOPP und „Fahrt frei“

    def test_fahrt_frei_beantwortet_keinen_stopp(self):
        stopp = self.befehl("gleisspannung", ein=False)
        self.laufen()
        with self.assertRaisesRegex(ValueError, STOPP_OFFEN):
            self.befehl("gleisspannung", ein=True)
        self.strom(True)                                 # eine Bestätigung des anderen Werts zählt nicht
        self.assertFalse(stopp.fertig.is_set())
        self.spaeter(2)
        self.assertGreater(len(self.arten("stop")), 1)   # STOPP wird weiter wiederholt
        self.assertEqual(self.arten("go"), [])
        self.strom(False)
        self.assertTrue(stopp.ok)
        self.assertIs(self.kern.gleisspannung, False)

    def test_wartende_wiederholung_bleibt(self):
        stopp = self.befehl("gleisspannung", ein=False)
        self.laufen()
        self.uhr.t += 2
        self.kern.takt()                                 # Wiederholung liegt in der Schlange
        self.assertRaises(ValueError, self.befehl, "gleisspannung", ein=True)
        self.laufen()
        self.assertEqual(len(self.arten("stop")), 2)
        self.assertFalse(stopp.fertig.is_set())

    def test_nach_endgueltig_unbestaetigtem_stopp_geht_fahrt_frei(self):
        stopp = self.befehl("gleisspannung", ein=False)
        self.laufen()
        self.aus_bis_zum_ende(stopp)
        self.assertFalse(stopp.ok)
        self.befehl("gleisspannung", ein=True)

    def test_zweiter_stopp_laesst_den_ersten_stehen(self):
        erster = self.befehl("gleisspannung", ein=False)
        zweiter = self.befehl("gleisspannung", ein=False)
        self.assertFalse(erster.fertig.is_set())
        self.laufen()
        self.strom(False)
        self.assertTrue(erster.ok and zweiter.ok)

    def test_stopp_bricht_laufendes_fahrt_frei_ab(self):
        self.strom_aus()
        go = self.go_gesendet()
        stopp = self.befehl("gleisspannung", ein=False)
        self.assertTrue(go.fertig.is_set())
        self.assertFalse(go.ok)
        self.assertIn("STOPP", go.fehler)
        self.strom(True)
        self.assertFalse(stopp.fertig.is_set())
        self.laufen()
        self.strom(False)
        self.assertTrue(stopp.ok)
        self.assertFalse(go.ok)

    # ------------------------------------------------ nach dem Verbindungsverlust: Anhalten ja, Anfahren nie

    ANHALTEN = (("stop", "gleisspannung", {"ein": False}), ("halt", "halt", {}), ("nothalt", "lok_nothalt", LOK),
                ("tempo", "lok_tempo", dict(LOK, tempo=0)))

    def bestaetigen(self, art):
        {"stop": lambda: self.strom(False), "halt": self.alle_halt, "nothalt": self.nothalt,
         "tempo": lambda: self.tempo(0)}[art]()

    def test_anhalten_wird_nachgeholt(self):
        for gesendet in (True, False):                   # schon unterwegs oder noch in der Schlange
            for art, typ, felder in self.ANHALTEN:
                with self.subTest(art, gesendet=gesendet):
                    self.setUp()
                    offen = self.befehl(typ, **felder)
                    if gesendet:
                        self.laufen()
                    self.neu_verbunden()
                    if offen:
                        self.assertTrue(offen.fertig.is_set())
                        self.assertFalse(offen.ok)
                    self.assertEqual(self.gesendet[0].art, art)
                    self.assertFalse(self.gesendet[0].wert)
                    self.bestaetigen(art)
                    if offen:
                        self.assertFalse(offen.ok)       # nie nachträglich „ok“
                    self.neu_verbunden()
                    self.assertEqual(self.arten(art), [])

    def test_nachgeholt_vor_abfragen_und_aus(self):
        self.gehupt()
        self.hupe(False)
        self.befehl("gleisspannung", ein=False)
        self.kern.bus_status(False, "weg")
        self.gesendet.clear()
        self.kern.bus_status(True, "da")
        self.befehl("lok_abfrage", **LOK)
        self.uhr.t += 0.1
        self.kern.takt()
        self.laufen()
        self.assertEqual(self.gesendet[0].art, "stop")
        self.assertTrue(self.aus())

    def test_nachgeholter_stopp_sperrt_fahrt_frei(self):
        self.befehl("gleisspannung", ein=False)
        self.neu_verbunden()
        with self.assertRaisesRegex(ValueError, STOPP_OFFEN):
            self.befehl("gleisspannung", ein=True)
        self.strom(False)
        self.assertIs(self.kern.gleisspannung, False)
        self.befehl("gleisspannung", ein=True)

    def test_zweiter_verlust_waehrend_des_nachholens(self):
        self.befehl("gleisspannung", ein=False)
        self.befehl("lok_tempo", **LOK, tempo=0)
        for _ in range(3):
            self.neu_verbunden()
            self.assertTrue(self.arten("stop") and self.arten("tempo"))

    def test_bestaetigter_stopp_verschluckt_das_nullen_nicht(self):
        self.befehl("gleisspannung", ein=False)
        self.befehl("lok_tempo", **LOK, tempo=0)
        self.kern.bus_status(False, "weg")
        self.gesendet.clear()
        self.kern.bus_status(True, "da")
        self.kern.schritt()
        self.strom(False)                                # die Antwort kommt, bevor das Tempo 0 gesendet ist
        self.laufen()
        self.assertTrue(self.arten("tempo"))

    def test_nach_60_sekunden_nicht_mehr(self):
        for spaeter, erwartet in ((59, 1), (61, 0)):
            with self.subTest(spaeter):
                self.setUp()
                self.befehl("gleisspannung", ein=False)
                self.kern.bus_status(False, "weg")
                self.uhr.t += spaeter
                self.kern.bus_status(True, "da")
                self.laufen()
                self.assertEqual(len(self.arten("stop")), erwartet)

    def test_ein_neuerer_befehl_ersetzt_das_anhalten(self):
        stopp = self.befehl("gleisspannung", ein=False)  # endgültig ohne Antwort, dann doch „Fahrt frei“
        self.aus_bis_zum_ende(stopp)
        self.befehl("gleisspannung", ein=True)
        self.neu_verbunden()
        self.assertEqual(self.arten("stop"), [])
        self.setUp()
        self.befehl("lok_tempo", **LOK, tempo=0)
        self.befehl("lok_tempo", **LOK, tempo=300)
        self.neu_verbunden()
        self.assertEqual(self.arten("tempo") + self.arten("go"), [])

    def test_anfahren_und_stellen_verfaellt(self):
        self.befehl("lok_tempo", **LOK, tempo=300)
        self.befehl("lok_funktion", **LOK, nr=0, an=True)
        self.befehl("zubehoer", protokoll="dcc", adresse=1, stellung=0)
        self.neu_verbunden()
        self.befehl("lok_richtung", **LOK, richtung="zurueck")
        self.assertFalse([b for b in self.gesendet if b.art in ("tempo", "funktion", "zubehoer", "go") and b.wert])

    def test_nur_lesen_holt_nichts_nach(self):
        self.kern.nur_lesen = True
        self.assertRaises(ValueError, self.befehl, "gleisspannung", ein=False)
        self.neu_verbunden()
        self.assertEqual(self.gesendet, [])

    # ------------------------------------------------ gleicher Schlüssel, anderer Wert

    def test_neuer_wert_ist_ein_neues_warten(self):
        for schl, befehle in ((("tempo", NR, None), [("lok_tempo", {"tempo": 0}), ("lok_tempo", {"tempo": 200})]),
                              (("funktion", NR, 3), [("lok_funktion", {"nr": 3, "an": True}),
                                                     ("lok_funktion", {"nr": 3, "an": False})]),
                              (("richtung", NR, None), [("lok_richtung", {"richtung": "zurueck"}),
                                                        ("lok_richtung", {"richtung": "vor"})])):
            with self.subTest(schl[0]):
                self.befehl(befehle[0][0], **LOK, **befehle[0][1])
                erstes = self.kern._offen[schl]
                self.befehl(befehle[1][0], **LOK, **befehle[1][1])
                self.assertIsNot(self.kern._offen[schl], erstes)
                self.assertTrue(erstes.fertig.is_set())
                self.assertFalse(erstes.ok)

    # ------------------------------------------------ „aus“ einer Momentfunktion

    def hupe(self, an, **mehr):
        self.befehl("lok_funktion", **LOK, nr=3, an=an, **mehr)
        self.laufen()

    def aus(self):
        return [b for b in self.arten("funktion") if b.nr == 3 and not b.wert]

    def an(self):
        return [b for b in self.arten("funktion") if b.nr == 3 and b.wert]

    def gehupt(self):
        self.hupe(True, hoechstens_s=2)
        self.funktion(1)

    def bis_bestaetigt(self):
        """Nach dem neuen Verbinden kommt „aus“, bis die Zentrale es bestätigt, und nie ein „an“."""
        self.neu_verbunden()
        self.assertTrue(self.aus())
        self.gesendet.clear()
        for _ in range(3):
            self.spaeter(6)
        self.assertTrue(self.aus())
        self.funktion(0)
        self.gesendet.clear()
        self.neu_verbunden()
        self.spaeter(30)
        self.assertEqual(self.aus() + self.an(), [])

    def test_loslassen_und_verbindung_weg(self):
        self.gehupt()
        self.hupe(False)
        self.bis_bestaetigt()

    def test_zeit_abgelaufen_und_verbindung_weg(self):
        self.gehupt()
        self.spaeter(3)
        self.assertTrue(self.aus())
        self.bis_bestaetigt()

    def test_verbindung_weg_bevor_gesendet(self):
        self.gehupt()
        self.befehl("lok_funktion", **LOK, nr=3, an=False)
        self.bis_bestaetigt()

    def test_wieder_eingeschaltet_vergisst_das_aus(self):
        self.gehupt()
        self.hupe(False)
        self.hupe(True)                                  # jetzt ohne Zeit: soll an bleiben
        self.funktion(1)
        self.neu_verbunden()
        self.spaeter(30)
        self.assertEqual(self.aus() + self.an(), [])

    def test_aus_draengelt_nicht_vor_stopp(self):
        self.gehupt()
        self.hupe(False)
        self.kern.bus_status(False, "weg")
        self.gesendet.clear()
        self.kern.bus_status(True, "da")
        self.uhr.t += 0.1
        self.kern.takt()
        self.befehl("gleisspannung", ein=False)
        self.laufen()
        self.assertEqual([b.art for b in self.gesendet][:2], ["stop", "funktion"])

    # ------------------------------------------------ Schaltimpuls

    def test_strom_aus_der_weiche_geht_nicht_verloren(self):
        self.befehl("zubehoer", protokoll="dcc", adresse=1, stellung=0)
        self.kern.schritt()                              # nur „an“, die Schaltzeit läuft noch
        self.fehler = lambda b: b.art == "zubehoer" and not b.strom
        self.spaeter(5)
        self.assertFalse(self.kern.bus_ok)
        self.kern.bus_status(True, "da")
        self.spaeter(1)
        self.assertEqual([b.strom for b in self.arten("zubehoer")], [True, False])


class Maerklin(Faelle, unittest.TestCase):
    def treiber(self):
        return can.SimBus()

    def strom(self, ein):
        self.kern.e_spannung(ein, True)

    def alle_halt(self):
        self.kern.e_halt(True)

    def nothalt(self):
        self.kern.e_nothalt(NR, True)

    def tempo(self, wert):
        self.kern.e_tempo(NR, wert, True)

    def richtung(self, wert):
        self.kern.e_richtung(NR, wert, True)

    def funktion(self, wert):
        self.kern.e_funktion(NR, 3, wert, True)

    def test_fremdes_fahrt_frei_streicht_unseren_stopp_nicht(self):
        stopp = self.befehl("gleisspannung", ein=False)
        self.kern.e_spannung(True, False)
        self.assertFalse(stopp.fertig.is_set())
        self.laufen()
        self.assertTrue(self.arten("stop"))
        self.strom(False)
        self.assertTrue(stopp.ok)

    def test_nach_bestaetigtem_fahrt_frei_wartet_keines_mehr(self):
        self.strom_aus()
        erstes = self.go_gesendet()
        self.befehl("gleisspannung", ein=True)           # zweimal gedrückt, die Antwort aufs erste kommt gleich
        self.strom(True)
        self.assertTrue(erstes.ok)
        self.gesendet.clear()
        self.laufen()
        self.assertEqual(self.arten("go"), [])           # sonst ginge es nach einem fremden STOPP noch raus


class Berichtend(Faelle):
    def strom(self, ein):
        self.kern.e_strom(ein)

    def alle_halt(self):
        self.kern.e_alle_halt()

    def nothalt(self):
        self.tempo(0)

    def tempo(self, wert):
        self.kern.e_lok(NR, wert, None, {})

    def richtung(self, wert):
        self.kern.e_lok(NR, 0, wert, {})

    def funktion(self, wert):
        self.kern.e_lok(NR, None, None, {3: wert})


class Z21(Berichtend, unittest.TestCase):
    def treiber(self):
        return z21.Z21("127.0.0.1")


class DccEx(Berichtend, unittest.TestCase):
    def treiber(self):
        return dccex.DccEx("127.0.0.1")


if __name__ == "__main__":
    unittest.main()
