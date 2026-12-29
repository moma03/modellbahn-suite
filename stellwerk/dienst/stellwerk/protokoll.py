"""Die Nachrichten zwischen Stelltisch und Anlage (Gateway-Protokoll v1, beschrieben in VERTRAG.md,
Abschnitt „Bahn-Protokoll“) – hier nur die Prüfung dessen, was der Browser schicken darf. Die Verbindung
selbst hält `gemeinsam.bahn.Bahn` im Hub.

Befehle (POST api/befehl):
  {"typ": "zubehoer", "protokoll": "mm"|"dcc", "adresse": 1…, "stellung": 0…3, "schaltzeit_ms": 200}
      Stellung wie bei Märklin: 0 = rot/rund/abzweigend/Hp 0, 1 = grün/gerade/Hp 1, 2 = gelb, 3 = weiß
  {"typ": "gleisspannung", "ein": true|false}
  {"typ": "abfrage"}                      → Antwort "stand"
"""
from __future__ import annotations

import re

VERSION = 1
NAME = "stellwerk-gateway"
ADRESSEN = {"mm": 1024, "dcc": 2048}      # so viele Zubehöradressen kennt das Märklin-CAN-Protokoll
SCHALTZEIT_MS = 200
ADRESSE = re.compile(r"^[0-9A-F]{2}(:[0-9A-F]{2}){5}$")     # BLE-Adresse eines Gleismelders


def melder_kennung(text) -> str | None:
    """BLE-Adresse (in Großbuchstaben) oder Kennung eines Rückmelders der Zentrale (`rbus:1` …), sonst None."""
    text = str(text)
    if ADRESSE.match(text.upper()):
        return text.upper()
    return text if re.fullmatch(r"(rbus|can|loconet|dccex):[0-9:]{1,30}", text) else None


def kanaele_je(kennung: str) -> int:
    """So viele Eingänge darf ein Melder dieser Art haben."""
    return 4 if ADRESSE.match(kennung) else 8


def _ganzzahl(wert, feld: str, von: int, bis: int) -> int:
    if isinstance(wert, bool) or not isinstance(wert, int):
        raise ValueError(f"{feld} muss eine ganze Zahl sein")
    if not von <= wert <= bis:
        raise ValueError(f"{feld} muss zwischen {von} und {bis} liegen")
    return wert


def pruefe_befehl(m: dict) -> dict:
    """Prüft einen Befehl und gibt ihn bereinigt zurück (nur bekannte Felder). Wirft ValueError."""
    if not isinstance(m, dict):
        raise ValueError("Befehl muss ein JSON-Objekt sein")
    typ = m.get("typ")
    if typ == "zubehoer":
        protokoll = m.get("protokoll")
        if protokoll not in ADRESSEN:
            raise ValueError("protokoll muss 'mm' oder 'dcc' sein")
        return {"typ": "zubehoer", "protokoll": protokoll,
                "adresse": _ganzzahl(m.get("adresse"), "adresse", 1, ADRESSEN[protokoll]),
                "stellung": _ganzzahl(m.get("stellung"), "stellung", 0, 3),
                "schaltzeit_ms": _ganzzahl(m.get("schaltzeit_ms", SCHALTZEIT_MS), "schaltzeit_ms", 0, 2550)}
    if typ == "gleisspannung":
        if not isinstance(m.get("ein"), bool):
            raise ValueError("ein muss true oder false sein")
        return {"typ": "gleisspannung", "ein": m["ein"]}
    if typ == "abfrage":
        return {"typ": "abfrage"}
    raise ValueError(f"unbekannter Befehl: {typ!r}")


def schluessel(protokoll: str, adresse: int) -> str:
    """Kurzname einer Zubehöradresse, z. B. 'mm:5'."""
    return f"{protokoll}:{adresse}"


def pruefe_sim(m: dict) -> dict:
    """Prüft einen Simulationsbefehl; wirft ValueError."""
    adresse = str(m.get("adresse", "")).upper()
    if not ADRESSE.match(adresse):
        raise ValueError("adresse muss eine BLE-Adresse sein, z. B. E1:2A:7C:04:9B:33")
    belegt = m.get("belegt")
    if belegt is not None and (not isinstance(belegt, list) or not 1 <= len(belegt) <= 4
                               or not all(isinstance(b, bool) for b in belegt)):
        raise ValueError("belegt muss eine Liste aus 1 bis 4 Wahrheitswerten sein")
    for feld in ("aus", "neustart", "gleisspannung"):
        if feld in m and not isinstance(m[feld], bool):
            raise ValueError(f"{feld} muss true oder false sein")
    return {"typ": "melder_sim", "adresse": adresse, "belegt": belegt, "aus": m.get("aus", False),
            "neustart": m.get("neustart", False), "gleisspannung": m.get("gleisspannung", True)}
