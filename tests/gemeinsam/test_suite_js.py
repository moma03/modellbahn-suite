"""gemeinsam/web/suite.js: der eine STOPP samt Alarm und die Ströme verborgener Seiten."""
import shutil
import subprocess
import unittest
from pathlib import Path

SUITE = Path(__file__).resolve().parents[2]


class SuiteJs(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node fehlt")
    def test_stopp_alarm_und_verborgene_seiten(self):
        r = subprocess.run(["node", Path(__file__).with_name("suite_js.js"), SUITE / "gemeinsam" / "web" / "suite.js"],
                           capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_es_gibt_nur_diesen_stopp(self):
        """Keine Oberfläche schaltet die Gleisspannung selbst aus oder baut einen eigenen Alarm."""
        for datei in ("hub/web/hub.js", "fahrpult/web/fahrpult.js", "hub/web/warten.js"):
            text = (SUITE / datei).read_text(encoding="utf-8")
            self.assertIn("Suite.stopp(", text, datei)
            self.assertNotIn("ein: false", text, datei)
            self.assertNotIn("STOPP nicht bestätigt –", text.replace("Netzteil ziehen\\.", ""), datei)
