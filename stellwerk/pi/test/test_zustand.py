import unittest

from netz.konfig import Hotspot, Wlan
from .hilfen import FEST, Welt, konfig


class Kabel(unittest.TestCase):
    def test_laufendes_netz_bleibt_beim_start_unberuehrt(self):
        w = Welt()
        w.schritt(200)
        self.assertEqual(w.arten(), [])
        self.assertTrue(w.w.lan_ok)

    def test_kabel_umgesteckt_holt_neue_adresse(self):
        w = Welt()
        w.schritt(5)
        w.kabel_umstecken(dhcp_adresse="192.168.5.7/24")
        w.schritt(3)
        self.assertIn("lan_dhcp", w.arten())
        self.assertEqual(w.sim.adresse, "192.168.5.7/24")
        self.assertTrue(w.w.lan_ok)

    def test_gezogenes_kabel_gibt_adresse_frei_und_wlan_uebernimmt(self):
        # 20.12.2026: Adresse und Route am leeren Kabel blieben stehen, der Pi war per WLAN nicht erreichbar
        for k in (konfig(wlan=Wlan(True, "Heimnetz", "passwort123")), konfig(lan=FEST, wlan=Wlan(True, "Heimnetz", "passwort123"))):
            w = Welt(k)
            w.schritt(10)
            w.sim.kabel = False
            w.schritt(2)
            self.assertIsNone(w.sim.adresse)
            self.assertFalse(w.sim.dhcp_laeuft)
            self.assertTrue(w.w.wlan_ok)
            w.schritt(60)
            self.assertEqual(w.arten().count("lan_loesen"), 1)
            w.sim.kabel = True
            w.schritt(5)
            self.assertTrue(w.w.lan_ok)

    def test_start_ohne_kabel_mit_fester_adresse_von_ifupdown(self):
        w = Welt(konfig(lan=FEST), kabel=False, adresse=None, dhcp_laeuft=False)
        w.schritt(3)
        self.assertEqual(w.arten(), [])
        w.sim.adresse = "192.168.1.50/24"                  # ifupdown kommt erst nach uns
        w.schritt(2)
        self.assertEqual(w.arten(), ["lan_loesen"])
        self.assertIsNone(w.sim.adresse)

    def test_ohne_lease_nach_30s_linklocal_und_danach_wieder_weg(self):
        w = Welt()
        w.schritt(5)
        w.kabel_umstecken(dhcp_antwortet=False, adresse=None)
        w.schritt(29)
        self.assertFalse(w.sim.linklocal)
        w.schritt(4)
        self.assertTrue(w.sim.linklocal)
        self.assertFalse(w.w.lan_ok)
        w.sim.dhcp_antwortet = True
        w.schritt(3)
        self.assertFalse(w.sim.linklocal)
        self.assertTrue(w.w.lan_ok)

    def _fest_start(self, **sim):
        # frisch gestartet, nichts konfiguriert: der Wächter richtet das Kabel nach den Einstellungen ein
        return Welt(konfig(lan=FEST), adresse=None, dhcp_laeuft=False, **sim)

    def test_feste_adresse_mit_erreichbarem_router(self):
        w = self._fest_start()
        w.schritt(3)
        self.assertEqual(w.sim.adresse, "192.168.1.50/24")
        self.assertTrue(w.w.lan_ok)
        self.assertEqual(w.sim.lan_modus, "fest")

    def test_feste_adresse_toter_router_dhcp_ersatz_und_rueckkehr(self):
        w = self._fest_start(gateway_antwortet=False)
        w.schritt(3)
        self.assertEqual(w.sim.lan_modus, "notfall-dhcp")
        self.assertIn("Router 192.168.1.1 antwortet nicht", w.meldungen())
        self.assertIn("Adresse jetzt per DHCP", w.meldungen())
        self.assertEqual(w.sim.adresse, "10.0.20.60/24")
        self.assertTrue(w.w.lan_ok)
        self.assertEqual(w.k.lan, FEST)                    # gespeicherte Einstellung bleibt
        w.kabel_umstecken(gateway_antwortet=True)          # nächster Kabelwechsel: es wird wieder die feste versucht
        w.schritt(3)
        self.assertEqual(w.sim.lan_modus, "fest")
        self.assertEqual(w.sim.adresse, "192.168.1.50/24")
        self.assertEqual(w.meldungen(), "")

    def test_doppelte_adresse_wird_nicht_gesetzt(self):
        w = self._fest_start(doppelt_mac="aa:bb:cc:dd:ee:ff")
        w.schritt(3)
        self.assertNotIn("lan_fest", w.arten())
        self.assertIn("Adresse 192.168.1.50 ist schon vergeben (MAC aa:bb:cc:dd:ee:ff)", w.meldungen())
        self.assertEqual(w.sim.lan_modus, "notfall-dhcp")

    def test_fest_ohne_router_genuegt_das_kabel(self):
        w = Welt(konfig(lan=FEST.__class__("fest", "192.168.1.50/24", "", ())), adresse=None, dhcp_laeuft=False,
                 gateway_antwortet=False)
        w.schritt(3)
        self.assertEqual(w.sim.lan_modus, "fest")
        self.assertTrue(w.w.lan_ok)

    def test_pruefung_haengt_wird_zum_fehlschlag(self):
        w = self._fest_start()
        w.sim.pruefung = None
        orig = w.sim.ausfuehren
        w.sim.ausfuehren = lambda a: None if a.art == "lan_pruefen" else orig(a)   # System meldet nie zurück
        w.schritt(60)
        self.assertIn("lan_dhcp", w.arten())

    def test_geaenderte_lan_einstellung_wird_angewendet(self):
        w = Welt()
        w.schritt(3)
        w.aendere(konfig(lan=FEST))
        w.schritt(4)
        self.assertEqual(w.sim.adresse, "192.168.1.50/24")

    def test_feste_adresse_wird_beim_start_auch_geprueft_wenn_sie_schon_gesetzt_ist(self):
        # ausgeschaltet umgesteckt: ifupdown setzt die alte Adresse, sie passt aber nicht mehr zum Netz
        w = Welt(konfig(lan=FEST), adresse="192.168.1.50/24", dhcp_laeuft=False, gateway_antwortet=False, dhcp_antwortet=False)
        w.schritt(89)
        self.assertEqual(w.arten()[:2], ["lan_pruefen", "lan_dhcp"])
        self.assertFalse(w.w.lan_ok)
        w.schritt(5)
        self.assertIn("hotspot_starten", w.arten())

    def test_nach_dienstneustart_wird_die_adresse_wieder_verlaengert_ohne_abbruch(self):
        w = Welt(dhcp_laeuft=False)
        w.schritt(5)
        self.assertEqual(w.arten(), ["lan_dhcp"])
        self.assertFalse(w.sim.aktionen[0].daten["leeren"])
        self.assertEqual(w.sim.adresse, "10.0.20.60/24")
        self.assertTrue(w.w.lan_ok)

    def test_abgelaufene_adresse_wird_neu_geholt(self):
        w = Welt()
        w.schritt(5)
        w.sim.adresse, w.sim.dhcp_laeuft = None, False
        w.schritt(25)
        self.assertEqual(w.arten(), ["lan_dhcp"])
        self.assertTrue(w.w.lan_ok)

    def test_gestorbener_dhclient_wird_ersetzt(self):
        w = Welt()
        w.schritt(3)
        w.kabel_umstecken()
        w.schritt(3)
        w.sim.dhcp_laeuft = False
        w.schritt(25)
        self.assertEqual(w.arten().count("lan_dhcp"), 2)
        self.assertTrue(w.w.lan_ok)


class Hotspots(unittest.TestCase):
    def kein_netz(self, **kw):
        return Welt(kabel=False, adresse=None, **kw)

    def test_notfall_start_fruehestens_nach_90_s(self):
        w = self.kein_netz()
        w.schritt(89)
        self.assertFalse(w.sim.hotspot_soll)
        w.schritt(2)
        self.assertTrue(w.sim.hotspot_soll)

    def test_kein_hotspot_solange_netz_laeuft(self):
        w = Welt()
        w.schritt(300)
        self.assertFalse(w.sim.hotspot_soll)

    def test_notfall_stoppt_wenn_lan_ok_und_keine_geraete(self):
        w = self.kein_netz()
        w.schritt(92)
        self.assertTrue(w.sim.hotspot_soll)
        w.sim.kabel, w.sim.adresse, w.sim.dhcp_laeuft = True, None, True
        w.schritt(100)
        self.assertTrue(w.sim.hotspot_soll)               # noch keine 2 min ohne Gerät
        w.schritt(40)
        self.assertFalse(w.sim.hotspot_soll)

    def test_notfall_bleibt_mit_angemeldetem_geraet(self):
        w = self.kein_netz()
        w.schritt(92)
        w.sim.geraete = [{"mac": "aa:aa:aa:aa:aa:aa", "ip": "10.60.60.20", "name": "iPad"}]
        w.sim.kabel, w.sim.adresse = True, None
        w.schritt(400)
        self.assertTrue(w.sim.hotspot_soll)

    def test_immer_laeuft_sofort_trotz_netz(self):
        w = Welt(konfig(hotspot=Hotspot("immer", "Stellwerk", "abcdefgh23")))
        w.schritt(3)
        self.assertTrue(w.sim.hotspot_soll)
        w.schritt(500)
        self.assertTrue(w.sim.hotspot_soll)

    def test_aus(self):
        w = Welt(konfig(hotspot=Hotspot("aus", "Stellwerk", "abcdefgh23")), kabel=False, adresse=None)
        w.schritt(500)
        self.assertFalse(w.sim.hotspot_soll)

    def test_adapter_ohne_ap_keine_hotspot(self):
        w = self.kein_netz(wlan_ap=False)
        w.schritt(200)
        self.assertFalse(w.sim.hotspot_soll)
        self.assertIn("kann keinen Hotspot", w.meldungen())

    def test_adapter_einstecken_und_ziehen(self):
        w = self.kein_netz(wlan_name=None)
        w.schritt(200)
        self.assertFalse(w.sim.hotspot_soll)
        self.assertIn("Ohne WLAN-Adapter", w.meldungen())
        w.sim.wlan_name = "wlan0"
        w.schritt(3)
        self.assertTrue(w.sim.hotspot_soll)
        w.sim.wlan_name = None
        w.schritt(2)
        self.assertFalse(w.sim.hotspot_soll)               # hotspot_stoppen wurde ausgelöst
        w.sim.wlan_name = "wlan0"
        w.schritt(3)
        self.assertTrue(w.sim.hotspot_soll)

    def test_prozess_stirbt_neustart_mit_wachsender_pause(self):
        w = self.kein_netz()
        w.schritt(92)
        w.sim.hotspot_stirbt()
        w.schritt(1)
        n1 = w.arten().count("hotspot_starten")
        self.assertIn("ausgefallen", w.meldungen())
        w.schritt(2)
        self.assertEqual(w.arten().count("hotspot_starten"), n1)           # Pause 3 s
        w.schritt(3)
        self.assertEqual(w.arten().count("hotspot_starten"), n1 + 1)
        w.sim.hotspot_stirbt()
        w.schritt(5)
        self.assertEqual(w.arten().count("hotspot_starten"), n1 + 1)       # jetzt 6 s
        w.schritt(3)
        self.assertEqual(w.arten().count("hotspot_starten"), n1 + 2)


class WlanClient(unittest.TestCase):
    def wlan(self, pw, **sim):
        return konfig(wlan=Wlan(True, "Heimnetz", pw)), sim

    def test_verbindet_beim_start(self):
        k, _ = self.wlan("passwort123")
        w = Welt(k, kabel=False, adresse=None)
        w.schritt(3)
        self.assertTrue(w.w.wlan_ok)
        w.schritt(300)
        self.assertFalse(w.sim.hotspot_soll)

    def test_falsches_passwort_aus_dem_hotspot_zurueck_in_den_hotspot(self):
        w = Welt(kabel=False, adresse=None)
        w.schritt(95)
        self.assertTrue(w.sim.hotspot_soll)
        w.aendere(konfig(wlan=Wlan(True, "Heimnetz", "falsches-pw1")))
        w.schritt(2)
        self.assertFalse(w.sim.hotspot_soll)
        self.assertIn("Passwort", w.meldungen())
        w.schritt(8)
        self.assertTrue(w.sim.hotspot_soll)
        self.assertIn("Passwort", w.meldungen())           # Meldung bleibt für die Seite stehen

    def test_richtiges_passwort_aus_dem_hotspot(self):
        w = Welt(kabel=False, adresse=None)
        w.schritt(95)
        w.aendere(konfig(wlan=Wlan(True, "Heimnetz", "passwort123")))
        w.schritt(5)
        self.assertTrue(w.w.wlan_ok)
        self.assertFalse(w.sim.hotspot_soll)
        self.assertEqual(w.meldungen(), "")

    def test_netz_nicht_da_timeout_dann_hotspot_und_nach_3_min_neuer_versuch(self):
        k, _ = self.wlan("passwort123")
        w = Welt(k, kabel=False, adresse=None, netze={})
        w.schritt(40)
        self.assertFalse(w.sim.hotspot_soll)
        w.schritt(15)
        self.assertTrue(w.sim.hotspot_soll)
        self.assertIn("Keine Verbindung zum WLAN", w.meldungen())
        w.sim.netze["Heimnetz"] = "passwort123"
        w.schritt(170)
        self.assertTrue(w.sim.hotspot_soll)                # noch keine 3 min ohne Gerät
        w.schritt(25)
        self.assertTrue(w.w.wlan_ok)
        self.assertFalse(w.sim.hotspot_soll)

    def test_wlan_aus_trennt(self):
        k, _ = self.wlan("passwort123")
        w = Welt(k, kabel=False, adresse=None)
        w.schritt(3)
        w.aendere(konfig())
        w.schritt(3)
        self.assertIn("wlan_trennen", w.arten())
        self.assertFalse(w.w.wlan_ok)

    def test_netz_erst_spaeter_da_wird_auch_neben_dem_kabel_wieder_versucht(self):
        for art in ("notfall", "aus"):
            w = Welt(konfig(wlan=Wlan(True, "Spaeter", "passwort123"), hotspot=Hotspot(art=art, passwort="abcdefgh23")))
            w.schritt(50)
            self.assertIn("nicht gefunden", w.meldungen())
            w.sim.netze["Spaeter"] = "passwort123"
            w.schritt(65)
            self.assertTrue(w.w.wlan_ok)
            self.assertEqual(w.meldungen(), "")


if __name__ == "__main__":
    unittest.main()
