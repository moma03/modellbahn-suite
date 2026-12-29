"""Hilfen für die Tests: warten, bis etwas eintritt; Nachrichten sammeln."""
import queue
import socket
import threading
import time


def warte_bis(bedingung, zeit=3.0, schritt=0.01):
    ende = time.monotonic() + zeit
    while time.monotonic() < ende:
        if bedingung():
            return True
        time.sleep(schritt)
    return bedingung()


class Sammler:
    """Rückruf, der Meldungen in eine Warteschlange legt."""

    def __init__(self):
        self.q = queue.Queue()

    def __call__(self, m):
        self.q.put(m)

    def naechste(self, typ=None, zeit=3.0, wo=lambda m: True):
        ende = time.monotonic() + zeit
        while True:
            rest = ende - time.monotonic()
            if rest <= 0:
                raise AssertionError(f"keine Meldung {typ!r} innerhalb {zeit} s")
            m = self.q.get(timeout=rest)
            if (typ is None or m.get("typ") == typ) and wo(m):
                return m

    def leer(self, warten=0.3, typ=None):
        """Kommt in `warten` Sekunden keine (passende) Meldung?"""
        try:
            self.naechste(typ, zeit=warten)
            return False
        except (AssertionError, queue.Empty):
            return True


def freier_port(art=socket.SOCK_STREAM):
    s = socket.socket(socket.AF_INET, art)
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class Dienst:
    """Der echte Bahn-Dienst der Suite mit simulierter Gleisbox auf einem freien Port."""

    def __init__(self, port=None, **mehr):
        from hub.can.dienst import CanDienst
        self.can = CanDienst("sim", port=port or freier_port(), **mehr)
        self.can.starten()
        self.port = self.can.port
        self.sim = self.can.kern.bus

    def stoppen(self):
        if self.can:
            self.can.stoppen()
            self.can = None


class Haengt:
    """Das Modul wie im Hub unter /stellwerk/: Wurzel-App, Server und Verbindung zum Bahn-Dienst."""

    def __init__(self, daten, web_ordner, bahn_port, **optionen):
        from gemeinsam import web
        from gemeinsam.bahn import Bahn
        from gemeinsam.modul import Kontext
        from stellwerk.modul import modul

        uhr = optionen.pop("uhr", time.time)
        nachbarn = optionen.pop("nachbarn", ())
        daten.mkdir(parents=True, exist_ok=True)
        self.bahn = Bahn("stellwerk", port=bahn_port, wiederholen=0.05)
        self.modul = modul(Kontext("stellwerk", daten, None, self.bahn,
                                   {"web": str(web_ordner), "stellwerk": "browser", **optionen},
                                   nachbar=lambda x: x in nachbarn), uhr=uhr)
        self.betrieb = self.modul.betrieb
        wurzel = web.App("hub", "Hub")
        wurzel.einhaengen("stellwerk", self.modul.app)
        self.server = web.erzeugen(wurzel)
        self.port = self.server.server_port
        threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True).start()
        self.modul.starten()

    def stoppen(self):
        self.modul.stoppen()
        self.server.shutdown()
        self.server.server_close()
        self.bahn.schliessen()
