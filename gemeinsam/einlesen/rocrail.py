"""Rocrail: die Loks (`<lc>`) aus plan.xml.

Die Bedeutung von `prot` und `V_mode` ist nicht an echten Dateien geprüft: nur Eindeutiges wird übernommen.
"""
from __future__ import annotations

from .. import lokformat
from . import gemein

TITEL = "Rocrail (plan.xml)"
_PROTOKOLLE = {"M": "mm", "N": "dcc", "L": "dcc"}


def erkennt(name: str, daten: bytes) -> bool:
    return not gemein.ist_zip(daten) and gemein.wurzelname(daten) in ("plan", "lclist")


def _lok(lc) -> dict:
    hinweise = []
    prot = (lc.get("prot") or "").strip()
    protokoll = _PROTOKOLLE.get(prot, prot)
    if prot in ("", "P"):
        hinweise.append("In Rocrail gilt das Protokoll der Zentrale; hier bitte selbst eintragen.")
        protokoll = ""
    vmax = lc.get("V_max")
    if vmax not in (None, "", "0") and lc.get("V_mode") != "kmh":
        hinweise.append(f"„V_max“ ({gemein.kurz(vmax)}) ist nicht sicher in km/h; nicht übernommen.")
        vmax = None
    funktionen = []
    for f in lc.iter("fundef"):
        text, uhr = (f.get("text") or "").strip(), gemein.zahl(f.get("timer"))
        funktion = {"nr": f.get("fn"), "name": text or f"F{gemein.kurz(f.get('fn'))}",
                    "symbol": lokformat.symbol_raten(text), "art": "dauer"}
        if uhr and uhr > 0:
            funktion.update(art="zeit", dauer_s=uhr)
        elif uhr and uhr < 0:
            hinweise.append(f"Der Zeitwert von F{gemein.kurz(f.get('fn'))} ist unbekannt; übernommen als an/aus.")
        funktionen.append(funktion)
    return gemein.baue(lc.get("id"), protokoll, lc.get("addr"), vmax=vmax, funktionen=funktionen, hinweise=hinweise)


def lesen(name: str, daten: bytes) -> list[dict]:
    w = gemein.xml(daten)
    loks = w.findall("lc") if w.tag == "lclist" else w.findall("lclist/lc")
    if not loks:
        raise ValueError("In der Datei steht keine Lok.")
    raus = gemein.Liste()
    raus.hinweis("Symbole wurden aus den Funktionsnamen vermutet.")
    for lc in loks:
        raus.dazu(_lok(lc))
    return raus
