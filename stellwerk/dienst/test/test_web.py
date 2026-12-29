"""Seiten, alte Planer-Adressen, Gleisplan-Ablage, Sicherungen, Komplettsicherung und der Schutz vor fremden Webseiten (alles unter /stellwerk/)."""
import http.client
import io
import json
import threading
import unittest
import zipfile
from pathlib import Path
from urllib.parse import quote

from stellwerk import ablage as A

from .test_modul import PLAN, Ereignisse, ServerTest


def omrp(layout=None, **weitere) -> bytes:
    puffer = io.BytesIO()
    with zipfile.ZipFile(puffer, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("layout.json", json.dumps(layout if layout is not None else {"teile": [1, 2, 3]}))
        for name, inhalt in weitere.items():
            z.writestr(name, inhalt)
    return puffer.getvalue()


def zip_aus(**dateien) -> bytes:
    puffer = io.BytesIO()
    with zipfile.ZipFile(puffer, "w", zipfile.ZIP_DEFLATED) as z:
        for name, inhalt in dateien.items():
            z.writestr(name.replace("__", "."), inhalt)
    return puffer.getvalue()


class SeitenTest(ServerTest):
    def vorbereiten(self, web):
        (web / "index.html").write_text("<!doctype html><title>Start</title>")
        (web / "Hilfe.html").write_text("<!doctype html><title>Hilfe</title>" + "h" * 2000)
        (web / "kacheln.js").write_text("const KACHELN = [];")
        hilfe = web / "hilfe"
        hilfe.mkdir()
        (hilfe / "02-b.md").write_text("# Zwei\nÄ", encoding="utf-8")
        (hilfe / "01-a.md").write_text("# Eins", encoding="utf-8")
        (hilfe / "notiz.txt").write_text("nein")
    def test_start_ist_index_und_fehlende_seiten_stoeren_nicht(self):
        r, roh = self.anfrage("GET", "/")
        self.assertIn(b"<title>Start", roh)
        self.assertEqual(self.anfrage("GET", "/Einstellungen.html")[0].status, 404)     # nicht vorhanden → kein Absturz
        self.assertIn(b"<title>Hilfe", self.anfrage("GET", "/Hilfe.html")[1])

    def test_etag_und_304(self):
        r, _ = self.anfrage("GET", "/Hilfe.html")
        etag = r.getheader("ETag")
        self.assertTrue(etag)
        r2, roh2 = self.anfrage("GET", "/Hilfe.html", kopf={"If-None-Match": etag})
        self.assertEqual((r2.status, roh2), (304, b""))
        rg, _ = self.anfrage("GET", "/Hilfe.html", kopf={"Accept-Encoding": "gzip"})
        self.assertNotEqual(rg.getheader("ETag"), etag, "gepackt und roh sind verschiedene Darstellungen")
        self.assertEqual(self.anfrage("GET", "/Hilfe.html", kopf={"If-None-Match": rg.getheader("ETag"), "Accept-Encoding": "gzip"})[0].status, 304)
        self.assertEqual(self.anfrage("GET", "/Hilfe.html", kopf={"If-None-Match": '"anders"'})[0].status, 200)

    def test_kacheln_mit_version_ist_unveraenderlich(self):
        r, _ = self.anfrage("GET", "/kacheln.js?v=123")
        self.assertEqual(r.getheader("Cache-Control"), "public, max-age=31536000, immutable")
        self.assertEqual(r.getheader("Content-Type"), "text/javascript; charset=utf-8")
        self.assertEqual(self.anfrage("GET", "/kacheln.js")[0].getheader("Cache-Control"), "no-cache")

    def test_hilfe_wird_bei_jeder_anfrage_gelesen(self):
        status, antwort = self.json("GET", "/api/hilfe")
        self.assertEqual([s["datei"] for s in antwort["seiten"]], ["01-a.md", "02-b.md"])
        self.assertEqual(antwort["seiten"][1]["text"], "# Zwei\nÄ")
        (self.web / "hilfe" / "01-a.md").write_text("# Neu", encoding="utf-8")
        self.assertEqual(self.json("GET", "/api/hilfe")[1]["seiten"][0]["text"], "# Neu")


class AlterPlaner(ServerTest):
    """Der Planer lag früher unter /stellwerk/planer/; alte Lesezeichen führen zum Modul Gleisplan."""
    optionen = {"nachbarn": ("gleisplan",)}

    def test_weiterleitung(self):
        for alt, neu in (("/planer", "/gleisplan/"), ("/planer/", "/gleisplan/"),
                         ("/planer/index.html", "/gleisplan/index.html"), ("/planer/?a=1", "/gleisplan/?a=1"),
                         ("/planer//boese.example", "/gleisplan/boese.example")):
            r, _ = self.anfrage("GET", alt)
            self.assertEqual((r.status, r.getheader("Location")), (302, neu), alt)

    def test_info_nennt_den_gleisplaner(self):
        self.assertIs(self.json("GET", "/api/info")[1]["gleisplaner"], True)


class OhneGleisplaner(ServerTest):
    def test_lesezeichen_sagt_was_fehlt(self):
        r, roh = self.anfrage("GET", "/planer/index.html")
        self.assertEqual((r.status, r.getheader("Content-Type")), (404, "text/html; charset=utf-8"))
        self.assertIn("nicht eingeschaltet".encode(), roh)
        self.assertIs(self.json("GET", "/api/info")[1]["gleisplaner"], False)
        self.assertEqual(self.json("GET", "/api/hilfe"), (200, {"seiten": []}))


class GleisplanTest(ServerTest):
    def put(self, roh, name="Mein Plan", **kopf):
        return self.anfrage("PUT", "/api/gleisplan", roh, {"Content-Type": "application/zip", "X-Name": quote(name, safe=""), **kopf})

    def test_speichern_laden_info_und_ereignis(self):
        self.assertEqual(self.json("GET", "/api/gleisplan")[0], 404)
        self.assertIsNone(self.json("GET", "/api/info")[1]["gleisplan"])
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            roh = omrp()
            r, antwort = self.put(roh, "Bahnhof Äpfel")
            self.assertEqual((r.status, json.loads(antwort)), (200, {"stand": 1}))
            m = ev.naechste("gleisplan")
            self.assertEqual((m["stand"], m["name"]), (1, "Bahnhof Äpfel"))
        finally:
            ev.schliessen()
        r, daten = self.anfrage("GET", "/api/gleisplan")
        self.assertEqual((r.status, daten, r.getheader("X-Stand")), (200, roh, "1"))
        self.assertEqual(r.getheader("X-Name"), quote("Bahnhof Äpfel", safe=""))
        info = self.json("GET", "/api/info")[1]["gleisplan"]
        self.assertEqual(info, {"name": "Bahnhof Äpfel", "stand": 1, "groesse": len(roh), "zeit": int(self.jetzt)})
        self.assertEqual(json.loads(self.put(omrp({"x": 1}))[1]), {"stand": 2})

    def test_nur_gueltige_zips_mit_layout(self):
        for roh in (b"", b"kein zip", omrp()[:50], zip_aus(andere__json="{}"), zip_aus(layout__json="{kaputt")):
            r, antwort = self.put(roh)
            self.assertEqual(r.status, 400, roh[:20])
            self.assertIn("fehler", json.loads(antwort))
        self.assertEqual(self.json("GET", "/api/gleisplan")[0], 404, "nichts davon wurde gespeichert")

    def test_zu_gross(self):
        s = __import__("socket").create_connection(("127.0.0.1", self.port), timeout=3)      # der Server liest den Körper gar nicht erst
        s.sendall(f"PUT /stellwerk/api/gleisplan HTTP/1.1\r\nHost: x\r\nContent-Type: application/zip\r\nContent-Length: {A.MAX_GLEISPLAN + 1}\r\n\r\n".encode())
        self.assertIn(b" 413 ", s.recv(4096).split(b"\r\n")[0])
        s.close()
        gross = zip_aus(layout__json="[" + "0," * (A.MAX_GLEISPLAN // 2 + 10) + "0]")     # entpackt über 20 MB
        r, antwort = self.put(gross)
        self.assertEqual(r.status, 400)
        bombe = io.BytesIO()
        with zipfile.ZipFile(bombe, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("layout.json", "{}")
            for i in range(3):
                z.writestr(f"leer{i}.bin", b"\0" * (90 * 1024 * 1024))
        r, antwort = self.put(bombe.getvalue())
        self.assertEqual(r.status, 400)
        self.assertIn("umfangreich", json.loads(antwort)["fehler"])

    def test_409_bei_neuerem_stand(self):
        self.put(omrp())
        self.put(omrp({"a": 1}))
        r, antwort = self.put(omrp({"b": 1}), **{"X-Stand": "1"})
        self.assertEqual((r.status, json.loads(antwort)["stand"]), (409, 2))
        roh = self.anfrage("GET", "/api/gleisplan")[1]
        self.assertEqual(json.loads(zipfile.ZipFile(io.BytesIO(roh)).read("layout.json")), {"a": 1}, "der 409 hat nichts überschrieben")
        r, antwort = self.put(omrp({"c": 1}), **{"X-Stand": "2"})
        self.assertEqual((r.status, json.loads(antwort)), (200, {"stand": 3}))
        self.assertEqual(self.put(omrp(), **{"X-Stand": "abc"})[0].status, 400)


class SicherungenTest(ServerTest):
    def spur(self, name):
        return self.json("PUT", "/api/spurplan", {**PLAN, "name": name})

    def test_dünnen_und_begrenzen(self):
        self.spur("v1")
        self.assertEqual(self.json("GET", "/api/sicherungen"), (200, []), "erster Stand: nichts zu sichern")
        self.jetzt += 60
        self.spur("v2")
        liste = self.json("GET", "/api/sicherungen")[1]
        self.assertEqual([(e["art"], e["name"]) for e in liste], [("spurplan", "v1")])
        self.jetzt += 60
        self.spur("v3")                                     # nur 60 s nach der letzten Sicherung → keine neue
        self.assertEqual(len(self.json("GET", "/api/sicherungen")[1]), 1)
        self.jetzt += 600
        self.spur("v4")
        liste = self.json("GET", "/api/sicherungen")[1]
        self.assertEqual([e["name"] for e in liste], ["v3", "v1"], "neueste zuerst")
        self.assertEqual(set(liste[0]), {"id", "art", "zeit", "groesse", "name"})
        for i in range(30):
            self.jetzt += 700
            self.spur(f"w{i}")
        liste = self.json("GET", "/api/sicherungen")[1]
        self.assertEqual(len(liste), A.SICHERUNG_ANZAHL)
        self.assertEqual(len(list((self.daten / "anlagen" / "a1" / "sicherungen").glob("spurplan-*.json"))), A.SICHERUNG_ANZAHL)
        self.assertEqual(liste[0]["name"], "w28")

    def test_wiederherstellen_sichert_zuerst(self):
        self.spur("alt")
        self.jetzt += 1000
        self.spur("neu")
        sid = self.json("GET", "/api/sicherungen")[1][0]["id"]
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            self.jetzt += 5                                 # jünger als 10 Minuten – trotzdem wird gesichert
            status, antwort = self.json("POST", f"/api/sicherungen/{sid}/wiederherstellen")
            self.assertEqual(status, 200)
            self.assertEqual(ev.naechste("spurplan")["name"], "alt")
        finally:
            ev.schliessen()
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "alt")
        self.assertEqual([e["name"] for e in self.json("GET", "/api/sicherungen")[1]], ["neu", "alt"])
        # und wieder zurück
        sid2 = self.json("GET", "/api/sicherungen")[1][0]["id"]
        self.jetzt += 1
        self.json("POST", f"/api/sicherungen/{sid2}/wiederherstellen")
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "neu")

    def test_gleisplan_wiederherstellen(self):
        kopf = {"Content-Type": "application/zip", "X-Name": "Eins"}
        self.anfrage("PUT", "/api/gleisplan", omrp({"v": 1}), kopf)
        self.jetzt += 1000
        self.anfrage("PUT", "/api/gleisplan", omrp({"v": 2}), {**kopf, "X-Name": "Zwei"})
        liste = self.json("GET", "/api/sicherungen")[1]
        self.assertEqual([(e["art"], e["name"]) for e in liste], [("gleisplan", "Eins")])
        status, antwort = self.json("POST", f"/api/sicherungen/{liste[0]['id']}/wiederherstellen")
        self.assertEqual((status, antwort["stand"], antwort["name"]), (200, 3, "Eins"))
        r, roh = self.anfrage("GET", "/api/gleisplan")
        self.assertEqual(json.loads(zipfile.ZipFile(io.BytesIO(roh)).read("layout.json")), {"v": 1})
        self.assertEqual(r.getheader("X-Stand"), "3")

    def test_ids_streng(self):
        self.spur("a")
        self.jetzt += 1000
        self.spur("b")
        for kennung in ("..%2f..%2fetc%2fpasswd", "spurplan-1-0.json", "spurplan-123-0%2f..", "gleisplan-1800000000-0", "x", "spurplan-1800000000-x",
                        "..", "spurplan-18000000000000000000-1"):
            status, _ = self.json("POST", f"/api/sicherungen/{kennung}/wiederherstellen")
            self.assertEqual(status, 404, kennung)
        self.assertEqual(self.anfrage("POST", "/api/sicherungen//wiederherstellen")[0].status, 404)

    def test_kaputte_sicherung_wird_nicht_eingespielt(self):
        self.spur("a")
        self.jetzt += 1000
        self.spur("b")
        sid = self.json("GET", "/api/sicherungen")[1][0]["id"]
        (self.daten / "anlagen" / "a1" / "sicherungen" / f"{sid}.json").write_bytes(b"\xfb\xfb")
        self.assertEqual(self.json("POST", f"/api/sicherungen/{sid}/wiederherstellen")[0], 400)
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "b")


class KomplettTest(ServerTest):
    def test_rundreise(self):
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Spur"})
        self.json("PUT", "/api/einstellungen", {"zeitAufloesung": 10})
        gleis = omrp({"g": 1})
        self.anfrage("PUT", "/api/gleisplan", gleis, {"Content-Type": "application/zip", "X-Name": "Gleis"})
        r, paket = self.anfrage("GET", "/api/komplett")
        self.assertEqual(r.getheader("Content-Type"), "application/zip")
        namen = set(zipfile.ZipFile(io.BytesIO(paket)).namelist())
        self.assertLessEqual({"einstellungen.json", "gleisplan.json", "gleisplan.omrp", "spurplan.json", "aktiv.txt",
                              "anlagen/a1/spurplan.json", "anlagen/a1/anlage.json"}, namen)
        # alles ändern, dann zurückspielen
        self.jetzt += 5000
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "andere"})
        self.json("PUT", "/api/einstellungen", {"zeitAufloesung": 99})
        self.anfrage("PUT", "/api/gleisplan", omrp({"g": 2}), {"Content-Type": "application/zip", "X-Name": "Neu"})
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            r, antwort = self.anfrage("PUT", "/api/komplett", paket, {"Content-Type": "application/zip"})
            self.assertEqual(r.status, 200)
            self.assertEqual({ev.naechste(t)["typ"] for t in ("spurplan", "gleisplan", "einstellungen")}, {"spurplan", "gleisplan", "einstellungen"})
        finally:
            ev.schliessen()
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Spur")
        self.assertEqual(self.json("GET", "/api/einstellungen")[1], {"zeitAufloesung": 10})
        r, roh = self.anfrage("GET", "/api/gleisplan")
        self.assertEqual((roh, r.getheader("X-Name")), (gleis, "Gleis"))
        self.assertEqual(int(r.getheader("X-Stand")), 3)
        arten = {e["art"] for e in self.json("GET", "/api/sicherungen")[1]}
        self.assertEqual(arten, {"spurplan", "gleisplan"}, "der überschriebene Stand ist gesichert")

    def test_prueft_alles_bevor_geschrieben_wird(self):
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Bleibt"})
        schlecht = zip_aus(spurplan__json=json.dumps({**PLAN, "name": "Neu"}), gleisplan__omrp=b"kein zip",
                           einstellungen__json="{}")
        r, antwort = self.anfrage("PUT", "/api/komplett", schlecht, {"Content-Type": "application/zip"})
        self.assertEqual(r.status, 400)
        self.assertIn("gleisplan.omrp", json.loads(antwort)["fehler"])
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Bleibt")
        self.assertEqual(self.json("GET", "/api/einstellungen")[1], {})
        for roh in (b"", b"kein zip", zip_aus(fremd__txt="x"),
                    zip_aus(einstellungen__json='{"tief": {"x": 1}}'), zip_aus(spurplan__json='{"nein": 1}')):
            self.assertEqual(self.anfrage("PUT", "/api/komplett", roh, {"Content-Type": "application/zip"})[0].status, 400)
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Bleibt")


class SchutzTest(ServerTest):
    """Der Schutz selbst gehört der Suite und wird dort geprüft; hier nur, dass er für diese Routen gilt."""

    def test_fremde_webseite_darf_nichts_schreiben(self):
        boese = {"Origin": "http://boese.example"}
        self.assertEqual(self.anfrage("PUT", "/api/einstellungen", {"a": 1}, dict(boese))[0].status, 403)
        self.assertEqual(self.anfrage("PUT", "/api/gleisplan", omrp(), dict(boese, **{"Content-Type": "application/zip"}))[0].status, 403)
        self.assertEqual(self.anfrage("POST", "/api/befehl", {"typ": "abfrage"}, {"Host": "boese.example.com"})[0].status, 403)
        self.assertEqual(self.json("GET", "/api/gleisplan")[0], 404, "nichts wurde geschrieben")

    def test_ohne_json_oder_x_suite_nichts(self):
        self.assertEqual(self.anfrage("POST", "/api/grundstellung", roh_kopf=True)[0].status, 415)
        self.assertEqual(self.anfrage("PUT", "/api/komplett", b"x", {"Content-Type": "application/zip"}, roh_kopf=True)[0].status, 415)

    def test_gleisplaner_schickt_nur_application_zip(self):
        r, antwort = self.anfrage("PUT", "/api/gleisplan", omrp(), {"Content-Type": "application/zip"}, roh_kopf=True)
        self.assertEqual((r.status, json.loads(antwort)), (200, {"stand": 1}))


class AblageDirekt(unittest.TestCase):
    """Die Ablage ohne Server, mit einer Uhr, die der Test vorstellt."""

    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.t = 1_000_000.0
        self.a = A.Ablage(Path(self.tmp.name), lambda: self.t)

    def tearDown(self):
        self.tmp.cleanup()

    def test_gleichzeitige_sicherung_gleiche_sekunde_kollidiert_nicht(self):
        self.a.speichere_gleisplan(omrp({"n": 0}), "a")
        ids = {self.a.sichere("gleisplan", erzwingen=True) for _ in range(3)}
        self.assertEqual(len(ids), 3)
        self.assertEqual(len(self.a.sicherungen()), 3)

    def test_name_wird_bereinigt(self):
        e = self.a.speichere_gleisplan(omrp(), "  \x00Plan\n ")
        self.assertEqual(e["name"], "Plan")
        self.assertEqual(self.a.speichere_gleisplan(omrp(), "")["name"], "Gleisplan")


if __name__ == "__main__":
    unittest.main()
