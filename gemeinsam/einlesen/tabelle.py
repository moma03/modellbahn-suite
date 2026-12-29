"""CSV: eine Zeile je Fahrzeug; Spalten name, protokoll, adresse, vmax, mfx_uid, id, F0 … F31.

In einer F-Spalte steht der Name der Funktion. Was der Name nicht sagt, folgt in geschweiften Klammern:
`Pfiff {pfeife,zeit 3,versteckt}` (Symbol, dauer|moment|zeit Sekunden, versteckt). So geht beim Ausgeben und
Wiedereinlesen nichts verloren, und eine von Hand geschriebene Tabelle braucht nur die Namen.
"""
from __future__ import annotations

import csv
import io
import re

from .. import lokformat
from . import gemein

TITEL = "Tabelle (CSV)"
SPALTEN = ("name", "protokoll", "adresse", "vmax", "mfx_uid", "id")
_ZUSATZ = re.compile(r"^(.*?)\s*\{([^{}]*)\}$", re.S)
_FORMEL = ("=", "+", "-", "@", "\t", "'")        # am Zellenanfang: kein Rechnen in der Tabellenkalkulation


def _kopf(daten: bytes) -> tuple[list[str], str, str]:
    """(Spaltennamen klein, Trennzeichen, ganzer Text)"""
    text = gemein.als_text(daten)
    erste = next((z for z in text.splitlines() if z.strip()), "")
    trenner = max(";,\t", key=erste.count)
    try:
        kopf = next(csv.reader([erste], delimiter=trenner), [])
    except csv.Error:
        kopf = []
    return [s.strip().lower() for s in kopf], trenner, text


def erkennt(name: str, daten: bytes) -> bool:
    if b"\0" in daten[:4096] and not daten.startswith((b"\xff\xfe", b"\xfe\xff")):
        return False
    erste = next((z for z in gemein.anfang(daten).splitlines() if z.strip()), "")
    return "name" in [s.strip(' "').lower() for s in re.split(r"[;,\t]", erste)]


def _funktion(nr: int, zelle: str, hinweise: list) -> dict:
    name, art, dauer, symbol, sichtbar = zelle, "dauer", None, None, True
    m = _ZUSATZ.match(zelle)
    if m:
        werte, gut = [t.strip().lower() for t in m[2].split(",") if t.strip()], True
        a, d, s, v = art, dauer, symbol, sichtbar
        for t in werte:
            zeit = re.fullmatch(r"zeit (\d+(?:[.,]\d+)?)", t)
            if t in lokformat.SYMBOLE:
                s = t
            elif t in ("dauer", "moment"):
                a = t
            elif zeit:
                a, d = "zeit", float(zeit[1].replace(",", "."))
            elif t == "versteckt":
                v = False
            else:
                gut = False
        if gut:
            name, art, dauer, symbol, sichtbar = m[1], a, d, s, v
        else:
            hinweise.append(f"Die Angabe in Klammern bei F{nr} ist unbekannt; sie bleibt Teil des Namens.")
    return {"nr": nr, "name": name, "symbol": symbol or lokformat.symbol_raten(name), "art": art,
            "dauer_s": dauer, "sichtbar": sichtbar}


def lesen(name: str, daten: bytes) -> list[dict]:
    kopf, trenner, text = _kopf(daten)
    if "name" not in kopf:
        raise ValueError("In der ersten Zeile fehlt die Spalte „name“.")
    raus = gemein.Liste()
    funktionsspalten = {i: int(s[1:]) for i, s in enumerate(kopf) if re.fullmatch(r"f([12]?\d|3[01])", s)}
    fremd = [s for i, s in enumerate(kopf) if s and s not in SPALTEN and i not in funktionsspalten]
    if fremd:
        raus.hinweis("Diese Spalten werden nicht gelesen: " + ", ".join(gemein.kurz(s) for s in fremd[:8]) + ".")
    if funktionsspalten:
        raus.hinweis("Fehlende Symbole wurden aus den Funktionsnamen vermutet.")

    def zelle(z: str) -> str:
        z = z.strip()
        return z[1:] if len(z) > 1 and z[0] == "'" and z[1] in _FORMEL else z

    try:
        zeilen = csv.reader(io.StringIO(text, newline=""), delimiter=trenner)
        next(z for z in zeilen if any(x.strip() for x in z))
        for z in zeilen:
            if not any(x.strip() for x in z):
                continue
            werte = {s: zelle(z[i]) for i, s in enumerate(kopf) if i < len(z) and s in SPALTEN}
            hinweise: list[str] = []
            funktionen = [_funktion(nr, zelle(z[i]), hinweise) for i, nr in funktionsspalten.items()
                          if i < len(z) and z[i].strip()]
            raus.dazu(gemein.baue(werte.get("name"), werte.get("protokoll"), werte.get("adresse"),
                                  vmax=werte.get("vmax"), mfx_uid=werte.get("mfx_uid"), funktionen=funktionen,
                                  kennung=werte.get("id"), hinweise=hinweise))
    except csv.Error:
        raise ValueError("Die CSV-Datei ist beschädigt.") from None
    return raus


# ---------------------------------------------------------------- Ausgeben

def _zelle_funktion(f: dict) -> str:
    name, zusatz = f["name"], []
    if f["symbol"] != lokformat.symbol_raten(name) or not name or name.endswith("}"):
        zusatz.append(f["symbol"])
    if f["art"] == "moment":
        zusatz.append("moment")
    elif f["art"] == "zeit":
        zusatz.append(f"zeit {f['dauer_s']}")
    if not f["sichtbar"]:
        zusatz.append("versteckt")
    return " ".join(x for x in (name, "{" + ",".join(zusatz) + "}" if zusatz else "") if x)


def schreiben(konfigs: list[dict]) -> bytes:
    """Semikolon, UTF-8 mit BOM: so öffnet es auch ein deutsches Excel."""
    hoechste = max((f["nr"] for k in konfigs for f in k["funktionen"]), default=3)
    aus = io.StringIO()
    s = csv.writer(aus, delimiter=";", lineterminator="\r\n")
    s.writerow([*SPALTEN, *(f"F{n}" for n in range(hoechste + 1))])
    for k in konfigs:
        funktionen = {f["nr"]: _zelle_funktion(f) for f in k["funktionen"]}
        zeile = ["" if k[x] is None else str(k[x]) for x in SPALTEN]
        zeile += [funktionen.get(n, "") for n in range(hoechste + 1)]
        s.writerow(["'" + w if w.startswith(_FORMEL) else w for w in zeile])
    return ("\ufeff" + aus.getvalue()).encode()


def vorlage() -> bytes:
    zeilen = ["name;protokoll;adresse;vmax;F0;F1;F2;F3",
              "Beispiel BR 218;dcc;3;140;Licht;Horn {moment};Rangiergang;",
              "Beispiel Köf;mm;24;45;Licht;;;Pfeife {zeit 3}"]
    return ("\ufeff" + "\r\n".join(zeilen) + "\r\n").encode()
