import csv
import datetime as dt
import io
import sqlite3
import tempfile
import unittest
from pathlib import Path

from betriebswerk import daten, wartung
from betriebswerk.server import MAX_UPLOAD
from gemeinsam import ablage, lokformat
from hub.loks import Loks

from .hilfe import JPEG, MitServer, pdf


class Felder(MitServer):
    def test_gleichzeitige_aenderung_wird_nicht_ueberschrieben(self):
        fid = self.fahrzeug()
        pfad = "/api/fahrzeuge/" + fid
        self.ruf("PUT", pfad, {"alt": {"hersteller": None}, "neu": {"hersteller": "Roco"}})
        r = self.ruf("PUT", pfad, {"alt": {"hersteller": None}, "neu": {"hersteller": "Piko"}}, 409)
        self.assertEqual(r["felder"], {"hersteller": "Roco"})
        # ein anderes Feld bleibt davon unberührt (auch in der Lokliste)
        self.ruf("PUT", pfad, {"alt": {"preis": None}, "neu": {"preis": "99 €"}})
        adresse = {"alt": {"protokoll": None, "adresse": None}, "neu": {"protokoll": "dcc", "adresse": 5}}
        self.ruf("PUT", pfad, adresse)
        self.ruf("PUT", pfad, {"alt": {"protokoll": None, "adresse": None}, "neu": {"protokoll": "mm", "adresse": 7}}, 409)
        self.ruf("PUT", pfad, {"alt": {"protokoll": "dcc", "adresse": 5}, "neu": {"protokoll": "mm", "adresse": 999}}, 400)
        self.ruf("PUT", pfad, {"alt": {"id": fid}, "neu": {"id": "x"}}, 400)

    def test_funktionen(self):
        fid = self.fahrzeug()
        pfad = f"/api/fahrzeuge/{fid}/funktionen"
        licht = {"nr": 0, "name": "Licht", "symbol": "licht"}
        self.ruf("PUT", pfad, {"aenderungen": [{"nr": 0, "alt": None, "neu": licht}]})
        r = self.ruf("PUT", pfad, {"aenderungen": [{"nr": 1, "alt": None, "neu": {"nr": 1, "name": "Horn"}},
                                                  {"nr": 0, "alt": None, "neu": {**licht, "name": "Anders"}}]}, 409)
        self.assertEqual(r["felder"]["f0"]["name"], "Licht")
        self.assertEqual([f["nr"] for f in self.akte(fid)["konfig"]["funktionen"]], [0])      # alles oder nichts
        self.ruf("PUT", pfad, {"aenderungen": [{"nr": 2, "alt": None, "neu": {"nr": 3}}]}, 400)

    def test_wartung_cv_teile_umbau(self):
        fid = self.fahrzeug()
        a = self.ruf("POST", f"/api/fahrzeuge/{fid}/aufgaben", {"titel": "Ölen", "intervall_tage": 10})["id"]
        self.assertEqual(self.akte(fid)["aufgaben"][0]["status"], "unbekannt")
        alt = (dt.date.today() - dt.timedelta(days=30)).isoformat()
        self.ruf("POST", f"/api/aufgaben/{a}/erledigt", {"datum": alt})
        self.assertEqual(self.ruf("GET", "/api/fahrzeuge")["fahrzeuge"][0]["wartung"], "faellig")
        self.ruf("POST", f"/api/aufgaben/{a}/erledigt", {})
        self.ruf("POST", f"/api/aufgaben/{a}/erledigt", {"datum": "2000-01-01"})             # Nachtrag
        x = self.akte(fid)
        self.assertEqual((x["aufgaben"][0]["status"], len(x["log"])), ("ok", 3))
        self.assertIsNone(x["log"][0]["stunden"])

        self.ruf("PUT", f"/api/fahrzeuge/{fid}/cv/3", {"alt": None, "neu": {"wert": 12, "notiz": "sanfter"}})
        self.ruf("PUT", f"/api/fahrzeuge/{fid}/cv/3", {"alt": None, "neu": {"wert": 1}}, 409)
        teil = self.ruf("POST", "/api/teile", {"bezeichnung": "Haftreifen", "fahrzeug": fid, "bestand": 1})["id"]
        u = self.ruf("POST", f"/api/fahrzeuge/{fid}/umbauten",
                     {"titel": "LED", "datum": "2026-01-02", "teile": [{"id": teil, "anzahl": 2}]})["id"]
        x = self.akte(fid)
        self.assertEqual(x["umbauten"][0]["teile"], [{"id": teil, "bezeichnung": "Haftreifen", "anzahl": 2}])
        self.ruf("PUT", f"/api/umbauten/{u}", {"alt": {"text": None}, "neu": {"text": "Innenbeleuchtung"}})
        self.ruf("POST", "/api/teile", {"bezeichnung": "x", "link": "javascript:alert(1)"}, 400)
        treffer = self.ruf("GET", "/api/suche?q=innenbeleucht")["treffer"]
        self.assertEqual([t["art"] for t in treffer], ["umbau"])

    def test_csv(self):
        fid = self.fahrzeug("=1+1")
        self.ruf("PUT", "/api/fahrzeuge/" + fid, {"alt": {"artikelnr": None}, "neu": {"artikelnr": "73456; x"}})
        status, kopf, roh = self.roh("GET", "/api/export.csv")
        self.assertIn("attachment", kopf["Content-Disposition"])
        zeilen = list(csv.reader(io.StringIO(roh.decode("utf-8-sig")), delimiter=";"))
        self.assertEqual((zeilen[1][0], zeilen[1][6]), ("'=1+1", "73456; x"))


class Fristen(unittest.TestCase):
    HEUTE = dt.date(2026, 6, 1)

    def status(self, stunden=None, **a):
        return wartung.bewerten(a, stunden, self.HEUTE)

    def test_tage(self):
        self.assertEqual(self.status(intervall_tage=100, zuletzt_datum="2026-05-01")["status"], "ok")
        self.assertEqual(self.status(intervall_tage=40, zuletzt_datum="2026-04-25")["status"], "bald")
        r = self.status(intervall_tage=30, zuletzt_datum="2026-04-25")
        self.assertEqual((r["status"], r["rest_tage"]), ("faellig", -7))
        self.assertEqual(self.status(intervall_tage=30)["status"], "unbekannt")

    def test_stunden(self):
        self.assertEqual(self.status(intervall_stunden=10, zuletzt_stunden=0)["status"], "unbekannt")
        self.assertIn("unbekannt", self.status(intervall_stunden=10, zuletzt_stunden=0)["satz"])
        self.assertEqual(self.status(12, intervall_stunden=10, zuletzt_stunden=0)["status"], "faellig")
        self.assertEqual(self.status(9.5, intervall_stunden=10, zuletzt_stunden=0)["status"], "bald")
        self.assertEqual(self.status(5, intervall_stunden=10)["status"], "unbekannt")
        beides = self.status(intervall_tage=100, zuletzt_datum="2026-05-30", intervall_stunden=10)
        self.assertEqual((beides["status"], "Betriebsstunden unbekannt" in beides["satz"]), ("ok", True))

    def test_stunden_aus_der_lokliste(self):
        self.assertIsNone(daten.stunden({"laufzeit_s": 0, "laufzeit_start_s": None}))
        self.assertEqual(daten.stunden({"laufzeit_s": 0, "laufzeit_start_s": 0}), 0)
        self.assertEqual(daten.stunden({"laufzeit_s": 5400, "laufzeit_start_s": None}), 1.5)


class Uploads(MitServer):
    def test_art_nach_inhalt(self):
        boese = self.hoch("/api/dokumente?name=anleitung.pdf", b"<script>alert(1)</script>")["id"]
        status, kopf, _ = self.roh("GET", f"/api/dokumente/{boese}/datei")
        self.assertEqual(kopf["Content-Type"], "application/octet-stream")
        self.assertTrue(kopf["Content-Disposition"].startswith("attachment"))
        echt = self.hoch("/api/dokumente?name=ohne-endung", pdf(["Hallo"]))["id"]
        status, kopf, _ = self.roh("GET", f"/api/dokumente/{echt}/datei")
        self.assertEqual(kopf["Content-Type"], "application/pdf")
        self.assertTrue(kopf["Content-Disposition"].startswith("inline"))

    def test_falsch_zu_gross_leer(self):
        fid = self.fahrzeug()
        self.hoch(f"/api/fahrzeuge/{fid}/bild", pdf(["x"]), "PUT", 415)
        self.hoch(f"/api/fahrzeuge/{fid}/bild", b"\xff\xd8\xff" + bytes(3 << 20), "PUT", 413)
        self.hoch("/api/dokumente?name=leer", b"", erwartet=400)
        self.hoch("/api/dokumente?name=x&typ=unsinn", b"abc", erwartet=400)
        # nur die Länge ankündigen: der Server muss vor dem Lesen ablehnen
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        c.putrequest("POST", "/betriebswerk/api/dokumente?name=gross")
        c.putheader("X-Suite", "1")
        c.putheader("Content-Length", str(MAX_UPLOAD + 1))
        c.endheaders()
        self.assertEqual(c.getresponse().status, 413)
        c.close()
        self.assertEqual(list(self.werk.dateien.iterdir()), [])
        self.assertEqual(list(self.werk.zwischen.iterdir()), [])

    def test_geteiltes_dokument(self):
        a, b = self.fahrzeug("A"), self.fahrzeug("B")
        eins = self.hoch(f"/api/dokumente?name=decoder.pdf&typ=decoder&fahrzeug={a}", pdf(["MX"]))
        zwei = self.hoch(f"/api/dokumente?name=kopie.pdf&fahrzeug={b}", pdf(["MX"]))
        self.assertEqual((zwei["id"], zwei["schon_da"]), (eins["id"], True))
        self.assertEqual(len(list(self.werk.dateien.iterdir())), 1)
        weg = f"/api/dokumente/{eins['id']}"
        self.ruf("DELETE", weg, erwartet=409)
        for fid in (a, b):
            self.ruf("POST", weg + "/verknuepfen", {"fahrzeug": fid, "an": False})
        self.ruf("DELETE", weg)
        self.assertEqual(list(self.werk.dateien.iterdir()), [])

class Lokliste(MitServer):
    """Konfiguration, Bild, Laufzeit und Papierkorb liegen in der gemeinsamen Lokliste."""

    def test_lok_aus_dem_fahrpult_hat_eine_leere_akte(self):
        lid = self.loks.schreibe(lokformat.neu("Vom Pult", "dcc", 7), None)["konfig"]["id"]
        x = self.akte(lid)
        self.assertEqual((x["art"], x["hersteller"], x["dokumente"], x["stunden"]), ("lok", None, [], None))
        self.assertEqual(self.ruf("GET", "/api/fahrzeuge")["fahrzeuge"][0]["name"], "Vom Pult")
        self.assertEqual(self.ruf("GET", "/api/verwaist")["akten"], [])

    def test_speichern_nimmt_den_jetzigen_stand(self):
        fid = self.fahrzeug()
        e = self.loks.lies(fid)
        self.loks.schreibe({**e["konfig"], "vmax": 120}, e["stand"])       # inzwischen im Fahrpult geändert
        self.ruf("PUT", f"/api/fahrzeuge/{fid}/funktionen",
                 {"aenderungen": [{"nr": 2, "alt": None, "neu": {"nr": 2, "name": "Horn", "symbol": "horn"}}]})
        k = self.loks.lies(fid)["konfig"]
        self.assertEqual((k["vmax"], k["funktionen"][0]["name"]), (120, "Horn"))

    def test_zwischendurch_geaendert(self):
        fid = self.fahrzeug()
        echt, einmal = self.loks.schreibe, []

        def dazwischen(konfig, basis):
            if not einmal:
                einmal.append(1)
                e = self.loks.lies(fid)
                echt({**e["konfig"], "vmax": 99}, e["stand"])
            return echt(konfig, basis)

        self.loks.schreibe = dazwischen
        self.ruf("PUT", "/api/fahrzeuge/" + fid, {"alt": {"name": "BR 218"}, "neu": {"name": "V 160"}})
        self.assertEqual({k: self.loks.lies(fid)["konfig"][k] for k in ("name", "vmax")}, {"name": "V 160", "vmax": 99})

    def test_papierkorb_und_endgueltig(self):
        fid = self.fahrzeug()
        self.hoch(f"/api/dokumente?name=a.pdf&fahrzeug={fid}", pdf(["a"]))
        self.ruf("DELETE", f"/api/fahrzeuge/{fid}?endgueltig=1", erwartet=409)
        self.ruf("DELETE", "/api/fahrzeuge/" + fid)
        self.assertTrue(self.loks.lies(fid)["geloescht"])
        self.ruf("PUT", "/api/fahrzeuge/" + fid, {"alt": {"name": "BR 218"}, "neu": {"name": "x"}}, 409)
        self.ruf("POST", f"/api/fahrzeuge/{fid}/wiederherstellen", {})
        self.ruf("DELETE", "/api/fahrzeuge/" + fid)
        self.ruf("DELETE", f"/api/fahrzeuge/{fid}?endgueltig=1")
        self.assertIsNone(self.loks.lies(fid))
        d = self.ruf("GET", "/api/dokumente")["dokumente"]
        self.assertEqual((len(d), d[0]["fahrzeuge"]), (1, []))

    def test_verwaiste_akte(self):
        fid, leer = self.fahrzeug("Mit Unterlagen"), self.fahrzeug("Ohne")
        self.hoch(f"/api/dokumente?name=a.pdf&fahrzeug={fid}", pdf(["a"]))
        for x in (fid, leer):                  # anderswo endgültig gelöscht
            self.loks.loesche(x)
            self.loks.endgueltig(x)
        self.assertEqual([a["name"] for a in self.ruf("GET", "/api/verwaist")["akten"]], ["Mit Unterlagen"])
        self.assertEqual(self.ruf("GET", "/api/dokumente")["dokumente"][0]["fahrzeuge"][0]["name"],
                         "Mit Unterlagen (verwaist)")
        self.ruf("POST", "/api/verwaist/" + fid, {})
        self.assertEqual(len(self.akte(fid)["dokumente"]), 1)
        self.assertEqual(self.ruf("GET", "/api/verwaist")["akten"], [])

    def test_bild_und_laufzeit(self):
        fid = self.fahrzeug()
        self.hoch(f"/api/fahrzeuge/{fid}/bild", JPEG, "PUT")
        status, kopf, roh = self.roh("GET", "/api/bild/" + fid)
        self.assertEqual((status, kopf["Content-Type"], roh), (200, "image/jpeg", JPEG))
        self.ruf("DELETE", f"/api/fahrzeuge/{fid}/bild")
        self.assertEqual(self.roh("GET", "/api/bild/" + fid)[0], 404)
        self.loks.laufzeit_dazu(fid, 5400)
        self.assertEqual(self.akte(fid)["stunden"], 1.5)
        self.ruf("PUT", "/api/fahrzeuge/" + fid, {"alt": {"start_stunden": None}, "neu": {"start_stunden": 10}})
        self.assertEqual(self.akte(fid)["stunden"], 11.5)
        self.ruf("PUT", "/api/fahrzeuge/" + fid, {"alt": {"start_stunden": None}, "neu": {"start_stunden": 2}}, 409)

    def test_ereignis_bei_aenderung_im_pult(self):
        gemeldet = []
        self.werk.melden = lambda: gemeldet.append(1)
        self.loks.schreibe(lokformat.neu("A"), None)
        self.assertEqual(gemeldet, [1])

    def test_seiten_unter_dem_vorsatz(self):
        for pfad, was in (("/", b"app.js"), ("/app.js", b"Betriebswerk"), ("/app.css", b".eingebettet")):
            status, _, roh = self.roh("GET", pfad)
            self.assertEqual(status, 200)
            self.assertIn(was, roh)


class Sicherung(MitServer):
    def test_hin_und_zurueck(self):
        fid = self.fahrzeug("Gesichert")
        self.hoch(f"/api/dokumente?name=a.pdf&fahrzeug={fid}", pdf(["a"]))
        self.ruf("POST", "/api/teile", {"bezeichnung": "Alt", "fahrzeug": fid})
        with tempfile.TemporaryDirectory() as t:
            self.modul.sichern(Path(t))
            self.hoch(f"/api/dokumente?name=b.pdf&fahrzeug={fid}", pdf(["b"]))
            self.ruf("POST", "/api/teile", {"bezeichnung": "Neu"})
            self.modul.wiederherstellen(Path(t))
            self.assertEqual([x["bezeichnung"] for x in self.ruf("GET", "/api/teile")["teile"]], ["Alt"])
            self.assertEqual(len(self.akte(fid)["dokumente"]), 1)
            self.assertEqual(len(list(self.werk.dateien.iterdir())), 1)
            # kaputte Sicherungen ändern nichts
            datei = next((Path(t) / "dateien").iterdir())
            datei.unlink()
            with self.assertRaises(ValueError):
                self.modul.wiederherstellen(Path(t))
            (Path(t) / "betriebswerk.db").write_bytes(b"kaputt" * 100)
            with self.assertRaises(ValueError):
                self.modul.wiederherstellen(Path(t))
            (Path(t) / "betriebswerk.db").unlink()
            v = sqlite3.connect(Path(t) / "betriebswerk.db")
            v.execute("CREATE TABLE fremd(x)")
            v.close()
            with self.assertRaises(ValueError):
                self.modul.wiederherstellen(Path(t))
        self.assertEqual(len(self.ruf("GET", "/api/teile")["teile"]), 1)


class Migration(unittest.TestCase):
    def test_neu_wiederholt_und_zu_neu(self):
        with tempfile.TemporaryDirectory() as t:
            loks = Loks(Path(t) / "hub")
            self.addCleanup(loks.schliessen)
            w = daten.Werk(t, loks)
            fid = w.neu("A", "lok")
            w.schliessen()
            w = daten.Werk(t, loks)
            self.assertEqual(w.liste()[0]["id"], fid)
            self.assertEqual(w.db.zeile("PRAGMA user_version")[0], len(daten.SCHEMA))
            self.assertNotIn("konfig", [r[1] for r in w.db.abfrage("PRAGMA table_info(fahrzeug)")])
            w.schliessen()
            # ein angehängtes Schema hebt den Bestand an, ein neuerer Stand wird nicht angefasst
            db = ablage.Datenbank(Path(t) / "betriebswerk.db", [*daten.SCHEMA, "ALTER TABLE teil ADD COLUMN neu TEXT"])
            self.assertEqual(db.zeile("SELECT count(*) FROM fahrzeug")[0], 1)
            db.schliessen()
            with self.assertRaises(RuntimeError):
                daten.Werk(t, loks)
