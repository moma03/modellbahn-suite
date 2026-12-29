"""Halt als Zustand der Zentrale (Z21): der Stellwerk-Dienst gibt „angehalten“ an die Browser weiter."""
import unittest

from stellwerk.zustand import Zustand


class Angehalten(unittest.TestCase):
    def test_halt_bei_vorhandenem_strom_kommt_an(self):
        z = Zustand(None)
        z.uebernehmen({"typ": "gleisspannung", "ein": True})
        self.assertNotIn("angehalten", z.stand())
        ereignis = z.uebernehmen({"typ": "gleisspannung", "ein": True, "angehalten": True})
        self.assertEqual([(e["ein"], e["angehalten"]) for e in ereignis], [(True, True)])
        self.assertTrue(z.stand()["angehalten"])
        ereignis = z.uebernehmen({"typ": "gleisspannung", "ein": True, "angehalten": False})
        self.assertIs(ereignis[0]["angehalten"], False)
        z.uebernehmen({"typ": "stand", "gleisspannung": True, "angehalten": True})
        self.assertTrue(z.stand()["angehalten"])
        z.uebernehmen({"typ": "stand", "gleisspannung": True})
        self.assertNotIn("angehalten", z.stand())


if __name__ == "__main__":
    unittest.main()
