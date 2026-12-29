"""Mehrere Anlagen, die aktive Anlage, Versionen mit Kommentar und die Umstellung alter Datenordner."""
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from urllib.parse import quote

from stellwerk import ablage as A

from .test_modul import PLAN, Ereignisse, ServerTest
from .test_web import omrp


class Umstellung(unittest.TestCase):
    def test_alter_datenordner_wird_erste_anlage(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "spurplan.json").write_text(json.dumps({**PLAN, "name": "Alt"}))
            (d / "gleisplan.omrp").write_bytes(omrp({"x": 1}))
            (d / "gleisplan.json").write_text(json.dumps({"name": "Bahnhof Süd", "stand": 4, "zeit": 1}))
            (d / "sicherungen").mkdir()
            (d / "sicherungen" / "spurplan-100-0.json").write_text(json.dumps(PLAN))
            (d / "einstellungen.json").write_text("{}")
            a = A.Ablage(d)
            self.assertEqual(a.aktiv, "a1")
            self.assertFalse((d / "spurplan.json").exists())
            self.assertTrue((d / "einstellungen.json").exists(), "Einstellungen bleiben für alle Anlagen")
            self.assertEqual(json.loads(a.spurplan_datei.read_text())["name"], "Alt")
            self.assertEqual(a.gleisplan_info()["stand"], 4)
            self.assertEqual(len(a.sicherungen()), 1)
            liste = a.anlagen()
            self.assertEqual([(x["id"], x["name"], x["aktiv"]) for x in liste["anlagen"]], [("a1", "Bahnhof Süd", True)])
            # beim zweiten Start bleibt alles, wie es ist
            self.assertEqual(A.Ablage(d).anlagen()["anlagen"][0]["name"], "Bahnhof Süd")

    def test_leerer_ordner(self):
        with tempfile.TemporaryDirectory() as tmp:
            a = A.Ablage(Path(tmp))
            self.assertEqual(a.anlagen()["anlagen"][0]["name"], "Meine Anlage")
            with self.assertRaises(ValueError):
                a.lege_version_an(None, "nichts da")


class AnlagenApi(ServerTest):
    def anlagen(self):
        return self.json("GET", "/api/anlagen")[1]

    def test_neu_laden_kopieren_loeschen(self):
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Eins"})
        status, antwort = self.json("POST", "/api/anlagen", {"name": "Messe"})
        self.assertEqual((status, antwort["id"]), (200, "a2"))
        self.assertEqual(self.anlagen()["aktiv"], "a1", "neu heißt noch nicht geladen")
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            self.assertEqual(self.json("POST", "/api/anlagen/a2/aktivieren")[0], 200)
            self.assertEqual(ev.naechste("anlage")["id"], "a2")
            self.assertEqual(ev.naechste("spurplan")["name"], None)
        finally:
            ev.schliessen()
        self.assertEqual(self.json("GET", "/api/spurplan")[0], 404, "die neue Anlage ist leer")
        self.assertEqual(self.json("GET", "/api/info")[1]["anlage"], "a2")
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Messeplan"})
        # Kopie der ersten Anlage
        kopie = self.json("POST", "/api/anlagen", {"vorlage": "a1"})[1]["id"]
        x = {e["id"]: e for e in self.anlagen()["anlagen"]}
        self.assertEqual((x[kopie]["name"], x[kopie]["spurplan"]), ("Kopie von Meine Anlage", "Eins"))
        self.assertEqual(x["a2"]["spurplan"], "Messeplan")
        # umbenennen, löschen – die aktive nicht
        self.assertEqual(self.json("PUT", f"/api/anlagen/{kopie}", {"name": "Probe"})[0], 200)
        self.assertEqual(self.json("PUT", f"/api/anlagen/{kopie}", {"name": "  "})[0], 400)
        self.assertEqual(self.json("DELETE", "/api/anlagen/a2")[0], 400)
        self.assertEqual(self.json("DELETE", f"/api/anlagen/{kopie}")[0], 200)
        self.assertEqual(self.json("DELETE", f"/api/anlagen/{kopie}")[0], 404)
        self.assertEqual(self.json("POST", "/api/anlagen/a9/aktivieren")[0], 404)
        self.assertEqual(self.json("POST", "/api/anlagen", {"vorlage": "../x"})[0], 404)
        r, roh = self.anfrage("PUT", "/api/spurplan", {**PLAN, "name": "falsch"}, {"Content-Type": "application/json", "X-Anlage": "a1"})
        self.assertEqual(r.status, 409, "der Editor hatte noch a1 offen")
        self.json("POST", "/api/anlagen/a1/aktivieren")
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Eins")

    def test_versionen(self):
        r, roh = self.anfrage("PUT", "/api/spurplan", {**PLAN, "name": "v1"},
                              {"Content-Type": "application/json", "X-Kommentar": quote("Bahnhof fertig")})
        self.assertEqual(json.loads(roh), {"ok": True, "version": 1})
        self.anfrage("PUT", "/api/gleisplan", omrp({"g": 1}), {"Content-Type": "application/zip", "X-Name": "G"})
        self.jetzt += 100
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "v2"})
        self.assertEqual(self.json("POST", "/api/anlagen/a1/versionen", {"kommentar": "mit Gleisplan"}), (200, {"ok": True, "version": 2}))
        liste = self.json("GET", "/api/anlagen/a1/versionen")[1]
        self.assertEqual([(v["nr"], v["kommentar"], v["spurplan_name"], v["gleisplan"] is not None) for v in liste],
                         [(2, "mit Gleisplan", "v2", True), (1, "Bahnhof fertig", "v1", False)])
        self.assertEqual(self.anlagen()["anlagen"][0]["versionen"], 2)
        # Datei einer Version
        self.assertEqual(self.json("GET", "/api/anlagen/a1/versionen/1/spurplan")[1]["name"], "v1")
        self.assertEqual(self.json("GET", "/api/anlagen/a1/versionen/1/gleisplan")[0], 404)
        r, roh = self.anfrage("GET", "/api/anlagen/a1/versionen/2/gleisplan")
        self.assertEqual(json.loads(zipfile.ZipFile(io.BytesIO(roh)).read("layout.json")), {"g": 1})
        # gleiche Inhalte liegen nur einmal da
        self.json("POST", "/api/anlagen/a1/versionen", {"kommentar": "nochmal"})
        self.assertEqual(len(list((self.daten / "anlagen" / "a1" / "dateien").iterdir())), 3)
        # zurück zu Version 1: der jetzige Stand landet in den Sicherungen
        ev = Ereignisse(self.port)
        try:
            ev.naechste("stand")
            self.assertEqual(self.json("POST", "/api/anlagen/a1/versionen/1/wiederherstellen")[0], 200)
            self.assertEqual(ev.naechste("spurplan")["name"], "v1")
        finally:
            ev.schliessen()
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "v1")
        self.assertIn("v2", [s["name"] for s in self.json("GET", "/api/sicherungen")[1]])
        self.assertEqual(self.json("POST", "/api/anlagen/a1/versionen/7/wiederherstellen")[0], 404)

    def test_komplettsicherung_nimmt_alle_anlagen_mit(self):
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Eins"})
        self.json("POST", "/api/anlagen/a1/versionen", {"kommentar": "erste"})
        zwei = self.json("POST", "/api/anlagen", {"name": "Zwei"})[1]["id"]
        self.json("POST", f"/api/anlagen/{zwei}/aktivieren")
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "Zweiter"})
        r, paket = self.anfrage("GET", "/api/komplett")
        self.json("DELETE", "/api/anlagen/a1")
        self.json("PUT", "/api/spurplan", {**PLAN, "name": "weg"})
        r, antwort = self.anfrage("PUT", "/api/komplett", paket, {"Content-Type": "application/zip"})
        self.assertEqual(r.status, 200, antwort)
        a = self.anlagen()
        self.assertEqual((a["aktiv"], [x["name"] for x in a["anlagen"]]), (zwei, ["Meine Anlage", "Zwei"]))
        self.assertEqual(self.json("GET", "/api/spurplan")[1]["name"], "Zweiter")
        self.assertEqual(len(self.json("GET", "/api/anlagen/a1/versionen")[1]), 1)
        self.assertIn("weg", [s["name"] for s in self.json("GET", "/api/sicherungen")[1]])
        # ein Zip mit fremden Pfaden wird abgelehnt
        puffer = io.BytesIO()
        with zipfile.ZipFile(puffer, "w") as z:
            z.writestr("anlagen/a1/../../boese.json", "{}")
        self.assertEqual(self.anfrage("PUT", "/api/komplett", puffer.getvalue(), {"Content-Type": "application/zip"})[0].status, 400)
