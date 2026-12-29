import tempfile
import unittest
from pathlib import Path

from netz import tagebuch as tb


def stand(kabel=False, wlan=None):
    return {"lan": {"kabel": kabel, "adresse": "10.0.0.5/24" if kabel else None},
            "wlan": {"vorhanden": True, "verbunden": bool(wlan), "adresse": wlan},
            "hotspot": {"aktiv": False}, "meldungen": []}


class TagebuchTest(unittest.TestCase):
    def test_schreibt_nur_aenderungen(self):
        with tempfile.TemporaryDirectory() as t:
            zeit = [0.0]
            can = ["ERROR-ACTIVE"]
            b = tb.Tagebuch(Path(t) / "x" / "tagebuch.log", can=lambda: can[0], spannung=lambda: False, uhr=lambda: zeit[0])
            b.schreibe("Start")
            b.stand(stand())
            b.stand(stand())
            b.stand(stand(wlan="10.0.0.6/24"))
            can[0] = "ERROR-PASSIVE"
            zeit[0] = 11
            b.stand(stand(wlan="10.0.0.6/24"))
            z = b.pfad.read_text("utf-8").splitlines()
            self.assertEqual(len(z), 4)
            self.assertIn("Kabel nicht verbunden · WLAN nicht verbunden", z[1])
            self.assertIn("WLAN 10.0.0.6/24", z[2])
            self.assertIn("+11s", z[3])
            self.assertIn("ERROR-PASSIVE", z[3])

    def test_volle_datei_wird_abgeloest_und_fehler_stoeren_nicht(self):
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "tagebuch.log"
            p.write_text("x" * (tb.MAX_BYTES + 1))
            tb.Tagebuch(p).schreibe("neu")
            self.assertLess(p.stat().st_size, 100)
            self.assertTrue((Path(t) / "tagebuch.alt").exists())
            tb.Tagebuch(p / "geht" / "nicht").schreibe("egal")


if __name__ == "__main__":
    unittest.main()
