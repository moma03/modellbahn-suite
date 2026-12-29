"""Die Routen des Hubs zum Ein- und Ausgeben der Lokliste. `gemeinsam/web/einlesen.js` ist der Dialog dazu.

Die Vorschau bleibt hier (auch die Bilder); eingelesen wird nur, was der Mensch aus ihr gewählt hat.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import tempfile
import threading
import uuid
from collections import OrderedDict
from pathlib import Path

from .. import lokformat, web
from . import FORMATE, eigen, gemein, lesen, tabelle

log = logging.getLogger("suite.einlesen")
VORSCHAUEN = 3                  # so viele bleiben liegen


def _treffer(konfig: dict, vorhanden: list[dict]) -> tuple[str | None, list[dict]]:
    """Welche vorhandenen Loks dieselbe sein könnten, und woran das zuerst auffällt."""
    nummer, name = lokformat.can_id(konfig), konfig["name"].casefold()
    proben = (("id", lambda k: k["id"] == konfig["id"]),
              ("adresse", lambda k: nummer is not None and lokformat.can_id(k) == nummer),
              ("name", lambda k: konfig["name"] != gemein.OHNE_NAMEN and k["name"].casefold() == name))
    grund, raus = None, {}
    for art, passt in proben:
        for e in vorhanden:
            if passt(e["konfig"]):
                grund = grund or art
                raus[e["konfig"]["id"]] = {"id": e["konfig"]["id"], "name": e["konfig"]["name"], "stand": e["stand"],
                                          "funktionen": len(e["konfig"]["funktionen"])}
    return grund, list(raus.values())[:10]


def uebernehmen(alt: dict, neu: dict) -> dict:
    """„Funktionen und Namen übernehmen“: Adresse, Protokoll und Höchstgeschwindigkeit bleiben, wie sie sind.

    Ein bloßes „F3“ ohne Symbol ist kein Name: dort bleibt, was schon eingetragen ist.
    """
    bisher = {f["nr"]: f for f in alt["funktionen"]}
    funktionen = []
    for f in neu["funktionen"]:
        b = bisher.get(f["nr"])
        if b and f["symbol"] == "funktion" and f["name"] in ("", f"F{f['nr']}"):
            f = {**f, "name": b["name"], "symbol": b["symbol"]}
        funktionen.append(f)
    return {**alt, "name": alt["name"] if neu["name"] == gemein.OHNE_NAMEN else neu["name"],
            "funktionen": funktionen or alt["funktionen"]}


def routen(app: web.App, loks) -> None:
    """`loks`: die gemeinsame Lokliste (`hub.loks.Loks`) oder None."""
    vorschauen: OrderedDict = OrderedDict()
    sperre = threading.Lock()

    def liste():
        if loks is None:
            raise web.Fehler(503, "Die Lokliste ist nicht verfügbar.")
        return loks

    @app.route("POST", "/api/einlesen/vorschau")
    def vorschau(a):
        vorhanden = liste().alle()
        with tempfile.TemporaryDirectory() as ordner:
            ziel = Path(ordner) / "datei"
            a.speichern(ziel, gemein.MAX_DATEI)
            try:
                format_, eintraege = lesen(a.query.get("name", ""), ziel.read_bytes())
            except ValueError as f:
                raise web.Fehler(400, str(f)) from None
        kennung = uuid.uuid4().hex
        with sperre:
            vorschauen[kennung] = eintraege
            while len(vorschauen) > VORSCHAUEN:
                vorschauen.popitem(last=False)
        raus = []
        for e in eintraege:
            grund, treffer = _treffer(e["konfig"], vorhanden)
            raus.append({"konfig": e["konfig"], "hinweise": list(dict.fromkeys(e["hinweise"])), "bild": "bild" in e,
                         "dublette": grund, "treffer": treffer,
                         "auswaehlen": grund is None and e.get("auswaehlen", True)})
        return {"kennung": kennung, "format": format_, "titel": FORMATE[format_].TITEL,
                "hinweise": eintraege.hinweise, "eintraege": raus}

    def anlegen(e: dict) -> None:
        konfig = e["konfig"]
        if liste().lies(konfig["id"]):
            konfig = {**konfig, "id": uuid.uuid4().hex}
        liste().schreibe(konfig, None)
        if "bild" in e:
            try:
                with tempfile.TemporaryDirectory() as ordner:
                    (Path(ordner) / "bild").write_bytes(e["bild"])
                    liste().bild_setzen(konfig["id"], Path(ordner) / "bild")
            except (ValueError, OSError):
                log.warning("Das Bild zu %s wurde nicht übernommen", konfig["id"])

    @app.route("POST", "/api/einlesen")
    def einlesen(a):
        d = a.json()
        auswahl = d.get("auswahl") if isinstance(d, dict) else None
        if not isinstance(auswahl, list) or not 1 <= len(auswahl) <= gemein.MAX_LOKS:
            raise web.Fehler(400, "Keine Loks ausgewählt.")
        with sperre:
            eintraege = vorschauen.get(str(d.get("kennung")))
        if eintraege is None:
            raise web.Fehler(409, "Die Vorschau ist abgelaufen. Bitte die Datei noch einmal wählen.")
        for w in auswahl:                                        # erst alles prüfen, dann schreiben
            if not (isinstance(w, dict) and type(w.get("nr")) is int and 0 <= w["nr"] < len(eintraege)
                    and isinstance(w.get("ziel"), (str, type(None))) and isinstance(w.get("stand"), (str, type(None)))):
                raise web.Fehler(400, "Die Auswahl ist ungültig.")
        angelegt, geaendert, fehler = 0, 0, []
        for w in auswahl:
            e = eintraege[w["nr"]]
            try:
                if w.get("ziel") is None:
                    anlegen(e)
                    angelegt += 1
                    continue
                alt = liste().lies(w["ziel"])
                if not alt or alt["geloescht"] or alt["stand"] != w.get("stand"):
                    raise ValueError("Die Lok wurde inzwischen geändert oder gelöscht; nichts überschrieben.")
                liste().schreibe(uebernehmen(alt["konfig"], e["konfig"]), w["stand"])
                geaendert += 1
            except ValueError as f:
                fehler.append({"name": e["konfig"]["name"], "fehler": str(f)})
            except Exception as f:                               # noqa: BLE001
                if not hasattr(f, "eintrag"):                    # hub.loks.Veraltet
                    raise
                fehler.append({"name": e["konfig"]["name"], "fehler": str(f)})
        return {"angelegt": angelegt, "geaendert": geaendert, "fehler": fehler}

    def herunterladen(inhalt: bytes, typ: str, name: str) -> web.Antwort:
        return web.Antwort(200, inhalt, {"Content-Type": typ + "; charset=utf-8",
                                        "Content-Disposition": f'attachment; filename="{name}"'})

    @app.route("GET", "/api/loks/export")
    def export(a):
        konfigs = [e["konfig"] for e in liste().alle()]
        if "ids" in a.query:
            gewaehlt = set(a.query["ids"].split(","))
            konfigs = [k for k in konfigs if k["id"] in gewaehlt]
        format_ = a.query.get("format", "json")
        name = f"loks-{dt.date.today():%Y-%m-%d}"
        if format_ == "csv":
            return herunterladen(tabelle.schreiben(konfigs), "text/csv", name + ".csv")
        if format_ != "json":
            raise web.Fehler(400, "Ausgegeben wird als json oder csv.")
        inhalt = json.dumps({"format": eigen.FORMAT, "loks": konfigs}, ensure_ascii=False, indent=1)
        return herunterladen(inhalt.encode(), "application/json", name + ".json")

    app.route("GET", "/api/einlesen/vorlage.csv")(
        lambda a: herunterladen(tabelle.vorlage(), "text/csv", "loks-vorlage.csv"))
