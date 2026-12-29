import socket
import struct
import tempfile
import unittest
from pathlib import Path

from netz import system as sy

SCAN = """BSS aa:bb:cc:00:00:01(on wlan0)
\tfreq: 2437
\tcapability: ESS Privacy ShortSlotTime (0x0411)
\tsignal: -48.00 dBm
\tSSID: Heimnetz
\tRSN:\t * Version: 1
BSS aa:bb:cc:00:00:02(on wlan0)
\tsignal: -80.00 dBm
\tSSID: Heimnetz
\tRSN:\t * Version: 1
BSS aa:bb:cc:00:00:03(on wlan0)
\tcapability: ESS (0x0401)
\tsignal: -70.00 dBm
\tSSID: Caf\\xc3\\xa9 Gast
BSS aa:bb:cc:00:00:04(on wlan0)
\tsignal: -60.00 dBm
\tSSID:
BSS aa:bb:cc:00:00:05(on wlan0)
\tsignal: -90.00 dBm
\tSSID: \\x00\\x00\\x00
"""

PHY = """Wiphy phy0
\tSupported interface modes:
\t\t * IBSS
\t\t * managed
\t\t * AP
\t\t * monitor
\tBand 1:
"""


class Hilfen(unittest.TestCase):
    def test_scan_dedupliziert_sortiert_und_filtert(self):
        netze = sy.parse_scan(SCAN)
        self.assertEqual([n["ssid"] for n in netze], ["Heimnetz", "Café Gast"])
        self.assertTrue(netze[0]["gesichert"])
        self.assertEqual(netze[0]["signal"], 100)              # -48 dBm → 104 → gedeckelt
        self.assertFalse(netze[1]["gesichert"])

    def test_signal_prozent(self):
        self.assertEqual((sy.signal_prozent(-100), sy.signal_prozent(-75), sy.signal_prozent(-30)), (0, 50, 100))

    def test_ap_faehig(self):
        self.assertTrue(sy.ap_faehig(PHY))
        self.assertFalse(sy.ap_faehig(PHY.replace("\t\t * AP\n", "")))
        self.assertFalse(sy.ap_faehig("\tSupported commands:\n\t\t * start_ap\n"))

    def test_linklocal_aus_mac(self):
        self.assertEqual(sy.linklocal_aus_mac("b8:27:eb:12:34:56"), "169.254.52.86/16")
        self.assertTrue(sy.linklocal_aus_mac("b8:27:eb:12:00:00").startswith("169.254.19."))
        self.assertTrue(sy.linklocal_aus_mac("b8:27:eb:12:ff:01").startswith("169.254.19."))

    def test_arp_paket_und_antwort(self):
        mac = bytes.fromhex("b827eb123456")
        p = sy.arp_paket(mac, "0.0.0.0", "192.168.1.1")
        self.assertEqual(len(p), 42)
        self.assertEqual(p[:6], b"\xff" * 6)
        self.assertEqual(p[12:14], b"\x08\x06")
        self.assertEqual(struct.unpack("!H", p[20:22])[0], 1)            # Anfrage
        self.assertEqual(p[38:42], socket.inet_aton("192.168.1.1"))
        antwort = (mac + bytes.fromhex("aabbccddeeff") + b"\x08\x06" + struct.pack("!HHBBH", 1, 0x0800, 6, 4, 2)
                   + bytes.fromhex("aabbccddeeff") + socket.inet_aton("192.168.1.1") + mac + socket.inet_aton("192.168.1.50"))
        self.assertEqual(sy.arp_antwort(antwort, "192.168.1.1"), "aa:bb:cc:dd:ee:ff")
        self.assertIsNone(sy.arp_antwort(antwort, "192.168.1.2"))
        self.assertIsNone(sy.arp_antwort(p, "192.168.1.1"))              # eine Anfrage ist keine Antwort


class Schnittstellen(unittest.TestCase):
    def test_nur_echte_geraete_und_nie_can_oder_docker(self):
        with tempfile.TemporaryDirectory() as t:
            sysnet = Path(t)
            def mk(name, typ="1", geraet=True, wlan=False):
                d = sysnet / name
                d.mkdir()
                (d / "type").write_text(typ + "\n")
                if geraet:
                    (d / "device").mkdir()
                if wlan:
                    (d / "phy80211").mkdir()
            mk("lo", "772", geraet=False)
            mk("can0", "280")
            mk("docker0", geraet=False)
            mk("veth1a2b", geraet=False)
            mk("br-1234", geraet=False)
            mk("eth0")
            mk("wlan0", wlan=True)
            mk("wlan1", wlan=True)
            mk("tun0", geraet=False)
            s = sy.System(lauf=Path(t) / "lauf", sysnet=sysnet)
            self.assertEqual(s._schnittstellen(), ("eth0", "wlan0"))


class KabelGezogen(unittest.TestCase):
    def test_restadresse_wird_gemeldet_und_entfernt(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t) / "net" / "eth0"
            (d / "device").mkdir(parents=True)
            (d / "type").write_text("1\n")
            (d / "carrier").write_text("0\n")
            s = sy.System(lauf=Path(t) / "lauf", sysnet=Path(t) / "net")
            aufrufe = []
            adressen = '[{"addr_info":[{"local":"10.0.20.60","prefixlen":24,"scope":"global"}]}]'
            s._lauf = lambda args, timeout=10: (aufrufe.append(args) or (0, adressen))
            b = s.beobachte()
            self.assertTrue(b.lan_rest)
            self.assertFalse(b.kabel)
            self.assertIsNone(b.adresse)
            aufrufe.clear()
            alt, sy.dhclient_beenden = sy.dhclient_beenden, lambda n: aufrufe.append(["dhclient-beenden", n])
            try:
                s._do_lan_loesen()
            finally:
                sy.dhclient_beenden = alt
            self.assertEqual(aufrufe, [["dhclient-beenden", "eth0"], ["ip", "-4", "addr", "flush", "dev", "eth0"],
                                       ["ip", "link", "set", "eth0", "up"]])
            s._lauf = lambda args, timeout=10: (0, "[{}]")
            self.assertFalse(s.beobachte().lan_rest)

    def test_dhcp_vergisst_die_alte_adresse(self):
        with tempfile.TemporaryDirectory() as t:
            d = Path(t) / "net" / "eth0"
            (d / "device").mkdir(parents=True)
            (d / "type").write_text("1\n")
            alt = Path(t) / "dhclient.eth0.leases"
            alt.write_text("lease { fixed-address 10.0.20.60; }")
            s = sy.System(lauf=Path(t) / "lauf", sysnet=Path(t) / "net", leases=t)
            aufrufe = []
            s._lauf = lambda args, timeout=10: (aufrufe.append((args[0], alt.exists())) or (0, ""))
            s._do_lan_dhcp("dhcp", leeren=False)
            self.assertEqual(aufrufe, [("dhclient", False)])


class AdapterReset(unittest.TestCase):
    def aufbau(self, t, treiber):
        usb = Path(t) / "usb" / "1-1.2"
        (usb / "1-1.2:1.0").mkdir(parents=True)
        (Path(t) / "treiber" / treiber).mkdir(parents=True)
        (usb / "1-1.2:1.0" / "driver").symlink_to(Path(t) / "treiber" / treiber)
        (usb / "authorized").write_text("1")
        w = Path(t) / "net" / "wlan0"
        (w / "phy80211").mkdir(parents=True)
        (w / "type").write_text("1\n")
        (w / "device").symlink_to(usb / "1-1.2:1.0")
        s = sy.System(lauf=Path(t) / "lauf", sysnet=Path(t) / "net")
        s._lauf = lambda args, timeout=10: (0, "")
        return s, usb / "authorized", w

    def mit_pause(self, s, pause):
        alt = sy.time.sleep
        sy.time.sleep = pause
        try:
            return s._adapter_zuruecksetzen("wlan0")
        finally:
            sy.time.sleep = alt

    def test_heikler_treiber_wird_neu_angemeldet_und_gilt_dabei_nicht_als_gezogen(self):
        with tempfile.TemporaryDirectory() as t:
            s, schalter, w = self.aufbau(t, "rtl8192cu")
            self.assertEqual(s.beobachte().wlan_name, "wlan0")
            gesehen = []

            def pause(_):
                if not gesehen:                             # ausgeschaltet: die Schnittstelle ist weg
                    gesehen.append(schalter.read_text())
                    w.rename(Path(t) / "weg")
                else:                                       # wieder an
                    (Path(t) / "weg").rename(w)
                gesehen.append(s.beobachte().wlan_name)
            self.assertEqual(self.mit_pause(s, pause), "wlan0")
            self.assertEqual(gesehen, ["0", "wlan0", "wlan0"])
            self.assertEqual(schalter.read_text(), "1")
            w.rename(Path(t) / "weg")                       # wirklich gezogen
            self.assertIsNone(s.beobachte().wlan_name)

    def test_andere_treiber_bleiben_unberuehrt(self):
        with tempfile.TemporaryDirectory() as t:
            s, schalter, _ = self.aufbau(t, "mt76x2u")
            self.assertEqual(self.mit_pause(s, lambda x: self.fail("kein Reset erwartet")), "wlan0")


class Befehle(unittest.TestCase):
    def test_hotspot_start_befehle_in_reihenfolge(self):
        aufrufe = []

        class Falsch:                                         # steht für hostapd/dnsmasq
            def __init__(self, name, args, zeile=None):
                aufrufe.append(args)
                self.zeilen = []
                if zeile:
                    zeile("wlan0: AP-ENABLED")
            def lebt(self):
                return True
            def stoppen(self):
                pass

        with tempfile.TemporaryDirectory() as t:
            sysnet = Path(t) / "net"
            (sysnet / "wlan0" / "device").mkdir(parents=True)
            (sysnet / "wlan0" / "phy80211").mkdir()
            (sysnet / "wlan0" / "type").write_text("1\n")
            s = sy.System(lauf=Path(t) / "lauf", sysnet=sysnet)
            s._lauf = lambda args, timeout=10: (aufrufe.append(args) or (0, ""))
            alt = sy.Prozess, sy.rfkill_freigeben, sy.time.sleep
            sy.Prozess, sy.rfkill_freigeben, sy.time.sleep = Falsch, lambda: aufrufe.append(["rfkill-freigeben"]), lambda x: None
            try:
                s._do_hotspot_starten("Stellwerk", "abcdefgh23", "DE")
            finally:
                sy.Prozess, sy.rfkill_freigeben, sy.time.sleep = alt
            lauf = str(Path(t) / "lauf")
            self.assertEqual(aufrufe, [
                ["ip", "-4", "addr", "flush", "dev", "wlan0"],
                ["rfkill-freigeben"],
                ["iw", "reg", "set", "DE"],
                ["iw", "dev", "wlan0", "info"],
                ["ip", "link", "set", "wlan0", "down"],
                ["iw", "dev", "wlan0", "set", "type", "managed"],
                ["ip", "link", "set", "wlan0", "up"],
                ["iw", "dev", "wlan0", "set", "power_save", "off"],
                ["iw", "dev", "wlan0", "scan"],
                ["ip", "-4", "addr", "flush", "dev", "wlan0"],
                ["hostapd", f"{lauf}/hostapd.conf"],
                ["ip", "addr", "add", "10.60.60.1/24", "dev", "wlan0"],
                ["ip", "link", "set", "wlan0", "up"],
                ["iw", "dev", "wlan0", "set", "power_save", "off"],
                ["dnsmasq", "--keep-in-foreground", f"--conf-file={lauf}/dnsmasq.conf"],
            ])
            self.assertEqual(s._hs["bereit"], True)


class Dhclient(unittest.TestCase):
    def test_findet_nur_den_dhclient_der_schnittstelle(self):
        with tempfile.TemporaryDirectory() as t:
            for pid, zeile in (("10", "dhclient -4 -v -pf /run/dhclient.eth0.pid eth0"), ("11", "/sbin/dhclient -nw wlan0"),
                               ("12", "nano dhclient eth0"), ("13", "dhclient -x eth01")):
                d = Path(t) / pid
                d.mkdir()
                (d / "cmdline").write_bytes(zeile.replace(" ", "\0").encode() + b"\0")
            self.assertEqual(sy.dhclient_pids("eth0", t), [10])
            self.assertEqual(sy.dhclient_pids("wlan0", t), [11])


class HostapdStufen(unittest.TestCase):
    """Schlichte Adapter (RTL8188CUS): hostapd meldet AP-ENABLED erst mit einfacherer Einstellung."""

    def lauf(self, vertraegt):
        stufen = []

        class Falsch:
            def __init__(self, name, args, zeile=None):
                self.zeilen = ["Failed"]
                if name == "hostapd":
                    text = Path(args[1]).read_text()
                    stufen.append(text)
                    if vertraegt(text) and zeile:
                        zeile("wlan0: AP-ENABLED")
            def lebt(self):
                return True
            def stoppen(self):
                pass

        with tempfile.TemporaryDirectory() as t:
            sysnet = Path(t) / "net"
            (sysnet / "wlan0" / "device").mkdir(parents=True)
            (sysnet / "wlan0" / "phy80211").mkdir()
            (sysnet / "wlan0" / "type").write_text("1\n")
            s = sy.System(lauf=Path(t) / "lauf", sysnet=sysnet)
            s._lauf = lambda args, timeout=10: (0, "type managed")
            alt = sy.Prozess, sy.rfkill_freigeben, sy.time.sleep, sy.HOSTAPD_FRIST
            sy.Prozess, sy.rfkill_freigeben, sy.time.sleep, sy.HOSTAPD_FRIST = Falsch, lambda: None, lambda x: None, 0.01
            try:
                s._do_hotspot_starten("Stellwerk", "abcdefgh23", "DE")
                erste = s._hs_stufe
                s._do_hotspot_starten("Stellwerk", "abcdefgh23", "DE")     # merkt sich die Stufe
            finally:
                sy.Prozess, sy.rfkill_freigeben, sy.time.sleep, sy.HOSTAPD_FRIST = alt
        return s, stufen, erste

    def test_ohne_pmf(self):
        s, stufen, erste = self.lauf(lambda t: "ieee80211w" not in t)
        self.assertEqual(erste, 1)
        self.assertEqual(len(stufen), 3)                       # voll (scheitert), Stufe 1, dann gleich Stufe 1
        self.assertIn("ieee80211w=1", stufen[0])
        self.assertNotIn("ieee80211w", stufen[1])
        self.assertIn("ieee80211n=1", stufen[1])
        self.assertTrue(s._hs["bereit"])

    def test_ohne_pmf_n_und_wmm(self):
        s, stufen, erste = self.lauf(lambda t: "ieee80211n" not in t)
        self.assertEqual(erste, 2)
        self.assertNotIn("wmm_enabled", stufen[2])
        self.assertNotIn("ieee80211w", stufen[2])

    def test_nichts_klappt(self):
        s, stufen, erste = self.lauf(lambda t: False)
        self.assertEqual(len(stufen), 6)
        self.assertTrue(s._hs["fehler"])
        self.assertFalse(s._hs["bereit"])
        self.assertEqual(s._hs_stufe, 0)


if __name__ == "__main__":
    unittest.main()
