"""Gemeinsames für die Tests: eine Welt mit erfundener Uhr."""
from netz.konfig import Hotspot, Konfig, Lan, Wlan
from netz.sim import SimSystem
from netz.zustand import Netzwaechter


def konfig(lan=None, wlan=None, hotspot=None) -> Konfig:
    return Konfig(lan or Lan(), wlan or Wlan(), hotspot or Hotspot(passwort="abcdefgh23"))


class Welt:
    def __init__(self, k: Konfig | None = None, **sim):
        self.sim = SimSystem()
        for name, wert in sim.items():
            setattr(self.sim, name, wert)
        self.t = 1000.0
        self.k = k or konfig()
        self.w = Netzwaechter(self.k, self.t)

    def schritt(self, sekunden: int = 1):
        for _ in range(sekunden):
            self.t += 1
            for a in self.w.tick(self.t, self.sim.beobachte()):
                self.sim.ausfuehren(a)

    def arten(self) -> list[str]:
        return [a.art for a in self.sim.aktionen]

    def aendere(self, k: Konfig):
        self.k = k
        self.w.konfig_geaendert(k)

    def kabel_umstecken(self, **sim):
        self.sim.kabel = False
        self.schritt(2)
        for name, wert in sim.items():
            setattr(self.sim, name, wert)
        self.sim.kabel = True

    def meldungen(self) -> str:
        return " | ".join(m["text"] for m in self.w.meldungen())


FEST = Lan("fest", "192.168.1.50/24", "192.168.1.1", ("192.168.1.1",))
