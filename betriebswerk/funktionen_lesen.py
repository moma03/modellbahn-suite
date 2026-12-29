"""Funktionen aus dem Text einer Anleitung vorschlagen. Nur Vorschläge: übernommen wird erst nach Bestätigung.

Gelesen wird die Ausgabe von `pdftotext -layout`: Spalten sind durch mindestens zwei Leerzeichen getrennt.
Lieber nichts vorschlagen als Falsches: CV-Tabellen, Function-Mapping und Bedienhinweise fallen heraus.
"""
from __future__ import annotations

import re

from gemeinsam import lokformat

_WORT = r"(?i:Funktion|Function|Fonction|Functie|Funzione)"
# „F3“, „f 12“, „Funktion 1 / f1“, „function/off“ (= f0). Vorn und hinten darf nichts ankleben („F1-Taste“, „CV#F1“).
_MARKE = re.compile(
    rf"(?<![\w#/.\-])(?:{_WORT}\s*(?:\d{{1,2}})?\s*/\s*(?:(?P<aus>(?i:off))|[Ff]\s?(?P<a>\d{{1,2}}))"
    rf"|[Ff]\s?(?P<b>\d{{1,2}}))(?![\w\-/]|[.,]\d)")
_BEREICH = re.compile(r"\b[Ff]\s?\d{1,2}\s*(?:-|–|—|\.\.\.|…|bis|to)\s*[Ff]\s?\d{1,2}\b")
_TABU = re.compile(r"\bCVs?\b|CV\s?#|#\s?\d|=|[Ff]\d{1,2}\s*\+\s*[Ff]\d")   # auch Mapping und Tastenpaare
_KEIN_NAME = re.compile(
    r"\b(wird|werden|wurde|ist|sind|kann|können|soll|sollen|muss|müssen|drück\w*|gedrückt|taste\w*|tasten|press\w*|"
    r"button|siehe|see|wenn|falls|if|when|zugeordnet|betätig\w*|auswahl\w*|shift|programmier\w*|adresse|"
    r"decoder|seite|page|kapitel|bit|wert)\b", re.IGNORECASE)
_ANFANG = re.compile(r"(der|die|das|den|dem|ein|eine|und|oder|zu|zur|zum|mit|bei|auf|an|im|in|von|für|the|to|and|or)\b",
                     re.IGNORECASE)
_UEBERSCHRIFT = re.compile(r"schaltbare funktionen|funktionsbelegung|funktionstabelle|funktionsübersicht|"
                           r"digitale? funktionen|funktionstasten\b", re.IGNORECASE)
_SONSTIGE_UEBERSCHRIFT = re.compile(r"controllable functions|digital functions|function keys", re.IGNORECASE)


def _zellen(zeile: str) -> list[str]:
    return [z for z in re.split(r"\s{2,}|\t|\s*\|\s*", zeile.strip()) if z]


def _name(roh: str) -> str | None:
    """Der bereinigte Funktionsname oder None, wenn das kein Name ist."""
    n = re.sub(r"^[\s:–—\-.,•·*)\]]+", "", roh)
    n = re.sub(r"(\s*[*¹²³]+|\s+\d\))+$", "", n)
    n = re.sub(r"[\s,;:.\-–—•·(\[]+$", "", n) if not n.endswith("-") else ""   # Trennstrich: angeschnittener Satz
    n = " ".join(n.split())
    if n.casefold() in ("funktion", "function", "fonction", "functie", "funzione", "nr", "symbol"):
        return None
    if not 2 <= len(n) <= lokformat.FUNKTIONSNAME_MAX or not re.search(r"[A-Za-zÄÖÜäöüß]{3}", n):
        return None
    if len(n.split()) > 6 or _KEIN_NAME.search(n) or _ANFANG.match(n) or _MARKE.search(n):
        return None
    if re.search(r"[„“\"»«→⇒?!;{}<>]|\.\s|\.{3}", n) or n.count("(") != n.count(")") or not n[0].isalnum() or n[0].islower():
        return None
    return n


def _nummer(m: re.Match) -> int | None:
    if m["aus"]:
        return 0
    nr = int(m["a"] or m["b"])
    return nr if nr <= 31 else None


def _stuecke(zeile: str) -> list[tuple[str, object]]:
    """Die Zeile als Folge von ("f", [nummern]) und ("t", text)."""
    folge: list[tuple[str, object]] = []
    for zelle in _zellen(zeile):
        marken = list(_MARKE.finditer(zelle))
        am_anfang = bool(marken) and marken[0].start() == 0
        am_ende = bool(marken) and marken[-1].end() == len(zelle.rstrip(" :.,"))
        if am_anfang:
            pos = None
            for i, m in enumerate(marken):
                davor = zelle[marken[i - 1].end():m.start()] if i else ""
                if i and not re.search(r"[,;+&/]\s*$|^\s*$", davor):
                    continue                        # F-Nummer mitten im Satz
                if pos is not None and davor.strip(" ,;+&/:–-"):
                    folge.append(("t", zelle[pos:m.start()]))
                _marke(folge, m)
                pos = m.end()
            if zelle[pos:].strip(" ,;+&/:–-."):
                folge.append(("t", zelle[pos:]))
        elif am_ende and len(marken) == 1 and not zelle.endswith("."):          # „Licht F0“
            folge.append(("t", zelle[:marken[0].start()]))
            _marke(folge, marken[0])
        else:
            folge.append(("t", zelle))
    # Striche, Punkte, Haken und Ziffern sind keine Namen und dürfen die Spaltenrichtung nicht verwirren
    return [x for x in folge if x[0] == "f" or re.search(r"[A-Za-zÄÖÜäöüß]{3}", x[1])]


def _marke(folge: list, m: re.Match) -> None:
    nr = _nummer(m)
    if nr is None:
        folge.append(("t", ""))
    elif folge and folge[-1][0] == "f":
        if nr not in folge[-1][1]:
            folge[-1][1].append(nr)
    else:
        folge.append(("f", [nr]))


def _paare(folge: list, rueckwaerts: bool) -> list[tuple[list[int], str]]:
    """Jeder F-Nummer (oder Gruppe) ihren Namen geben: den ersten brauchbaren Text danach bzw. davor."""
    orte = [i for i, (art, _) in enumerate(folge) if art == "f"]
    paare = []
    for k, i in enumerate(orte):
        if rueckwaerts:
            bereich = folge[(orte[k - 1] + 1 if k else 0):i]
        else:
            bereich = folge[i + 1:(orte[k + 1] if k + 1 < len(orte) else len(folge))]
        # Mehrsprachige Zeilen: die erste Spalte ist die deutsche.
        text = next((t for _, t in bereich), None)
        if text is not None:
            paare.append((folge[i][1], text))
    return paare


def vorschlaege(seiten: list[str]) -> list[dict]:
    """Aus den Seitentexten: `{nr, name, symbol, seite, zeile, sicherheit}`, je Nummer höchstens einer."""
    funde = []
    for seite, text in enumerate(seiten, 1):
        zeilen = [z for z in text.splitlines() if z.strip()]
        ueberschrift = bool(_UEBERSCHRIFT.search(text))
        fremd = not ueberschrift and bool(_SONSTIGE_UEBERSCHRIFT.search(text))
        cv_lastig = len(re.findall(r"\bCVs?\b|#\s?\d", text)) >= 4
        brauchbar = []
        for zeile in zeilen:
            if _BEREICH.search(zeile) or _TABU.search(zeile) or not _MARKE.search(zeile):
                continue
            folge = _stuecke(zeile)
            if len({art for art, _ in folge}) == 2:
                brauchbar.append((zeile, folge))
        # Steht die Nummer in dieser Tabelle vorn oder hinten? Zeilen mit eindeutigem Anfang und Ende entscheiden.
        vorn = sum(f[0][0] == "f" and f[-1][0] == "t" for _, f in brauchbar)
        hinten = sum(f[0][0] == "t" and f[-1][0] == "f" for _, f in brauchbar)
        auf_seite = []
        for zeile, folge in brauchbar:
            erst, letzt = folge[0][0], folge[-1][0]
            if erst == "f" and letzt == "t":
                rueck = False
            elif erst == "t" and letzt == "f":
                rueck = True
            else:
                rueck = hinten > vorn
            for nummern, roh in _paare(folge, rueck):
                name = _name(roh)
                if not name:
                    continue
                symbol = lokformat.symbol_raten(name)
                for nr in nummern[:4]:
                    auf_seite.append({
                        "nr": nr, "name": name, "symbol": symbol, "seite": seite,
                        "zeile": " ".join(zeile.split())[:200], "_gruppe": len(nummern) > 1, "_fremd": fremd,
                        "_kopf": ueberschrift, "_cv": cv_lastig,
                        "_prosa": rueck and len(_zellen(zeile)) < 2})
        tabelle = len({f["nr"] for f in auf_seite}) >= 3
        for f in auf_seite:
            f["_tabelle"] = tabelle
        funde += auf_seite

    for f in funde:
        erkannt = f["symbol"] != "funktion"
        sicher = (not (f["_cv"] or f["_gruppe"] or f["_prosa"] or f["_fremd"])
                  and len(f["name"].split()) <= 4
                  and (f["_kopf"] and (erkannt or f["_tabelle"]) or f["_tabelle"] and erkannt))
        f["sicherheit"] = "sicher" if sicher else "unsicher"

    # je Nummer: sicher vor unsicher, Funktionstabelle vor Fließtext, sonst der erste (deutsche) Fund
    beste: dict[int, dict] = {}
    for f in sorted(funde, key=lambda f: (f["sicherheit"] != "sicher", f["_fremd"], not f["_kopf"],
                                          not f["_tabelle"], f["_cv"], f["seite"])):
        beste.setdefault(f["nr"], f)
    return [{k: w for k, w in beste[nr].items() if not k.startswith("_")} for nr in sorted(beste)]
