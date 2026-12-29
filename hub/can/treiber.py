"""Die Schnittstelle zwischen dem Kern und einer Zentrale.

Der Kern kennt Warteschlangen, STOPP-Vorrang, Zustand, Fristen und Nur-Lesen. Ein Treiber kennt Kodierung,
Anmeldung, Lebenszeichen, Impulsdauer und Adressversatz. Loks heißen überall nach ihrer CAN-Kennung
(`lokformat.can_id`), auch bei Zentralen ohne CAN.

Nach oben meldet ein Treiber aus `auswerten()` über die `e_…`-Methoden des Kerns.
"""
from __future__ import annotations

from typing import NamedTuple

from gemeinsam import lokformat

from . import bus as can


class Abgelehnt(ValueError):
    pass


class Befehl(NamedTuple):
    """Ein neutraler Befehl an die Zentrale.

    art: go · stop · halt · nothalt · tempo · richtung · funktion · zubehoer · frage_tempo · frage_richtung ·
    frage_funktion · frage. `wert` ist bei Tempo 0–1000, bei Richtung 1 (vor) oder 2 (zurück), bei Funktion 0/1,
    bei Zubehör die Stellung; `strom` gilt nur für Zubehör.
    """
    art: str
    lok: int = 0
    wert: int | None = None
    nr: int | None = None
    protokoll: str | None = None
    adresse: int = 0
    strom: bool = False
    wiederholt: bool = False


class Treiber:
    name = "zentrale"              # erscheint als Bus-Name
    simulation = False

    # Wie sich die Zentrale verhält
    zeiten: dict = {}              # eigene Vorgaben für die Zeiten des Kerns
    versuche_stopp = 1             # so oft wird ein STOPP/Halt ohne Antwort wiederholt
    versuche_ruhig = 1             # ebenso „Tempo 0“ und „Funktion aus“
    eine_abfrage = False           # eine Anfrage liefert den ganzen Lokzustand
    eine_adresse = False           # mm und dcc mit derselben Adresse sind dieselbe Lok
    halt_ist_zustand = False       # nach „Halt“ fährt bis „Fahrt frei“ nichts
    go_erst_nach_halt = False      # „Fahrt frei“ geht erst, wenn Halt und alle Nullen bestätigt sind
    go_nullt_alle = False          # vor „Fahrt frei“ jede bekannte Lok auf 0, nicht nur die fahrenden
    nothalt_dann_null = True       # nach einem Nothalt noch „Tempo 0“ senden

    def zentrale(self) -> dict:
        raise NotImplementedError

    def oeffnen(self) -> None: ...
    def schliessen(self) -> None: ...
    def beenden(self) -> None: ...

    def stoerung(self) -> str | None:
        return None

    def nach_oeffnen(self) -> None:
        """Nach dem Öffnen, bevor der Bus als bereit gilt."""

    def senden(self, b: Befehl, stand: dict | None = None):
        """Senden; `stand` ist, was der Kern über die Lok weiß. Wirft bus.BusFehler oder bus.Gesperrt."""
        raise NotImplementedError

    def empfangen(self, zeit: float):
        raise NotImplementedError

    def auswerten(self, kern, roh) -> None:
        raise NotImplementedError

    def takt(self) -> None:
        """Lebenszeichen; läuft im Lese-Thread."""

    def pause(self, gesendet, abstand: float) -> float:
        return abstand

    def null_reihenfolge(self, nummern: list[int]) -> list[int]:
        """In welcher Reihenfolge vor „Fahrt frei“ genullt wird (nur mit `go_nullt_alle`)."""
        return nummern

    def braucht_stand(self, b: Befehl) -> bool:
        """Geht dieser Befehl nur, wenn die Fahrtrichtung bekannt ist?"""
        return False

    def impuls_s(self, ms: int) -> float:
        return ms / 1000

    def pruefen(self, b: dict) -> None:
        """Einen geprüften Protokollbefehl annehmen oder `Abgelehnt` werfen."""

    def notstopp(self) -> None:
        """STOPP blind hinterherschicken, wenn die Verbindung als verloren gilt."""

    def sim(self, b: dict) -> None:
        raise Abgelehnt("sim_ms2 gibt es nur mit der Simulation.")


class FremdeZentrale(Treiber):
    """Gemeinsames der Zentralen ohne MS2: was sie nicht können, und die Zubehöradressen."""
    art = ""
    protokolle: tuple[str, ...] = ()
    funktion_max = 31
    eine_abfrage = True
    eine_adresse = True
    nothalt_dann_null = False

    def __init__(self, *, nur_lesen: bool = False, versatz: int = 0):
        self.nur_lesen, self.versatz = nur_lesen, versatz
        self.attrappe = None

    def pruefen(self, b: dict) -> None:
        typ = b["typ"]
        if typ in ("exklusiv", "rahmen", "mithoeren"):
            raise Abgelehnt("Das geht nur mit einer Märklin-Anlage (MS2, rohe CAN-Rahmen).")
        if "lok" in b:
            protokoll, adresse = lokformat.aus_can_id(b["lok"])
            if protokoll not in self.protokolle:
                raise Abgelehnt(f"Diese Zentrale kann kein {protokoll}.")
            nummern = [b["nr"]] if typ == "lok_funktion" else b.get("funktionen", [])
            hoechste = self.funktion_hoechste(protokoll)
            if typ == "lok_funktion" and nummern[0] > hoechste:
                raise Abgelehnt(f"Diese Zentrale schaltet bei {protokoll} nur F0 bis F{hoechste}.")

    def funktion_hoechste(self, protokoll: str) -> int:
        return self.funktion_max

    def sim(self, b: dict) -> None:
        if not self.attrappe:
            super().sim(b)
        self.attrappe.fremd(b)


def treiber_aus_text(text: str, *, nur_lesen: bool = False, gleisbox_starten: bool = False,
                     versatz: int = 0, verlust: float | None = None) -> Treiber:
    """`BAHN_BUS` → Treiber (VERTRAG.md „Zentralen“)."""
    art, _, rest = text.partition(":")
    dazu = {"nur_lesen": nur_lesen, "versatz": versatz}
    if verlust is not None:
        dazu["verlust"] = verlust
    if art == "z21" and rest:
        from .z21 import Z21
        host, _, port = rest.partition(":")
        return Z21(host, int(port or 21105), **dazu)
    if art == "dccex" and rest:
        from .dccex import DccEx
        return DccEx(rest, **dazu)
    if text == "sim:z21":
        from .attrappen import AttrappeZ21
        from .z21 import Z21
        attrappe = AttrappeZ21()
        t = Z21("127.0.0.1", attrappe.port, **dazu)
        t.attrappe, t.simulation = attrappe, True
        return t
    if text == "sim:dccex":
        from .attrappen import AttrappeDccEx
        from .dccex import DccEx
        attrappe = AttrappeDccEx()
        t = DccEx(f"127.0.0.1:{attrappe.port}", **dazu)
        t.attrappe, t.simulation = attrappe, True
        return t
    from .maerklin import Maerklin
    try:
        bus = can.bus_aus_text(text)
    except ValueError:
        raise ValueError(f"unbekannte Zentrale {text!r} – erwartet can:can0, udp:<IP>, z21:<IP>, dccex:<IP|Gerät>, "
                         "sim, sim:z21 oder sim:dccex") from None
    return Maerklin(bus, nur_lesen=nur_lesen, gleisbox_starten=gleisbox_starten, versatz=versatz)
