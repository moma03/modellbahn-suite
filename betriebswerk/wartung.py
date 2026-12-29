"""Fälligkeit von Wartungsaufgaben nach Tagen und Betriebsstunden. Unbekanntes bleibt unbekannt."""
from __future__ import annotations

import datetime as dt

RANG = {"faellig": 3, "bald": 2, "unbekannt": 1, "ok": 0}


def bewerten(aufgabe: dict, stunden: float | None, heute: dt.date | None = None) -> dict:
    """`status` (faellig, bald, unbekannt, ok), `rest_tage`, `rest_stunden`, `faellig_am` und ein Satz dazu."""
    heute = heute or dt.date.today()
    tage, std = aufgabe.get("intervall_tage"), aufgabe.get("intervall_stunden")
    rest_tage = rest_stunden = faellig_am = None
    zustaende, saetze = [], []
    if tage:
        zuletzt = aufgabe.get("zuletzt_datum")
        if not zuletzt:
            zustaende.append("unbekannt")
            saetze.append("noch nie erledigt")
        else:
            am = dt.date.fromisoformat(zuletzt) + dt.timedelta(days=tage)
            faellig_am, rest_tage = am.isoformat(), (am - heute).days
            vorlauf = min(30, max(7, round(tage * 0.1)))
            zustaende.append("faellig" if rest_tage <= 0 else "bald" if rest_tage <= vorlauf else "ok")
            saetze.append("heute fällig" if rest_tage == 0 else
                          f"seit {_menge(-rest_tage, 'Tag', 'Tagen')} fällig" if rest_tage < 0 else
                          f"in {_menge(rest_tage, 'Tag', 'Tagen')}")
    if std:
        zuletzt = aufgabe.get("zuletzt_stunden")
        if stunden is None:
            zustaende.append("unbekannt")
            saetze.append("Betriebsstunden unbekannt")
        elif zuletzt is None:
            zustaende.append("unbekannt")
            saetze.append("Stand bei der letzten Wartung unbekannt")
        else:
            rest_stunden = round(zuletzt + std - stunden, 1)
            zustaende.append("faellig" if rest_stunden <= 0 else "bald" if rest_stunden <= std * 0.1 else "ok")
            saetze.append(f"{_zahl(-rest_stunden)} h überfällig" if rest_stunden < 0 else
                          "Stunden erreicht" if rest_stunden == 0 else f"in {_zahl(rest_stunden)} h")
    if not zustaende:
        status = "ok"
        saetze.append("ohne festes Intervall")
    else:
        status = max(zustaende, key=RANG.get)
        # Eine bekannte, unkritische Größe wiegt mehr als eine unbekannte zweite
        if status == "unbekannt" and "ok" in zustaende:
            status = "ok"
    return {"status": status, "rest_tage": rest_tage, "rest_stunden": rest_stunden, "faellig_am": faellig_am,
            "satz": ", ".join(saetze)}


def _menge(n: int, eins: str, viele: str) -> str:
    return f"{n} {eins if n == 1 else viele}"


def _zahl(x: float) -> str:
    return f"{x:.1f}".rstrip("0").rstrip(".").replace(".", ",")
