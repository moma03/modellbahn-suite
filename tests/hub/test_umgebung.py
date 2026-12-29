"""Was der Code aus der Umgebung liest, muss im Container auch ankommen (compose.yaml, env.beispiel)."""
import re
import unittest
from pathlib import Path

SUITE = Path(__file__).resolve().parents[2]
DOCKER = SUITE / "docker"
# im Image festgelegt oder nur ohne Docker gedacht
NUR_INTERN = {"HUB_DATEN", "HUB_MODULPFADE"}
MODULE = {"fahrpult": SUITE / "fahrpult", "betriebswerk": SUITE / "betriebswerk",
          "stellwerk": SUITE / "stellwerk" / "dienst" / "stellwerk",
          "ms2": SUITE / "ms2" / "ms2suite"}


def gelesen() -> set[str]:
    namen = {"HUB_HOST", "HUB_PORT", "HUB_DATEN"}       # gemeinsam.web.args_grund("HUB")
    for datei in [*(SUITE / "hub").rglob("*.py"), *(SUITE / "gemeinsam").rglob("*.py")]:
        namen |= set(re.findall(r"""(?:environ\.get|umgebung\.get|\bu)\(["']((?:HUB|BAHN|MELDER)_[A-Z_]+)["']""",
                                datei.read_text(encoding="utf-8")))
    for mid, ordner in MODULE.items():
        for datei in ordner.glob("modul.py"):          # fehlt ein Nachbar-Repo, prüft der Test nur den Rest
            text = datei.read_text(encoding="utf-8")
            for name in re.findall(r"""\b(?:optionen|o)(?:\.get\(|\[)["'](\w+)["']""", text):
                namen.add(f"HUB_{mid}_{name}".upper())
    return namen


class Umgebung(unittest.TestCase):
    def test_compose_und_beispiel_passen_zum_code(self):
        code = gelesen()
        self.assertIn("BAHN_BUS", code)
        compose = (DOCKER / "compose.yaml").read_text(encoding="utf-8")
        gesetzt = set(re.findall(r"^\s+((?:HUB|BAHN|MELDER)_[A-Z0-9_]+):", compose, re.M))
        beispiel = set(re.findall(r"^#?((?:HUB|BAHN|MELDER)_[A-Z0-9_]+)=",
                                  (DOCKER / "env.beispiel").read_text(encoding="utf-8"), re.M))
        self.assertEqual(code - gesetzt - NUR_INTERN, set(), "liest der Code, kommt aber nicht in den Container")
        self.assertEqual(beispiel - gesetzt, set(), "steht in env.beispiel, erreicht aber keinen Dienst")
        self.assertEqual(beispiel - code, set(), "steht in env.beispiel, liest aber niemand")
        fehlt_text = {n for n in code - beispiel - NUR_INTERN - {"HUB_HOST", "HUB_BAHN", "BAHN_HOST"}}
        self.assertEqual(fehlt_text, set(), "nicht in env.beispiel erklärt")
        for name in sorted(beispiel):
            self.assertIn("${" + name + ":-", compose, f"{name} aus .env wird nicht durchgereicht")


if __name__ == "__main__":
    unittest.main()
