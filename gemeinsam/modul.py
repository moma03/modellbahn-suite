"""Was ein Modul dem Hub sagt und was es vom Hub bekommt. Beschrieben in VERTRAG.md, Abschnitt „Module“.

Ein Modul ist ein Python-Paket mit einer Datei `modul.py` und darin `def modul(kontext: Kontext) -> Modul`.
Der Hub ruft sie einmal beim Start auf. Wirft sie, läuft der Hub ohne dieses Modul weiter und zeigt den Grund.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable


@dataclass(frozen=True)
class Seite:
    """Eine Ansicht, die der Hub in eine Spalte legen kann. `pfad` ist relativ zum Modul, z. B. "?platz=links"."""
    id: str
    name: str
    pfad: str = ""
    symbol: str = "funktion"


@dataclass
class Kontext:
    """Was der Hub einem Modul mitgibt."""
    id: str
    daten: Path                          # eigener Ordner, besteht schon; nur dieses Modul schreibt hier
    loks: Any                            # hub.loks.Loks – die eine Lokliste für alle
    bahn: Any                            # gemeinsam.bahn.Bahn – eigene Verbindung zum Bahn-Dienst
    optionen: dict = field(default_factory=dict)              # Startoptionen aus HUB_<ID>_… (klein geschrieben)
    nachbar: Callable[[str], bool] = lambda modul_id: False   # läuft dieses Modul? (für Links dorthin)
    laedt: Callable[[str], bool] = lambda modul_id: False     # lädt dieses Modul gerade noch?


@dataclass
class Modul:
    id: str
    name: str
    app: Any                             # gemeinsam.web.App; der Hub hängt sie unter /<id>/ ein
    seiten: list[Seite]
    symbol: str = "funktion"
    braucht_bahn: bool = False           # nur Hinweis für die Oberfläche: ohne Bahn-Dienst eingeschränkt
    strom: Any = None                    # gemeinsam.web.Verteiler, wird im gemeinsamen Strom des Hubs mitgeliefert
    starten: Callable[[], None] = lambda: None                # Hintergrundarbeit beginnen, kehrt sofort zurück
    stoppen: Callable[[], None] = lambda: None                # beenden, höchstens 3 s
    beschaeftigt: Callable[[], str | None] = lambda: None     # Satz, warum gerade nicht beendet werden darf (Firmware schreiben)
    sichern: Callable[[Path], None] | None = None             # stimmige Kopie der Daten in diesen leeren Ordner
    wiederherstellen: Callable[[Path], None] | None = None    # aus einem solchen Ordner; wirft ValueError, wenn er nicht passt
