"""Einlesen und Ausgeben: je Format eine selbst geschriebene Probe, dazu kaputte und feindliche Dateien."""
import io
import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from unittest import mock

from gemeinsam import lokformat, web
from gemeinsam.einlesen import dienst, gemein, lesen, tabelle, z21
from hub.loks import Loks

JPEG, PNG = b"\xff\xd8\xff\xe0" + b"x" * 40, b"\x89PNG\r\n\x1a\n" + b"x" * 40

CS2 = """[lokomotive]
version
 .minor=3
session
 .id=1
lokomotive
 .uid=0x3
 .name=Probe V 60
 .adresse=0x3
 .typ=dcc
 .vmax=200
 .tachomax=60
 .funktionen
 ..nr=0
 ..typ=1
 ..dauer=0
 .funktionen
 ..nr=3
 ..typ=8
 ..dauer=-1
 .funktionen_2
 ..nr=16
 ..typ=20
 ..dauer=5
lokomotive
 .uid=0x4005
 .name=Probe mfx
 .adresse=0x5
 .typ=mfx
 .mfxuid=0x0badcafe
 .vmax=255
lokomotive
 .name=Probe SX
 .typ=sx1
 .adresse=0x7
"""

JMRI_LOK = """<locomotive id="Probe 101" dccAddress="1101" maxSpeed="80">
 <locoaddress><dcclocoaddress number="1101" longaddress="yes"/><number>1101</number><protocol>dcc_long</protocol></locoaddress>
 <functionlabels>
  <functionlabel num="0" lockable="true">Licht</functionlabel>
  <functionlabel num="2" lockable="false">Horn</functionlabel>
  <functionlabel num="40" lockable="true">zu hoch</functionlabel>
 </functionlabels>
</locomotive>"""
JMRI = f'<?xml version="1.0" encoding="UTF-8"?><?xml-stylesheet type="text/xsl" href="x.xsl"?>' \
       f'<roster-config><roster>{JMRI_LOK}<locomotive id="Alt SX"><locoaddress><number>5</number>' \
       f'<protocol>selectrix</protocol></locoaddress></locomotive></roster></roster-config>'

ROCRAIL = """<?xml version="1.0" encoding="UTF-8"?>
<plan><lclist>
 <lc id="Probe 218" addr="18" prot="N" V_max="140" V_mode="kmh">
  <fundef fn="0" text="Licht" timer="0"/><fundef fn="3" text="Pfiff" timer="2"/></lc>
 <lc id="Probe MM" addr="24" prot="M" V_max="80" V_mode="percent"/>
 <lc id="Probe Vorgabe" addr="9" prot="P"/>
</lclist></plan>"""


def zip_aus(dateien: dict) -> bytes:
    puffer = io.BytesIO()
    with zipfile.ZipFile(puffer, "w", zipfile.ZIP_DEFLATED) as z:
        for name, inhalt in dateien.items():
            z.writestr(name, inhalt)
    return puffer.getvalue()


def datenbank(befehle: str) -> bytes:
    with tempfile.TemporaryDirectory() as ordner:
        v = sqlite3.connect(Path(ordner) / "a.db")
        v.executescript(befehle)
        v.commit()
        v.close()
        return (Path(ordner) / "a.db").read_bytes()


Z21_DB = """
CREATE TABLE vehicles(id INTEGER PRIMARY KEY, name TEXT, full_name TEXT, address INTEGER, max_speed INTEGER,
  type INTEGER, image_name TEXT, position INTEGER);
CREATE TABLE functions(id INTEGER PRIMARY KEY, vehicle_id INTEGER, function INTEGER, shortcut TEXT,
  image_name TEXT, button_type INTEGER, time TEXT, position INTEGER);
INSERT INTO vehicles VALUES (1,'Probe E 10','',10,150,0,'a.jpg',0), (2,'Probe Wagen','',3,0,2,'b.png',1),
  (3,'Probe Kran','',4,NULL,9,'c.gif',2);
INSERT INTO functions VALUES (1,1,0,'','light',0,'0',0), (2,1,1,'Pfiff','whistle_long',1,'0',1),
  (3,1,2,'','horn_high',2,'2.5',2), (4,1,3,'','',7,NULL,3);
"""


def z21_datei(befehle=Z21_DB):
    return zip_aus({"export/x/Loco.sqlite": datenbank(befehle), "export/x/a.jpg": JPEG, "export/x/b.png": PNG,
                    "export/x/c.gif": b"GIF89a...."})


def kurz(e):
    k = e["konfig"]
    return k["name"], k["protokoll"], k["adresse"], k["vmax"]


def funktionen(e):
    return [(f["nr"], f["name"], f["symbol"], f["art"], f["dauer_s"]) for f in e["konfig"]["funktionen"]]


class Formate(unittest.TestCase):
    def lies(self, format_, daten):
        erkannt, eintraege = lesen("irgendwas.bin", daten)
        self.assertEqual(erkannt, format_)
        for e in eintraege:
            self.assertEqual(lokformat.pruefen(e["konfig"]), e["konfig"])
        return eintraege

    def kaputt(self, daten, satz=""):
        with self.assertRaises(ValueError) as f:
            lesen("x", daten)
        self.assertIn(satz, str(f.exception))

    def test_cs2(self):
        a, b, c = self.lies("cs2", CS2.encode())
        self.assertEqual(kurz(a), ("Probe V 60", "dcc", 3, 60))
        self.assertEqual(funktionen(a), [(0, "Licht", "licht", "dauer", None), (3, "F3", "funktion", "moment", None),
                                         (16, "F16", "funktion", "zeit", 5)])
        self.assertEqual((kurz(b), b["konfig"]["mfx_uid"]), (("Probe mfx", "mfx", 5, None), "0badcafe"))
        self.assertIn("Decoderwert", b["hinweise"][0])
        self.assertEqual(kurz(c), ("Probe SX", None, None, None))
        self.assertIn("sx1", c["hinweise"][0])
        self.kaputt(b"[lokomotive]\nversion\n .minor=3\n", "keine Lok")

    def test_jmri_datei_einzeln_und_roster(self):
        a, b = self.lies("jmri", JMRI.encode())
        self.assertEqual(kurz(a), ("Probe 101", "dcc", 1101, None))
        self.assertEqual(funktionen(a), [(0, "Licht", "licht", "dauer", None), (2, "Horn", "horn", "moment", None)])
        self.assertIn("F0 bis F31", " ".join(a["hinweise"]))
        self.assertIn("Prozent", " ".join(a["hinweise"]))
        self.assertEqual(kurz(b), ("Alt SX", None, None, None))
        einzeln = f"<locomotive-config>{JMRI_LOK}</locomotive-config>".encode()
        self.assertEqual(len(self.lies("jmri", einzeln)), 1)
        archiv = zip_aus({"roster.xml": JMRI, "roster/Probe.xml": einzeln})
        self.assertEqual([e["konfig"]["name"] for e in self.lies("jmri", archiv)], ["Probe 101", "Alt SX"])
        self.kaputt(b"<roster-config><roster>", "beschädigt")

    def test_rocrail(self):
        a, b, c = self.lies("rocrail", ROCRAIL.encode())
        self.assertEqual(kurz(a), ("Probe 218", "dcc", 18, 140))
        self.assertEqual(funktionen(a)[1], (3, "Pfiff", "pfeife", "zeit", 2))
        self.assertEqual(kurz(b), ("Probe MM", "mm", 24, None))
        self.assertIn("km/h", b["hinweise"][0])
        self.assertEqual(kurz(c), ("Probe Vorgabe", None, None, None))
        self.kaputt(b"<plan><lclist/></plan>", "keine Lok")
        self.kaputt(b"<plan><lclist>", "beschädigt")

    def test_z21(self):
        a, wagen, kran = self.lies("z21", z21_datei())
        self.assertEqual(kurz(a), ("Probe E 10", "dcc", 10, 150))
        self.assertEqual(funktionen(a), [(0, "Licht", "licht", "dauer", None), (1, "Pfiff", "pfeife", "moment", None),
                                         (2, "Horn", "horn", "zeit", 2.5), (3, "F3", "funktion", "dauer", None)])
        self.assertEqual(a["bild"], JPEG)
        self.assertIn("Tastenart", " ".join(a["hinweise"]))
        self.assertEqual((kurz(wagen), wagen["bild"]), (("Probe Wagen", None, None, None), PNG))
        self.assertNotIn("bild", kran)                                    # GIF ist es nicht
        self.assertFalse(kran["auswaehlen"])
        with mock.patch.object(z21, "MAX_BILD", 10):
            self.assertNotIn("bild", self.lies("z21", z21_datei())[0])

    def test_z21_kaputt_und_feindlich(self):
        self.kaputt(zip_aus({"Loco.sqlite": b"kein sqlite"}), "beschädigt")
        self.kaputt(zip_aus({"Loco.sqlite": b"SQLite format 3\0" + b"\x07" * 3000}), "beschädigt")
        self.kaputt(z21_datei("CREATE TABLE anderes(x);"), "keine Tabelle")
        sicht = "CREATE TABLE functions(vehicle_id); CREATE VIEW vehicles AS " \
                "WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM r) SELECT x AS id FROM r;"
        self.kaputt(z21_datei(sicht), "keine Tabelle")
        endlos = "CREATE TABLE functions(vehicle_id); CREATE TABLE vehicles(id); INSERT INTO vehicles " \
                 "WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM r WHERE x<5000) SELECT x FROM r;"
        self.kaputt(z21_datei(endlos), "zu viele")
        with mock.patch.object(z21, "MAX_DB", 100):
            self.kaputt(z21_datei(), "zu groß")

    def test_xml_mit_dtd_und_tiefe(self):
        bombe = '<?xml version="1.0"?><!DOCTYPE plan [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]>' \
                '<plan><lclist><lc id="&b;"/></lclist></plan>'
        for daten in (bombe.encode(), bombe.encode("utf-16"),
                      b'<!DOCTYPE roster-config SYSTEM "file:///etc/passwd"><roster-config/>'):
            self.kaputt(daten, "DTD")
        self.kaputt(zip_aus({"roster.xml": "<!DOCTYPE roster-config []><roster-config/>"}), "DTD")
        self.kaputt(b"<plan>" + b"<a>" * 100 + b"</a>" * 100 + b"</plan>", "verschachtelt")

    def test_zip_bombe_und_pfade(self):
        self.kaputt(zip_aus({"../Loco.sqlite": "x"}), "unerlaubte Pfade")
        self.kaputt(zip_aus({"/roster.xml": "x"}), "unerlaubte Pfade")
        self.kaputt(zip_aus({"roster.xml": "<roster-config>" + " " * (gemein.MAX_TEXT + 1)}), "zu groß")
        self.kaputt(z21_datei()[:200], "beschädigt")
        self.kaputt(zip_aus({"bild.png": PNG}), "kenne ich nicht")

    def test_unbekannt_leer_und_grenzen(self):
        self.kaputt(b"", "leer")
        self.kaputt(b"\x00\x01\x02 irgendwas", "kenne ich nicht")
        self.kaputt(b'{"format": "modellbahn-loks/1", "loks": [', "JSON")
        self.kaputt(b'{"format": "modellbahn-loks/1", "loks": ' + b"[" * 100_000, "JSON")
        self.kaputt(b"name\n" + b"x\n" * (gemein.MAX_LOKS + 1), "mehr als")
        self.kaputt(b'name;adresse\n"' + b"x" * 200_000, "beschädigt")

    def test_tabelle_von_hand(self):
        text = "Name,Protokoll,Adresse,Vmax,F0,F1,F2,Farbe\n" \
               "Köf,MM,24,45,Licht,Pfiff {moment},Kran {links},rot\n\n,sx2,abc,schnell,,,,\n"
        for kodierung in ("utf-8", "utf-8-sig", "cp1252", "utf-16"):
            a, b = self.lies("tabelle", text.encode(kodierung))
            self.assertEqual(kurz(a), ("Köf", "mm", 24, 45))
            self.assertEqual(funktionen(a), [(0, "Licht", "licht", "dauer", None),
                                             (1, "Pfiff", "pfeife", "moment", None),
                                             (2, "Kran {links}", "funktion", "dauer", None)])
            self.assertEqual(kurz(b), (gemein.OHNE_NAMEN, None, None, None))
            self.assertEqual(len(b["hinweise"]), 3)
        self.assertEqual([e["konfig"]["name"] for e in self.lies("tabelle", tabelle.vorlage())],
                         ["Beispiel BR 218", "Beispiel Köf"])


def schwierig():
    f = lambda nr, name, symbol="funktion", art="dauer", dauer=None, sichtbar=True: \
        {"nr": nr, "name": name, "symbol": symbol, "art": art, "dauer_s": dauer, "sichtbar": sichtbar}
    return [
        lokformat.neu("=SUMME(A1)", "dcc", 10239, vmax=999, funktionen=[
            f(0, "Licht", "licht"), f(1, "", "funktion"), f(2, "Pfiff", "horn", "zeit", 2.5, False),
            f(3, "a;b \"c\", {d}", "sound", "moment"), f(31, "'=x", "funktion"), f(4, "Horn {moment}", "horn")]),
        lokformat.neu("'Ohne Adresse", "mfx", None, mfx_uid="0badcafe"),
        lokformat.neu("Wagen", None, None),
    ]


class Routen(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.loks = Loks(Path(ordner.name))
        self.addCleanup(self.loks.schliessen)
        app = web.App("hub", "Hub")
        dienst.routen(app, self.loks)
        server = web.erzeugen(app)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.adresse = f"http://127.0.0.1:{server.server_address[1]}"

    def ruf(self, pfad, daten=None, roh=None, kopf=None):
        if daten is not None:
            roh, kopf = json.dumps(daten).encode(), {"Content-Type": "application/json"}
        anfrage = urllib.request.Request(self.adresse + pfad, roh, kopf or {})
        try:
            with urllib.request.urlopen(anfrage, timeout=10) as a:
                status, inhalt = a.status, a.read()
        except urllib.error.HTTPError as f:
            with f:
                status, inhalt = f.code, f.read()
        return status, inhalt

    def vorschau(self, datei):
        status, inhalt = self.ruf("/api/einlesen/vorschau", roh=datei, kopf={"X-Suite": "1"})
        self.assertEqual(status, 200, inhalt)
        return json.loads(inhalt)

    def einlesen(self, vorschau, auswahl):
        status, inhalt = self.ruf("/api/einlesen", {"kennung": vorschau["kennung"], "auswahl": auswahl})
        return status, json.loads(inhalt)

    def konfigs(self):
        return [e["konfig"] for e in self.loks.alle()]

    def test_ausgeben_und_wieder_einlesen_ist_gleich(self):
        vorher = schwierig()
        for k in vorher:
            self.loks.schreibe(k, None)
        for format_ in ("json", "csv"):
            status, datei = self.ruf("/api/loks/export?format=" + format_)
            self.assertEqual(status, 200)
            self.assertEqual([e["konfig"] for e in lesen("x", datei)[1]], vorher, format_)
            for e in self.loks.alle():
                self.loks.loesche(e["konfig"]["id"])
                self.loks.endgueltig(e["konfig"]["id"])
            v = self.vorschau(datei)
            status, a = self.einlesen(v, [{"nr": i, "ziel": None} for i in range(3)])
            self.assertEqual((status, a), (200, {"angelegt": 3, "geaendert": 0, "fehler": []}))
            self.assertEqual(self.konfigs(), vorher, format_)
        einer = json.loads(self.ruf("/api/loks/export?ids=" + vorher[1]["id"])[1])
        self.assertEqual(einer["loks"], [vorher[1]])
        self.assertEqual(self.ruf("/api/loks/export?format=xml")[0], 400)
        self.assertEqual(self.ruf("/api/einlesen/vorlage.csv")[0], 200)

    def test_vorhandene_markiert_und_nie_still_geaendert(self):
        alt = lokformat.neu("Meine 218", "dcc", 18, vmax=90, funktionen=[
            {"nr": 0, "name": "Spitze", "symbol": "licht"}, {"nr": 3, "name": "Mein Pfiff", "symbol": "pfeife"}])
        stand = self.loks.schreibe(alt, None)["stand"]
        datei = b"name;protokoll;adresse;vmax;F0;F3\nBR 218;dcc;18;140;Licht;F3\n"
        v = self.vorschau(datei)
        e = v["eintraege"][0]
        self.assertEqual((e["dublette"], e["auswaehlen"], e["treffer"][0]["id"]), ("adresse", False, alt["id"]))
        self.assertEqual(self.konfigs(), [alt])                          # die Vorschau schreibt nichts
        status, a = self.einlesen(v, [{"nr": 0, "ziel": alt["id"], "stand": "0" * 64}])
        self.assertEqual((a["geaendert"], len(a["fehler"])), (0, 1))
        self.assertEqual(self.konfigs(), [alt])
        status, a = self.einlesen(v, [{"nr": 0, "ziel": alt["id"], "stand": stand}])
        self.assertEqual((a["geaendert"], a["fehler"]), (1, []))
        [neu] = self.konfigs()
        self.assertEqual((neu["name"], neu["adresse"], neu["vmax"]), ("BR 218", 18, 90))
        self.assertEqual([f["name"] for f in neu["funktionen"]], ["Licht", "Mein Pfiff"])
        status, a = self.einlesen(v, [{"nr": 0, "ziel": None}])          # „neu anlegen“ geht auch
        self.assertEqual((a["angelegt"], len(self.konfigs())), (1, 2))

    def test_bild_und_falsche_anfragen(self):
        v = self.vorschau(z21_datei())
        self.assertEqual([e["bild"] for e in v["eintraege"]], [True, True, False])
        self.assertEqual(self.einlesen(v, [{"nr": 0, "ziel": None}])[0], 200)
        [eintrag] = self.loks.alle()
        self.assertEqual(self.loks.bild(eintrag["konfig"]["id"]).read_bytes(), JPEG)
        for auswahl in ([], [{"nr": 9}], [{"nr": True}], [{"nr": 0, "ziel": 3}]):
            self.assertEqual(self.einlesen(v, auswahl)[0], 400, auswahl)
        self.assertEqual(self.einlesen({"kennung": "fremd"}, [{"nr": 0}])[0], 409)
        self.assertEqual(self.ruf("/api/einlesen/vorschau", roh=b"x", kopf={"Content-Type": "text/plain"})[0], 415)
        status, inhalt = self.ruf("/api/einlesen/vorschau", roh=b"quatsch", kopf={"X-Suite": "1"})
        self.assertEqual(status, 400)
        self.assertIn("kenne ich nicht", json.loads(inhalt)["fehler"])

    def test_sicherung_der_ms2(self):
        text = "[lokomotive]\n.name=BR 218\n.typ=dcc\n.adresse=0x3\n"
        archiv = zip_aus({"sicherung.json": json.dumps({"loks": [{"name": "BR 218", "datei": "a"}]}), "a": text})
        antwort = json.dumps({"loks": [{"name": "BR 218", "original": text}]}).encode()
        for datei in (archiv, antwort):
            v = self.vorschau(datei)
            self.assertEqual((v["format"], v["eintraege"][0]["konfig"]["name"]), ("ms2", "BR 218"))


if __name__ == "__main__":
    unittest.main()
