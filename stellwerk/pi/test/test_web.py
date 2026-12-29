import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path

from netz import konfig as kf
from netz import web
from netz.dienst import Dienst
from netz.sim import SimSystem

HTML = Path(__file__).resolve().parent.parent / "netz" / "netz.html"
JSON = {"Content-Type": "application/json"}


class Basis(unittest.TestCase):
    hotspot_adresse = "10.60.60.1"
    panel = "http://127.0.0.1:1"                       # nichts hört dort zu

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.sim = SimSystem()
        self.dienst = Dienst(self.sim, Path(self.tmp.name) / "netz.json", Path(self.tmp.name) / "if")
        self.dienst.hostname = "stellwerk-pi"
        self.dienst.tick()
        self.server = web.baue_server(self.dienst, 0, HTML, self.panel, self.hotspot_adresse, bind="127.0.0.1")
        self.port = self.server.server_address[1]
        web.starte(self.server)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.tmp.cleanup()

    def anfrage(self, methode, pfad, daten=None, host="stellwerk.local", kopf=None, roh=None):
        h = {"Host": host}
        h.update(kopf or {})
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        body = roh if roh is not None else (json.dumps(daten) if daten is not None else None)
        c.putrequest(methode, pfad, skip_host=True, skip_accept_encoding=True)
        for k, v in h.items():
            c.putheader(k, v)
        c.putheader("Content-Length", str(len(body.encode() if isinstance(body, str) else body or b"")))
        c.endheaders(body.encode() if isinstance(body, str) else body)
        r = c.getresponse()
        antwort = r.read()
        c.close()
        return r.status, dict(r.getheaders()), antwort

    def js(self, *a, **k):
        st, _, body = self.anfrage(*a, **k)
        return st, json.loads(body or b"null")


class Api(Basis):
    def test_seite_und_wurzel(self):
        st, kopf, body = self.anfrage("GET", "/netz")
        self.assertEqual(st, 200)
        self.assertIn(b"Stellwerk", body)
        self.assertIn("text/html", kopf["Content-Type"])
        st, kopf, _ = self.anfrage("GET", "/", host="stellwerk.local")
        self.assertEqual((st, kopf["Location"]), (302, "/netz"))

    def test_wurzel_leitet_zum_stelltisch_wenn_er_antwortet(self):
        class Panel(web.ThreadingHTTPServer):
            pass
        class H(web.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200); self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"{}")
            def log_message(self, *a): pass
        panel = Panel(("127.0.0.1", 0), H)
        threading.Thread(target=panel.serve_forever, daemon=True).start()
        self.server.shutdown(); self.server.server_close()
        self.server = web.baue_server(self.dienst, 0, HTML, f"http://127.0.0.1:{panel.server_address[1]}", self.hotspot_adresse, bind="127.0.0.1")
        self.port = self.server.server_address[1]
        web.starte(self.server)
        st, kopf, _ = self.anfrage("GET", "/", host="10.0.20.60")
        self.assertEqual((st, kopf["Location"]), (302, f"http://10.0.20.60:{panel.server_address[1]}/"))
        panel.shutdown(); panel.server_close()

    def test_stand(self):
        st, d = self.js("GET", "/api/netz/stand")
        self.assertEqual(st, 200)
        self.assertTrue(d["lan"]["ok"])
        self.assertEqual(d["lan"]["quelle"], "dhcp")
        self.assertTrue(d["wlan"]["vorhanden"] and d["wlan"]["hotspotMoeglich"])
        self.assertIn("stellwerk.local", d["namen"])
        self.assertIn("10.0.20.60", d["namen"])
        self.assertEqual(d["meldungen"], [])
        self.assertIsNone(d["beschaeftigt"])

    def test_einstellungen_ohne_wlan_passwort(self):
        self.dienst.konfig = kf.pruefe({"wlan": {"an": True, "ssid": "Heim", "passwort": "geheim1234"}}, self.dienst.konfig)
        st, d = self.js("GET", "/api/netz/einstellungen")
        self.assertNotIn("geheim1234", json.dumps(d))
        self.assertTrue(d["wlan"]["passwortGesetzt"])
        self.assertEqual(len(d["hotspot"]["passwort"]), 10)

    def test_speichern_202_und_spaeter_angewendet(self):
        st, d = self.js("PUT", "/api/netz/einstellungen", {"lan": {"art": "fest", "adresse": "192.168.1.50/24"}}, kopf=JSON)
        self.assertEqual(st, 202)
        self.assertEqual(json.loads((Path(self.tmp.name) / "netz.json").read_text())["lan"]["adresse"], "192.168.1.50/24")
        self.assertIn("address 192.168.1.50", (Path(self.tmp.name) / "if" / "eth0.conf").read_text())
        st, s = self.js("GET", "/api/netz/stand")
        self.assertEqual(s["beschaeftigt"], "Neue Einstellungen werden angewendet …")

    def test_ungueltige_einstellung_400_mit_feld(self):
        st, d = self.js("PUT", "/api/netz/einstellungen", {"lan": {"art": "fest", "adresse": "nix"}}, kopf=JSON)
        self.assertEqual((st, d["feld"]), (400, "lan.adresse"))
        self.assertIn("fehler", d)
        st, d = self.js("PUT", "/api/netz/einstellungen", {"hotspot": {"ssid": "a\nb"}}, kopf=JSON)
        self.assertEqual((st, d["feld"]), (400, "hotspot.ssid"))
        st, d = self.js("PUT", "/api/netz/einstellungen", roh="{kaputt", kopf=JSON)
        self.assertEqual(st, 400)

    def test_suchen_und_bleiben(self):
        st, d = self.js("POST", "/api/netz/suchen", {}, kopf=JSON)
        self.assertEqual(st, 200)
        self.assertEqual(d[0]["ssid"], "Heimnetz")
        st, _ = self.js("POST", "/api/netz/bleiben", {}, kopf=JSON)
        self.assertEqual(st, 200)
        self.assertIn("127.0.0.1", self.dienst.freigegeben)

    def test_unbekannte_pfade(self):
        self.assertEqual(self.anfrage("GET", "/api/netz/gibtsnicht")[0], 404)
        self.assertEqual(self.anfrage("POST", "/api/netz/gibtsnicht", {}, kopf=JSON)[0], 404)
        self.assertEqual(self.anfrage("POST", "/andere", {}, kopf=JSON)[0], 404)


class Schutz(Basis):
    def put(self, **k):
        return self.anfrage("PUT", "/api/netz/einstellungen", {"hotspot": {"art": "aus"}}, **k)[0]

    def test_content_type_pflicht(self):
        self.assertEqual(self.put(kopf={"Content-Type": "text/plain"}), 415)
        self.assertEqual(self.put(), 415)
        self.assertEqual(self.put(kopf={"Content-Type": "application/json; charset=utf-8"}), 202)

    def test_host_pruefung(self):
        for host in ["evil.example.com", "stellwerk.local.evil.com", "a.b", "", "stellwerk-pi.evil.com.x"][:3]:
            with self.subTest(host):
                self.assertEqual(self.anfrage("GET", "/api/netz/stand", host=host)[0], 421)
        for host in ["10.0.20.60:80", "stellwerk", "pi", "stellwerk.local", "stellwerk-pi", "stellwerk-pi.fritz.box", "[::1]:80",
                     "STELLWERK.LOCAL"]:
            with self.subTest(host):
                self.assertEqual(self.anfrage("GET", "/api/netz/stand", host=host)[0], 200)
        self.assertEqual(self.put(host="evil.example.com", kopf=JSON), 421)

    def test_origin_muss_zum_host_passen(self):
        self.assertEqual(self.put(kopf=dict(JSON, Origin="http://stellwerk.local")), 202)
        self.assertEqual(self.put(host="10.0.20.60", kopf=dict(JSON, Origin="http://10.0.20.60:8080")), 202)   # Port egal (Proxy)
        self.assertEqual(self.put(kopf=dict(JSON, Origin="http://evil.example.com")), 403)
        self.assertEqual(self.put(kopf=dict(JSON, Origin="null")), 403)

    def test_koerper_begrenzt(self):
        st = self.anfrage("PUT", "/api/netz/einstellungen", roh=" " * (web.MAX_KOERPER + 10), kopf=JSON)[0]
        self.assertEqual(st, 413)

    def test_weitergeleitete_clientadresse_hinter_dem_stelltisch(self):
        self.anfrage("POST", "/api/netz/bleiben", {}, kopf=dict(JSON, **{"X-Forwarded-For": "10.60.60.23"}))
        self.assertIn("10.60.60.23", self.dienst.freigegeben)
        _, s = self.js("GET", "/api/netz/stand", kopf={"X-Forwarded-For": "10.60.60.23"})
        self.assertTrue(s["ueberHotspot"])
        _, s = self.js("GET", "/api/netz/stand")
        self.assertFalse(s["ueberHotspot"])

    def test_fremder_host_ausserhalb_des_hotspots_wird_nicht_umgeleitet(self):
        st, kopf, _ = self.anfrage("GET", "/hotspot-detect.html", host="captive.apple.com")
        self.assertEqual(st, 421)


class Captive(Basis):
    hotspot_adresse = "127.0.0.1"                        # der Test-Server „hört“ am Hotspot

    def test_unfreigegebene_werden_zur_seite_geleitet(self):
        for host, pfad in [("captive.apple.com", "/hotspot-detect.html"), ("connectivitycheck.gstatic.com", "/generate_204"),
                           ("www.msftconnecttest.com", "/connecttest.txt"), ("example.org", "/irgendwas")]:
            with self.subTest(host):
                st, kopf, _ = self.anfrage("GET", pfad, host=host)
                self.assertEqual((st, kopf["Location"]), (302, "http://127.0.0.1/netz"))

    def test_freigegebene_bekommen_die_erfolgsantwort(self):
        fwd = {"X-Forwarded-For": "10.60.60.50"}
        self.anfrage("POST", "/api/netz/bleiben", {}, kopf=dict(JSON, **fwd))
        st, kopf, body = self.anfrage("GET", "/hotspot-detect.html", host="captive.apple.com", kopf=fwd)
        self.assertEqual((st, body), (200, web.APPLE_ERFOLG))
        self.assertEqual(self.anfrage("GET", "/generate_204", host="connectivitycheck.gstatic.com", kopf=fwd)[0], 204)
        self.assertEqual(self.anfrage("GET", "/connecttest.txt", host="www.msftconnecttest.com", kopf=fwd)[2], b"Microsoft Connect Test")
        st, kopf, _ = self.anfrage("GET", "/irgendwas", host="example.org", kopf=fwd)       # sonst weiter zur Seite
        self.assertEqual((st, kopf["Location"]), (302, "http://127.0.0.1/netz"))
        st, kopf, _ = self.anfrage("GET", "/hotspot-detect.html", host="captive.apple.com", kopf={"X-Forwarded-For": "10.60.60.51"})
        self.assertEqual(st, 302)                                                            # ein anderes Gerät ist nicht frei

    def test_eigene_seite_bleibt_erreichbar(self):
        self.assertEqual(self.anfrage("GET", "/netz", host="127.0.0.1")[0], 200)
        self.assertEqual(self.anfrage("GET", "/api/netz/stand", host="127.0.0.1")[0], 200)

    def test_probe_pfad_mit_eigener_ip_als_host(self):
        st, kopf, _ = self.anfrage("GET", "/generate_204", host="127.0.0.1")
        self.assertEqual(st, 302)


class Abgleich(unittest.TestCase):
    """Dienst ↔ interfaces.d"""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        (self.d / "if").mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def test_fremde_datei_wird_uebernommen(self):
        (self.d / "if" / "eth0.conf").write_text("allow-hotplug eth0\niface eth0 inet static\naddress 10.0.20.77\nnetmask 255.255.255.0\ngateway 10.0.20.1\n")
        dienst = Dienst(SimSystem(), self.d / "netz.json", self.d / "if")
        dienst.tick()
        self.assertEqual(dienst.konfig.lan.adresse, "10.0.20.77/24")
        self.assertEqual(json.loads((self.d / "netz.json").read_text())["lan"]["gateway"], "10.0.20.1")
        text = (self.d / "if" / "eth0.conf").read_text()
        self.assertTrue(kf.hat_marke(text))
        self.assertEqual(dienst.waechter.konfig, dienst.konfig)

    def test_eigene_datei_wird_nicht_uebernommen(self):
        dienst = Dienst(SimSystem(), self.d / "netz.json", self.d / "if")
        dienst.tick()
        dienst.konfig = kf.pruefe({"lan": {"art": "fest", "adresse": "192.168.1.5/24"}}, dienst.konfig)
        dienst._interfaces_schreiben("eth0")
        d2 = Dienst(SimSystem(), self.d / "netz.json", self.d / "if")        # lädt die alte Datei: dhcp
        d2.tick()
        self.assertEqual(d2.konfig.lan.art, "dhcp")                           # eigene Marke → Datei wird überschrieben
        self.assertIn("inet dhcp", (self.d / "if" / "eth0.conf").read_text())


if __name__ == "__main__":
    unittest.main()
