import json
import os
import stat
import tempfile
import unittest
from pathlib import Path

from netz import konfig as kf
from netz.konfig import KonfigFehler, pruefe


def ok(**teile):
    return pruefe(teile, kf.Konfig(hotspot=kf.Hotspot(passwort="abcdefgh23")))


def fehler(feld=None, **teile):
    with unittest.TestCase().assertRaises(KonfigFehler) as c:
        ok(**teile)
    if feld:
        unittest.TestCase().assertEqual(c.exception.feld, feld)
    return c.exception


class Pruefung(unittest.TestCase):
    def test_standard_ist_gueltig(self):
        k = ok()
        self.assertEqual((k.lan.art, k.hotspot.art, k.land), ("dhcp", "notfall", "DE"))

    def test_feste_adresse(self):
        k = ok(lan={"art": "fest", "adresse": "192.168.1.50/24", "gateway": "192.168.1.1", "dns": ["1.1.1.1", ""]})
        self.assertEqual((k.lan.adresse, k.lan.gateway, k.lan.dns), ("192.168.1.50/24", "192.168.1.1", ("1.1.1.1",)))

    def test_dns_als_text(self):
        k = ok(lan={"art": "fest", "adresse": "192.168.1.50/24", "dns": "1.1.1.1, 9.9.9.9"})
        self.assertEqual(k.lan.dns, ("1.1.1.1", "9.9.9.9"))

    def test_adressfehler(self):
        for adr, feld in [("192.168.1.0/24", "lan.adresse"), ("192.168.1.255/24", "lan.adresse"), ("192.168.1.50", "lan.adresse"),
                          ("999.1.1.1/24", "lan.adresse"), ("192.168.1.50/31", "lan.adresse"), ("169.254.3.4/16", "lan.adresse"),
                          ("127.0.0.1/8", "lan.adresse"), ("10.60.60.5/24", "lan.adresse"), ("::1/64", "lan.adresse")]:
            with self.subTest(adr):
                fehler(feld, lan={"art": "fest", "adresse": adr})

    def test_gateway_muss_ins_netz(self):
        fehler("lan.gateway", lan={"art": "fest", "adresse": "192.168.1.50/24", "gateway": "192.168.2.1"})
        fehler("lan.gateway", lan={"art": "fest", "adresse": "192.168.1.50/24", "gateway": "192.168.1.50"})
        fehler("lan.gateway", lan={"art": "fest", "adresse": "192.168.1.50/24", "gateway": "192.168.1.255"})
        fehler("lan.gateway", lan={"art": "fest", "adresse": "192.168.1.50/24", "gateway": "router"})

    def test_hotspot_netz_nur_gesperrt_wenn_hotspot_an(self):
        ok(lan={"art": "fest", "adresse": "10.60.60.5/24"}, hotspot={"art": "aus"})

    def test_ssid_laenge_in_bytes(self):
        ok(hotspot={"ssid": "a" * 32})
        fehler("hotspot.ssid", hotspot={"ssid": "a" * 33})
        fehler("hotspot.ssid", hotspot={"ssid": "ä" * 17})
        fehler("hotspot.ssid", hotspot={"ssid": ""})

    def test_wpa_passwort(self):
        fehler("hotspot.passwort", hotspot={"passwort": "kurz"})
        fehler("hotspot.passwort", hotspot={"passwort": "ü" * 10})
        fehler("hotspot.passwort", hotspot={"passwort": "x" * 64})
        fehler("wlan.passwort", wlan={"an": True, "ssid": "Heim", "passwort": "zu kurz"[:5]})
        ok(wlan={"an": True, "ssid": "Heim", "passwort": "x" * 63})
        ok(wlan={"an": True, "ssid": "Heim", "passwort": ""})                # offenes Netz

    def test_einschleusen_wird_abgelehnt(self):
        boese = ["x\nwpa_passphrase=1", "x\r\n", "a\x00b", "tab\there", "a\x7fb"]
        for b in boese:
            with self.subTest(repr(b)):
                fehler(hotspot={"ssid": b})
                fehler(hotspot={"passwort": b + "12345678"})
                fehler(wlan={"an": True, "ssid": b})
                fehler(wlan={"an": True, "ssid": "Heim", "passwort": b + "12345678"})
                fehler(lan={"art": "fest", "adresse": "192.168.1.5/24\naddress 1.2.3.4"})
                fehler(lan={"art": "fest", "adresse": "192.168.1.5/24", "gateway": "192.168.1.1\ndns x"})
                fehler(land="DE" + b)

    def test_falsche_typen(self):
        fehler(wlan={"an": "ja"})
        fehler(lan="fest")
        fehler(hotspot={"art": "vielleicht"})
        fehler(lan={"art": 5})
        fehler("land", land="de")
        with self.assertRaises(KonfigFehler):
            pruefe([], kf.standard())

    def test_hotspot_immer_und_wlan_schliessen_sich_aus(self):
        e = fehler("hotspot.art", hotspot={"art": "immer"}, wlan={"an": True, "ssid": "Heim", "passwort": "geheim1234"})
        self.assertIn("Notfall", e.text)
        ok(hotspot={"art": "immer"}, wlan={"an": False, "ssid": "Heim"})

    def test_wlan_passwort_bleibt_bei_gleicher_ssid(self):
        alt = ok(wlan={"an": True, "ssid": "Heim", "passwort": "geheim1234"})
        neu = pruefe({"wlan": {"an": True, "ssid": "Heim"}}, alt)
        self.assertEqual(neu.wlan.passwort, "geheim1234")
        neu = pruefe({"wlan": {"an": True, "ssid": "Anders"}}, alt)
        self.assertEqual(neu.wlan.passwort, "")
        neu = pruefe({"wlan": {"an": True, "ssid": "Heim", "passwort": None}}, alt)
        self.assertEqual(neu.wlan.passwort, "geheim1234")

    def test_teilweise_aenderung_behaelt_rest(self):
        alt = ok(lan={"art": "fest", "adresse": "192.168.1.50/24"})
        neu = pruefe({"hotspot": {"art": "aus"}}, alt)
        self.assertEqual(neu.lan, alt.lan)
        self.assertEqual(neu.hotspot.art, "aus")

    def test_passwortgenerator(self):
        for _ in range(50):
            p = kf.neues_passwort()
            self.assertEqual(len(p), 10)
            self.assertFalse(set(p) & set("0o1liO"))


class Datei(unittest.TestCase):
    def test_speichern_laden_rechte(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "x" / "netz.json"
            k = ok(wlan={"an": True, "ssid": "Heim", "passwort": "geheim1234"})
            kf.speichere(p, k)
            self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600)
            self.assertEqual(kf.lade(p), k)

    def test_erster_start_erzeugt_passwort_und_datei(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "netz.json"
            k = kf.lade(p)
            self.assertTrue(p.exists())
            self.assertEqual(json.loads(p.read_text())["hotspot"]["passwort"], k.hotspot.passwort)
            self.assertEqual(kf.lade(p).hotspot.passwort, k.hotspot.passwort)

    def test_kaputte_datei_wird_ersetzt(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "netz.json"
            p.write_text("{kaputt")
            self.assertEqual(kf.lade(p).lan.art, "dhcp")
            json.loads(p.read_text())

    def test_fehlendes_hotspotpasswort_wird_ergaenzt_und_gespeichert(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "netz.json"
            p.write_text(json.dumps({"lan": {"art": "dhcp"}}))
            k = kf.lade(p)
            self.assertEqual(json.loads(p.read_text())["hotspot"]["passwort"], k.hotspot.passwort)


class ErzeugteDateien(unittest.TestCase):
    def test_interfaces_dhcp_und_fest(self):
        self.assertIn("iface eth0 inet dhcp", kf.interfaces_text("eth0", kf.Lan()))
        t = kf.interfaces_text("eth0", ok(lan={"art": "fest", "adresse": "192.168.1.50/24", "gateway": "192.168.1.1",
                                              "dns": ["1.1.1.1"]}).lan)
        for z in ["allow-hotplug eth0", "iface eth0 inet static", "address 192.168.1.50", "netmask 255.255.255.0",
                  "gateway 192.168.1.1", "dns-nameservers 1.1.1.1"]:
            self.assertIn(z, t.splitlines())
        self.assertTrue(kf.hat_marke(t))

    def test_interfaces_runde(self):
        lan = ok(lan={"art": "fest", "adresse": "192.168.1.50/24", "gateway": "192.168.1.1", "dns": ["1.1.1.1"]}).lan
        self.assertEqual(kf.lese_interfaces(kf.interfaces_text("eth0", lan), "eth0"), lan)

    def test_dietpi_datei_lesen(self):
        self.assertEqual(kf.lese_interfaces("allow-hotplug eth0\niface eth0 inet dhcp\n", "eth0"), kf.Lan())
        t = "# Created by DietPi\nauto eth0\niface eth0 inet static\naddress 10.0.20.77\nnetmask 255.255.255.0\ngateway 10.0.20.1\n"
        lan = kf.lese_interfaces(t, "eth0")
        self.assertEqual((lan.art, lan.adresse, lan.gateway), ("fest", "10.0.20.77/24", "10.0.20.1"))
        self.assertFalse(kf.hat_marke(t))
        self.assertIsNone(kf.lese_interfaces("iface eth0 inet manual\n", "eth0"))
        self.assertIsNone(kf.lese_interfaces("iface eth0 inet static\naddress x\nnetmask y\n", "eth0"))

    def test_hostapd(self):
        t = kf.hostapd_text("wlan0", "Stellwerk ä", "abcdefgh23", "DE", "/run/x/hostapd")
        z = t.splitlines()
        for erwartet in ["interface=wlan0", "driver=nl80211", f"ssid2={'Stellwerk ä'.encode().hex()}", "country_code=DE",
                         "hw_mode=g", "channel=6", "ieee80211n=1", "wmm_enabled=1", "wpa=2", "rsn_pairwise=CCMP",
                         "ieee80211w=1", "wpa_passphrase=abcdefgh23", "wpa_key_mgmt=WPA-PSK WPA-PSK-SHA256"]:
            self.assertIn(erwartet, z)
        self.assertNotIn("ssid=Stellwerk", t)

    def test_hostapd_stufen(self):
        s1 = kf.hostapd_text("wlan0", "X", "abcdefgh23", "DE", "/c", 1)
        self.assertNotIn("ieee80211w", s1)
        self.assertIn("ieee80211n=1", s1)
        self.assertIn("wpa_key_mgmt=WPA-PSK\n", s1)
        s2 = kf.hostapd_text("wlan0", "X", "abcdefgh23", "DE", "/c", 2)
        for z in ("ieee80211w", "ieee80211n", "wmm_enabled"):
            self.assertNotIn(z, s2)
        self.assertIn("rsn_pairwise=CCMP", s2)

    def test_wpa_supplicant(self):
        ssid = 'Hei"m\\'
        t = kf.wpa_text(ssid, 'pa"ss\\wort1', "DE", "/run/x/wpa")
        self.assertIn("ssid=" + ssid.encode().hex(), t)
        self.assertNotIn("pa\"ss", t)                                        # Passwort steht nie im Klartext in der Datei
        self.assertIn("psk=" + kf.psk_hex(ssid, 'pa"ss\\wort1'), t)
        self.assertEqual(len(kf.psk_hex("a", "12345678")), 64)
        self.assertIn("key_mgmt=NONE", kf.wpa_text("Offen", "", "DE", "/x"))

    def test_psk_bekannter_wert(self):                                       # Beispiel aus IEEE 802.11i, Anhang H
        self.assertEqual(kf.psk_hex("IEEE", "password"), "f42c6fc52df0ebef9ebb4b90b38a5f902e83fe1b135a70e23aed762e9710a12e")

    def test_dnsmasq(self):
        z = kf.dnsmasq_text("wlan0", "10.60.60.1", "/run/x/l").splitlines()
        for erwartet in ["no-resolv", "interface=wlan0", "bind-interfaces", "listen-address=10.60.60.1",
                         "dhcp-range=10.60.60.10,10.60.60.100,255.255.255.0,1h", "dhcp-option=3,10.60.60.1",
                         "dhcp-option=6,10.60.60.1", "address=/#/10.60.60.1", "dhcp-leasefile=/run/x/l"]:
            self.assertIn(erwartet, z)


if __name__ == "__main__":
    unittest.main()
