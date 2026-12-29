import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from gemeinsam import lokformat, ms2_import

KENNUNG = "20261015-120000_4D530001"


def text(name, typ, adresse, funktionen=(), mehr=()):
    """Eine `lokinfo`-Antwort, wie die MS2 sie schickt: Zeilen auf 8 Byte aufgefüllt."""
    f = dict(funktionen)
    z = ["[lokomotive]", "lok", f" .uid={adresse}", f" .name={name}", f" .adresse={adresse}", f" .typ={typ}",
         " .av=15", " .velocity=0", " .vmax=255", *mehr]
    for n in range(16):
        t, d = f.get(n, (0, 0))
        z += [" .fkt", f" ..typ={t}", f" ..dauer={d}", " ..wert=0"]
    for n in range(16, 32):
        t, d = f.get(n, (0, 0))
        z += [" .fkt2", f" ..typ2={t}", f" ..dauer2={d}", " ..wert2=0"]
    return b"".join((x + "\n").encode("latin-1").ljust(-(-len(x + "\n") // 8) * 8, b" ") for x in z) + b"\0\0"


def archiv(loks, vorn=KENNUNG + "/", extra=()):
    puffer = io.BytesIO()
    with zipfile.ZipFile(puffer, "w", zipfile.ZIP_DEFLATED) as z:
        eintraege = []
        for i, (name, roh) in enumerate(loks, 1):
            z.writestr(f"{vorn}loks/{i:02d}.txt", roh)
            eintraege.append({"name": name, "datei": f"loks/{i:02d}.txt"})
        z.writestr(vorn + "sicherung.json", json.dumps({"format": 1, "loks": eintraege, "namen": [], "sha256": {}}))
        z.writestr(vorn + "mitschnitt.log", "\n")
        for name, inhalt in extra:
            z.writestr(name, inhalt)
    return puffer.getvalue()


LOKS = [
    ("Köf II", text("Köf II", "mm2_dil8", "0x2c", {0: (1, 0), 1: (5, -1), 2: (138, 0), 17: (20, 8)})),
    ("BR 52", text("BR 52", "dcc", "0x34", {9: ("0x0b", 0)}, [" .tachomax=80"])),
    ("ICE", text("ICE", "mfx", "0x4007", {}, [" .mfxuid=0x7cabcdef"])),
    ("Neu", text("Neu", "mfx", "0x0")),
    ("Alt", text("Alt", "sx2", "0x5")),
]


class Import(unittest.TestCase):
    def pruefe(self, ergebnis):
        self.assertEqual(len(ergebnis), 5)
        for e in ergebnis:
            self.assertEqual(lokformat.pruefen(e["konfig"]), e["konfig"])
        koef, br, ice, neu, alt = (e["konfig"] for e in ergebnis)
        self.assertEqual((koef["name"], koef["protokoll"], koef["adresse"], koef["vmax"]), ("Köf II", "mm", 44, None))
        self.assertEqual([(f["nr"], f["name"], f["symbol"], f["art"], f["dauer_s"]) for f in koef["funktionen"]],
                         [(0, "Licht", "licht", "dauer", None), (1, "F1", "funktion", "moment", None),
                          (2, "F2", "funktion", "moment", None), (17, "F17", "funktion", "zeit", 8)])
        self.assertEqual((br["protokoll"], br["adresse"], br["vmax"], br["funktionen"][0]["name"]), ("dcc", 52, 80, "F9"))
        self.assertEqual((ice["protokoll"], ice["adresse"], ice["mfx_uid"]), ("mfx", 7, "7cabcdef"))
        self.assertEqual((neu["protokoll"], neu["adresse"]), ("mfx", None))
        self.assertEqual((alt["protokoll"], alt["adresse"]), (None, None))
        self.assertEqual([bool(e["hinweise"]) for e in ergebnis], [False, False, False, True, True])

    def test_zip_aus_bytes_datei_und_strom(self):
        roh = archiv(LOKS)
        self.pruefe(ms2_import.aus_zip(roh))
        self.pruefe(ms2_import.aus_zip(io.BytesIO(roh)))
        self.pruefe(ms2_import.aus_zip(archiv(LOKS, vorn="")))
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "s.zip").write_bytes(roh)
            self.pruefe(ms2_import.aus_zip(Path(d) / "s.zip"))
            self.assertEqual([p.name for p in Path(d).iterdir()], ["s.zip"])

    def test_json(self):
        # Form von Archiv.ansehen: felder, funktionen und der Originaltext
        loks = []
        for name, roh in LOKS:
            original = roh.rstrip(b"\0").decode("latin-1")
            felder = ms2_import._felder(original)
            loks.append({"name": name, "felder": felder, "original": original,
                         "funktionen": [f for f in ms2_import._funktionsliste(felder) if f["typ"] != "0"]})
        self.pruefe(ms2_import.aus_json(json.dumps({"loks": loks}).encode()))
        for l in loks:
            del l["original"]
        self.pruefe(ms2_import.aus_json({"loks": loks}))

    def test_luecken(self):
        e = ms2_import.aus_json({"loks": [{}, {"name": "x" * 99, "felder": {"typ": "mm2_prg", "adresse": "kaputt"}},
                                          {"felder": None, "funktionen": [None, {}, {"nr": 40, "typ": "1"},
                                                                          {"nr": 1, "typ": "7", "dauer": None}]}]})
        self.assertEqual([x["konfig"]["protokoll"] for x in e], [None, None, None])
        self.assertEqual(len(e[1]["konfig"]["name"]), 60)
        self.assertEqual([f["nr"] for f in e[2]["konfig"]["funktionen"]], [1])
        self.assertTrue(all(x["hinweise"] for x in e))

    def test_boese_archive(self):
        for roh in (b"kein zip", archiv(LOKS)[:200], archiv(LOKS, extra=[("../x", "1")]),
                    archiv(LOKS, extra=[("/etc/x", "1")]), archiv([("a", b"x" * (2 << 20))]),
                    archiv([("a", b"x")], extra=[(f"leer/{i}", "") for i in range(2001)])):
            with self.assertRaises(ValueError):
                ms2_import.aus_zip(roh)
        with mock.patch.object(ms2_import, "MAX_GESAMT", 500), self.assertRaises(ValueError):
            ms2_import.aus_zip(archiv(LOKS))
        with mock.patch.object(ms2_import, "MAX_ARCHIV", 100), self.assertRaises(ValueError):
            ms2_import.aus_zip(archiv(LOKS))
        for daten in (b"{", [], {"loks": 3}):
            with self.assertRaises(ValueError):
                ms2_import.aus_json(daten)


if __name__ == "__main__":
    unittest.main()
