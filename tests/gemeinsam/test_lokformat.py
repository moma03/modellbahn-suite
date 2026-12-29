import copy
import random
import re
import unittest
from pathlib import Path

from gemeinsam import lokformat as lf

SUITE_JS = Path(__file__).resolve().parents[2] / "gemeinsam" / "web" / "suite.js"


def f(nr, name="", symbol="funktion", art="dauer", dauer_s=None, sichtbar=True):
    return {"nr": nr, "name": name, "symbol": symbol, "art": art, "dauer_s": dauer_s, "sichtbar": sichtbar}


def lok(**anders):
    return {"format": lf.FORMAT, "id": "0" * 32, "name": "BR 218", "protokoll": "dcc", "adresse": 3, "mfx_uid": None,
            "vmax": 140, "funktionen": [f(0, "Licht", "licht"), f(1, "Horn", "horn", "moment")], **anders}


def mit(basis, **anders):
    return {**copy.deepcopy(basis), **anders}


def fmit(basis, nr, **anders):
    k = copy.deepcopy(basis)
    next(x for x in k["funktionen"] if x["nr"] == nr).update(anders)
    return k


def ohne(basis, nr):
    k = copy.deepcopy(basis)
    k["funktionen"] = [x for x in k["funktionen"] if x["nr"] != nr]
    return k


def plus(basis, funktion):
    return mit(basis, funktionen=copy.deepcopy(basis["funktionen"]) + [funktion])


def schluessel(konflikte):
    return [c["schluessel"] for c in konflikte]


class Pruefen(unittest.TestCase):
    def test_normalisiert(self):
        k = lf.pruefen(lok(name="  E 103 \n", mfx_uid="7CDEF012", extra=1,
                           funktionen=[{"nr": 5, "unfug": 2}, {"nr": 0, "art": "zeit", "dauer_s": 5.0}]))
        self.assertEqual(k["name"], "E 103")
        self.assertEqual(k["mfx_uid"], "7cdef012")
        self.assertNotIn("extra", k)
        self.assertEqual(k["funktionen"], [f(0, art="zeit", dauer_s=5), f(5)])
        self.assertIs(type(k["funktionen"][0]["dauer_s"]), int)
        self.assertEqual(lf.pruefen(k), k)

    def test_gueltige_grenzen(self):
        for protokoll, adresse in (("mm", 1), ("mm", 255), ("dcc", 10239), ("mfx", 16383), ("mfx", None), (None, None)):
            lf.pruefen(lok(protokoll=protokoll, adresse=adresse))
        lf.pruefen(lok(name="x" * 60, funktionen=[f(31, "y" * 40)], vmax=None))

    def test_abgelehnt(self):
        for anders in ({"id": "A" * 32}, {"id": "0" * 31}, {"id": None}, {"format": "x"}, {"name": ""}, {"name": "  "},
                       {"name": "x" * 61}, {"name": 5}, {"protokoll": "sx"}, {"protokoll": []},
                       {"protokoll": "mm", "adresse": 256}, {"protokoll": "mm", "adresse": 0},
                       {"protokoll": "dcc", "adresse": None}, {"protokoll": None, "adresse": 3},
                       {"adresse": True}, {"adresse": 3.0}, {"adresse": "3"}, {"vmax": False}, {"vmax": 0},
                       {"mfx_uid": "123"}, {"funktionen": {}}, {"funktionen": [1]}, {"funktionen": [f(32)]},
                       {"funktionen": [f(True)]}, {"funktionen": [f(1), f(1)]}, {"funktionen": [f(1, "y" * 41)]},
                       {"funktionen": [f(1, symbol="ufo")]}, {"funktionen": [f(1, symbol=[1])]},
                       {"funktionen": [f(1, art="ewig")]}, {"funktionen": [f(1, art="zeit")]},
                       {"funktionen": [f(1, art="zeit", dauer_s=True)]},
                       {"funktionen": [f(1, art="zeit", dauer_s=float("nan"))]},
                       {"funktionen": [f(1, sichtbar=1)]}):
            with self.assertRaises(ValueError, msg=anders) as e:
                lf.pruefen(lok(**anders))
            self.assertRegex(str(e.exception), r"\.|:")
        with self.assertRaises(ValueError):
            lf.pruefen(None)

    def test_neu_und_stand(self):
        k = lf.neu("Köf", "mm", 44)
        self.assertRegex(k["id"], r"^[0-9a-f]{32}$")
        self.assertRegex(lf.stand(k), r"^[0-9a-f]{64}$")
        self.assertEqual(lf.stand(k), lf.stand(dict(reversed(list(k.items())), unbekannt=1)))
        self.assertNotEqual(lf.stand(k), lf.stand(mit(k, name="Kof")))
        a = lok(funktionen=[f(1, art="zeit", dauer_s=2)])
        self.assertEqual(lf.stand(a), lf.stand(fmit(a, 1, dauer_s=2.0)))


class Symbole(unittest.TestCase):
    def test_raten(self):
        for name, erwartet in {
                "Spitzenlicht": "licht", "Headlight": "licht", "Fernlicht": "fernlicht", "High beam": "fernlicht",
                "Innenbeleuchtung": "innenlicht", "Führerstandsbeleuchtung": "fuehrerstand", "Cab light": "fuehrerstand",
                "Fahrgeräusch": "motor", "Engine sound": "motor", "Dampfpfeife": "pfeife", "Schaffnerpfiff": "pfeife",
                "Signalhorn": "horn", "Bell": "glocke", "Glocke": "glocke", "Bahnhofsansage": "ansage",
                "Telex-Kupplung": "kupplung", "Coupler": "kupplung", "Bremsenquietschen": "bremse",
                "Brake squeal": "bremse", "Rauchgenerator": "rauch", "Luftpumpe": "pumpe", "Kompressor": "pumpe",
                "Türen schließen": "tuer", "Door": "tuer", "Pantograph": "pantograf", "Rangiergang": "rangiergang",
                "ABV aus": "rangiergang", "Sound aus": "stumm", "Mute": "stumm", "Kohle schaufeln": "sound",
                "F7": "funktion", "": "funktion"}.items():
            self.assertEqual(lf.symbol_raten(name), erwartet, name)

    def test_zeichen_und_namen_in_suite_js(self):
        js = SUITE_JS.read_text("utf-8")
        namen = js[js.index("const SYMBOLE = {"):]
        namen = namen[:namen.index("};")]
        self.assertEqual(dict(re.findall(r'(\w+): "([^"]*)"', namen)), lf.SYMBOLE)
        zeichen = js[js.index("const ZEICHEN = {"):]
        zeichen = set(re.findall(r"^    (\w+): '<", zeichen[:zeichen.index("};")], re.M))
        oberflaeche = set("plus zahnrad zurueck vor stopp suche datei werkzeug stern papierkorb stift link hochladen "
                          "warnung haken schliessen menue teilen lok wagen stelltisch ms2 teil gleise".split())
        self.assertEqual(zeichen, set(lf.SYMBOLE) | oberflaeche)


class Can(unittest.TestCase):
    def test_kennungen(self):
        for protokoll, adresse, nummer in (("mm", 24, 24), ("mfx", 5, 0x4005), ("dcc", 3, 0xC003)):
            self.assertEqual(lf.can_id({"protokoll": protokoll, "adresse": adresse}), nummer)
            self.assertEqual(lf.aus_can_id(nummer), (protokoll, adresse))
        self.assertIsNone(lf.can_id(lok(protokoll="mfx", adresse=None)))
        self.assertIsNone(lf.can_id(lok(protokoll=None, adresse=None)))
        for nummer in (0, 256, 0x4000, 0x8000, 0xC000, 0xC000 + 10240, -1):
            self.assertIsNone(lf.aus_can_id(nummer), nummer)


class Mischen(unittest.TestCase):
    B = lok()

    def misch(self, hier, dort, basis="B"):
        basis = self.B if basis == "B" else basis
        e, k = lf.zusammenfuehren(basis, hier, dort)
        self.assertEqual(lf.pruefen(e), e)
        e2, k2 = lf.zusammenfuehren(basis, dort, hier)       # symmetrisch bis auf hier/dort
        self.assertEqual(k2, [{"schluessel": c["schluessel"], "hier": c["dort"], "dort": c["hier"]} for c in k])
        self.assertEqual(lf.aufloesen(e, k, {c["schluessel"]: "dort" for c in k}), e2)
        return e, k

    def test_01_nichts_geaendert(self):
        self.assertEqual(self.misch(self.B, self.B), (self.B, []))

    def test_02_eine_seite(self):
        for neu in (mit(self.B, name="neu"), mit(self.B, vmax=None), ohne(self.B, 1), plus(self.B, f(9, "x"))):
            self.assertEqual(self.misch(neu, self.B), (lf.pruefen(neu), []))
            self.assertEqual(self.misch(self.B, neu), (lf.pruefen(neu), []))

    def test_03_verschiedene_felder(self):
        e, k = self.misch(mit(self.B, name="neu"), mit(self.B, vmax=100))
        self.assertEqual((e["name"], e["vmax"], k), ("neu", 100, []))

    def test_04_gleiche_aenderung(self):
        self.assertEqual(self.misch(mit(self.B, name="x"), mit(self.B, name="x"))[1], [])

    def test_05_name_streit(self):
        e, k = self.misch(mit(self.B, name="a"), mit(self.B, name="b"))
        self.assertEqual(k, [{"schluessel": "name", "hier": "a", "dort": "b"}])
        self.assertEqual(e["name"], "a")

    def test_06_protokoll_und_adresse_sind_eins(self):
        e, k = self.misch(mit(self.B, adresse=7), mit(self.B, protokoll="mm"))
        self.assertEqual(k, [{"schluessel": "adresse", "hier": {"protokoll": "dcc", "adresse": 7},
                              "dort": {"protokoll": "mm", "adresse": 3}}])
        self.assertEqual((e["protokoll"], e["adresse"]), ("dcc", 7))

    def test_07_funktion_unterfelder(self):
        e, k = self.misch(fmit(self.B, 0, name="Spitze"), fmit(self.B, 0, symbol="fernlicht"))
        self.assertEqual((e["funktionen"][0]["name"], e["funktionen"][0]["symbol"], k), ("Spitze", "fernlicht", []))

    def test_08_funktionsname_streit(self):
        e, k = self.misch(fmit(self.B, 1, name="Tief"), fmit(self.B, 1, name="Hoch"))
        self.assertEqual(k, [{"schluessel": "f1.name", "hier": "Tief", "dort": "Hoch"}])

    def test_09_art_und_dauer_sind_eins(self):
        e, k = self.misch(fmit(self.B, 1, art="zeit", dauer_s=5), fmit(self.B, 1, art="dauer"))
        self.assertEqual(schluessel(k), ["f1.art"])
        self.assertEqual(k[0]["hier"], {"art": "zeit", "dauer_s": 5})

    def test_10_geloescht_gegen_unveraendert(self):
        e, k = self.misch(ohne(self.B, 1), mit(self.B, name="neu"))
        self.assertEqual(([x["nr"] for x in e["funktionen"]], e["name"], k), ([0], "neu", []))

    def test_11_geloescht_gegen_geaendert(self):
        for hier, dort in ((ohne(self.B, 1), fmit(self.B, 1, name="neu")), (fmit(self.B, 1, name="neu"), ohne(self.B, 1))):
            e, k = self.misch(hier, dort)
            self.assertEqual(schluessel(k), ["f1"])
            self.assertEqual(len(e["funktionen"]), len(hier["funktionen"]))    # „hier“ gilt vorläufig

    def test_12_beide_geloescht(self):
        e, k = self.misch(ohne(self.B, 1), ohne(self.B, 1))
        self.assertEqual((len(e["funktionen"]), k), (1, []))

    def test_13_beide_neu(self):
        self.assertEqual(self.misch(plus(self.B, f(5, "a")), plus(self.B, f(5, "a")))[1], [])
        e, k = self.misch(plus(self.B, f(5, "Pfeife", "pfeife")), plus(self.B, f(5, "", "pfeife")))
        self.assertEqual((e["funktionen"][-1]["name"], k), ("Pfeife", []))
        e, k = self.misch(plus(self.B, f(5, "a")), plus(self.B, f(5, "b")))
        self.assertEqual(schluessel(k), ["f5.name"])
        e, k = self.misch(plus(self.B, f(5)), plus(self.B, f(6)))
        self.assertEqual(([x["nr"] for x in e["funktionen"]], k), ([0, 1, 5, 6], []))

    def test_14_ohne_basis(self):
        a = lok(vmax=None, funktionen=[f(0, "", "licht"), f(2)], protokoll="mfx", adresse=None)
        b = lok(vmax=120, funktionen=[f(0, "Licht", "licht"), f(3)], protokoll="mfx", adresse=9)
        e, k = self.misch(a, b, None)
        self.assertEqual(k, [])
        self.assertEqual((e["vmax"], e["adresse"], e["funktionen"][0]["name"]), (120, 9, "Licht"))
        self.assertEqual([x["nr"] for x in e["funktionen"]], [0, 2, 3])
        leer = lok(protokoll=None, adresse=None)
        self.assertEqual(self.misch(leer, lok(), None)[0]["adresse"], 3)

    def test_15_ohne_basis_streit(self):
        e, k = self.misch(lok(name="a"), lok(name="b", vmax=1, protokoll="mm"), None)
        self.assertEqual(schluessel(k), ["name", "adresse", "vmax"])
        e, k = self.misch(lok(protokoll="mm", adresse=3), lok(protokoll="mfx", adresse=None), None)
        self.assertEqual((schluessel(k), e["protokoll"], e["adresse"]), (["adresse"], "mm", 3))

    def test_16_aufloesen(self):
        hier = fmit(ohne(mit(self.B, name="a"), 1), 0, sichtbar=False)
        dort = fmit(fmit(mit(self.B, name="b"), 0, symbol="fernlicht"), 1, name="neu")
        e, k = lf.zusammenfuehren(self.B, hier, dort)
        self.assertEqual(schluessel(k), ["name", "f1"])
        r = lf.aufloesen(e, k, {"f1": "dort"})
        self.assertEqual((r["name"], r["funktionen"][1]["name"], r["funktionen"][0]["sichtbar"]), ("a", "neu", False))
        self.assertEqual(lf.aufloesen(e, k, {}), e)
        for wahl in ({"vmax": "dort"}, {"name": "beide"}):
            with self.assertRaises(ValueError):
                lf.aufloesen(e, k, wahl)

    # ------------------------------------------------------------ Zufall

    @staticmethod
    def zufall(r):
        def funktion(nr):
            art = r.choice(lf.ARTEN)
            return f(nr, r.choice(["", "a", "b"]), r.choice(["licht", "horn"]), art,
                     r.choice([2, 5]) if art == "zeit" else None, r.choice([True, False]))
        protokoll = r.choice(lf.PROTOKOLLE)
        return lok(name=r.choice("abc"), protokoll=protokoll, adresse=r.randint(1, 9), vmax=r.choice([None, 80, 120]),
                   mfx_uid=r.choice([None, "0" * 8]),
                   funktionen=[funktion(n) for n in sorted(r.sample(range(8), r.randint(0, 6)))])

    def test_17_nicht_ueberlappend_nie_konflikt(self):
        r = random.Random(4)
        for _ in range(1500):
            basis, anders = self.zufall(r), self.zufall(r)
            hier, dort, erwartet = (copy.deepcopy(basis) for _ in range(3))

            def seiten():                                     # welche Seite(n) die Änderung machen
                return r.choice([(0,), (1,), (0, 1), ()])

            def setze(felder, quelle, ziele):
                for z in ziele:
                    z.update({k: quelle[k] for k in felder})

            for _, felder in lf._LOKFELDER:
                if s := seiten():
                    setze(felder, anders, [(hier, dort)[i] for i in s] + [erwartet])
            funktionen = lambda k: {x["nr"]: x for x in k["funktionen"]}
            b, a, h, d, e = (funktionen(k) for k in (basis, anders, hier, dort, erwartet))
            for nr in range(8):
                if nr in b and nr in a:
                    if r.random() < 0.2:                      # eine Seite löscht, die andere lässt sie
                        r.choice([h, d]).pop(nr)
                        e.pop(nr)
                        continue
                    for _, felder in lf._FUNKFELDER:
                        if s := seiten():
                            setze(felder, a[nr], [(h, d)[i][nr] for i in s] + [e[nr]])
                elif nr in a and (s := seiten()):             # neu
                    for t in [(h, d)[i] for i in s] + [e]:
                        t[nr] = dict(a[nr])
                elif nr in b and (s := seiten()):             # gelöscht
                    for t in [(h, d)[i] for i in s] + [e]:
                        t.pop(nr, None)
            for k, t in ((hier, h), (dort, d), (erwartet, e)):
                k["funktionen"] = list(t.values())
            ergebnis, konflikte = self.misch(hier, dort, basis)
            self.assertEqual((ergebnis, konflikte), (lf.pruefen(erwartet), []), (basis, hier, dort))

    def test_18_beliebig_immer_gueltig_und_symmetrisch(self):
        r = random.Random(5)
        for i in range(1500):
            basis, hier, dort = (self.zufall(r) for _ in range(3))
            self.misch(hier, dort, basis if i % 3 else None)


if __name__ == "__main__":
    unittest.main()
