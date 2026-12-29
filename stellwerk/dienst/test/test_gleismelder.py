"""Gleismelder bis in den Browser: echter Bahn-Dienst und echter Melder-Prozess der Suite in der Simulation.
(Die Empfängerlogik selbst wird in tests/hub_melder geprüft.)"""
import unittest

from hub.melder.__main__ import Melderdienst

from .hilfe import warte_bis
from .test_modul import Ereignisse, ServerTest

M1 = "E1:2A:7C:04:9B:33"


class ServerGleismelder(ServerTest):
    def melder_starten(self):
        m = Melderdienst("sim", port=self.dienst.port, takt_s=0.2)
        self.addCleanup(m.stoppen)
        m.starten()
        self.assertTrue(warte_bis(lambda: (self.betrieb.zustand.melderquelle.get("bus") or {}).get("name") == "simulation", 5))
        return m

    def test_simulierter_melder_bis_in_den_browser(self):
        self.melder_starten()
        ev = Ereignisse(self.port)
        try:
            stand = ev.naechste("stand")
            self.assertEqual(stand["melder"], [])
            self.assertEqual(stand["verbindung"]["melder"]["bus"]["name"], "simulation")
            self.assertEqual(self.json("POST", "/api/melder/sim", {"adresse": M1.lower(), "belegt": [False, True]}),
                             (200, {"ok": True}))
            e = [ev.naechste("melder") for _ in range(2)]
            self.assertEqual([(x["adresse"], x["kanal"], x["belegt"]) for x in e], [(M1, 1, False), (M1, 2, True)])
            n = self.json("GET", "/api/stand")[1]["melder"][0]
            self.assertEqual((n["adresse"], n["online"], n["belegt"]), (M1, True, [False, True]))
            self.assertEqual(self.json("POST", "/api/melder/sim", {"adresse": M1, "belegt": "ja"})[0], 400)
        finally:
            ev.schliessen()

    def test_ohne_melder_prozess_wird_die_simulation_abgelehnt(self):
        status, antwort = self.json("POST", "/api/melder/sim", {"adresse": M1, "belegt": [True]})
        self.assertEqual(status, 409)
        self.assertIn("Melder-Prozess läuft nicht", antwort["fehler"])

    def test_faellt_der_melder_prozess_weg_ist_alles_unbekannt(self):
        m = self.melder_starten()
        self.json("POST", "/api/melder/sim", {"adresse": M1, "belegt": [True, False]})
        self.assertTrue(warte_bis(lambda: self.json("GET", "/api/stand")[1]["melder"]))
        m.stoppen()
        self.assertTrue(warte_bis(lambda: self.json("GET", "/api/stand")[1]["melder"][0]["belegt"] == [None, None]))
        self.assertFalse(self.json("GET", "/api/info")[1]["melder"]["bus"]["ok"])


if __name__ == "__main__":
    unittest.main()
