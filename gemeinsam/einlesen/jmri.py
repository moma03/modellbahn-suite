"""JMRI: roster.xml, eine einzelne roster/<Lok>.xml oder der Export als `.roster` (ZIP)."""
from __future__ import annotations

from .. import lokformat
from . import gemein

TITEL = "JMRI Roster"
_WURZELN = ("roster-config", "locomotive-config")


def _xmls(archiv: gemein.Archiv) -> list[str]:
    return [n for n in archiv.namen if n.lower().endswith(".xml")]


def erkennt(name: str, daten: bytes) -> bool:
    if not gemein.ist_zip(daten):
        return gemein.wurzelname(daten) in _WURZELN
    a = gemein.Archiv(daten)
    return any(gemein.wurzelname(a.lesen(n, gemein.MAX_TEXT)) in _WURZELN for n in _xmls(a)[:20])


def _adresse(lok) -> tuple[str, str | None]:
    """(Protokoll wie in der Datei, Adresse)"""
    ort = lok.find("locoaddress")
    protokoll, adresse, lang = "", None, None
    if ort is not None:
        protokoll = (ort.findtext("protocol") or "").strip()
        adresse = (ort.findtext("number") or "").strip() or None
        dcc = ort.find("dcclocoaddress")
        if dcc is not None:
            adresse, lang = adresse or dcc.get("number"), dcc.get("longaddress")
    adresse = adresse or lok.get("dccAddress")
    if not protokoll and (lang is not None or lok.get("dccAddress")):
        protokoll = "dcc"
    return protokoll, adresse


def _lok(lok) -> dict:
    hinweise = []
    protokoll, adresse = _adresse(lok)
    funktionen = []
    for f in lok.iterfind("functionlabels/functionlabel"):
        text = (f.text or "").strip()
        funktionen.append({"nr": f.get("num"), "name": text or f"F{gemein.kurz(f.get('num'))}",
                           "symbol": lokformat.symbol_raten(text),
                           "art": "moment" if f.get("lockable") == "false" else "dauer",
                           "sichtbar": f.get("visible") != "false"})
    if protokoll in ("mfx", "m4") and adresse:
        hinweise.append("Bei mfx ist nicht sicher, ob die Adresse aus JMRI die SID ist; bitte prüfen.")
    if lok.get("maxSpeed"):
        hinweise.append("„maxSpeed“ ist in JMRI ein Prozentwert; ohne Höchstgeschwindigkeit übernommen.")
    return gemein.baue(lok.get("id"), protokoll, adresse, funktionen=funktionen, hinweise=hinweise)


def lesen(name: str, daten: bytes) -> list[dict]:
    if gemein.ist_zip(daten):
        a = gemein.Archiv(daten)
        dateien = (a.lesen(n, gemein.MAX_TEXT) for n in _xmls(a))
        wurzeln = [gemein.xml(b) for b in dateien if gemein.wurzelname(b) in _WURZELN]
    else:
        wurzeln = [gemein.xml(daten)]
    loks: dict = {}                        # je id einmal; steht eine Lok zweimal da, gilt die mit mehr Funktionen
    anzahl = lambda e: len(e.findall("functionlabels/functionlabel"))
    for w in wurzeln:
        for lok in [*w.iterfind("locomotive"), *w.iterfind("roster/locomotive")]:
            schluessel = lok.get("id") or len(loks)
            if schluessel not in loks or anzahl(lok) > anzahl(loks[schluessel]):
                loks[schluessel] = lok
    if not loks:
        raise ValueError("In der Datei steht keine Lok.")
    raus = gemein.Liste()
    raus.hinweis("Symbole wurden aus den Funktionsnamen vermutet.")
    for lok in loks.values():
        raus.dazu(_lok(lok))
    return raus
