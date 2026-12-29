"""Das Austauschformat der Suite: `{"format": "modellbahn-loks/1", "loks": [Konfiguration …]}`."""
from __future__ import annotations

from . import gemein

FORMAT = "modellbahn-loks/1"
TITEL = "Modellbahn-Suite (JSON)"


def erkennt(name: str, daten: bytes) -> bool:
    return gemein.anfang(daten).startswith("{") and b"modellbahn-lok" in daten.replace(b"\0", b"")


def lesen(name: str, daten: bytes) -> list[dict]:
    d = gemein.als_json(daten)
    if isinstance(d, dict) and d.get("format") == "modellbahn-lok/1":
        d = {"format": FORMAT, "loks": [d]}
    if not isinstance(d, dict) or d.get("format") != FORMAT or not isinstance(d.get("loks"), list):
        raise ValueError("Das ist keine Lokliste im Format modellbahn-loks/1.")
    raus = gemein.Liste()
    for k in d["loks"]:
        if not isinstance(k, dict):
            raus.hinweis("Ein Eintrag der Liste ist keine Lok und wurde ausgelassen.")
            continue
        raus.dazu(gemein.baue(k.get("name"), k.get("protokoll"), k.get("adresse"), vmax=k.get("vmax"),
                              mfx_uid=k.get("mfx_uid"), funktionen=k.get("funktionen"), kennung=k.get("id")))
    return raus
