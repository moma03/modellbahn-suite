"""Z21 App von Roco/Fleischmann: `.z21`, ein ZIP mit Loco.sqlite und Bildern.

Die Datenbank ist fremd: gelesen wird aus einer Kopie, schreibgeschützt, mit Zeit- und Größengrenzen, und nur
aus echten Tabellen. Werte nach öffentlich nachlesbaren Fakten, an keinem eigenen Export geprüft:
`button_type` 0 Schalter, 1 Taster, 2 Zeit; `type` 0 Lok, 1 Steuerwagen, 2 Wagen.
"""
from __future__ import annotations

import sqlite3
import tempfile
import time
from pathlib import Path

from .. import lokformat
from . import gemein

TITEL = "Z21 App (.z21)"
MAX_DB = 32 << 20
MAX_BILD = 3 << 20
MAX_BILDER = 48 << 20
ZEIT = 3.0                      # Sekunden für die ganze Datenbank
_ERLAUBT = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ}


def _datenbanken(a: gemein.Archiv) -> list[str]:
    namen = [n for n in a.namen if n.lower().endswith(".sqlite")]
    return sorted(namen, key=lambda n: (n.rsplit("/", 1)[-1].lower() != "loco.sqlite", len(n)))


def erkennt(name: str, daten: bytes) -> bool:
    return gemein.ist_zip(daten) and bool(_datenbanken(gemein.Archiv(daten)))


def _tabellen(roh: bytes) -> tuple[list[dict], list[dict]]:
    if not roh.startswith(b"SQLite format 3\0"):
        raise ValueError("Die Datenbank in der Datei ist beschädigt.")
    with tempfile.TemporaryDirectory() as ordner:
        pfad = Path(ordner) / "kopie.sqlite"
        pfad.write_bytes(roh)
        v = sqlite3.connect(f"{pfad.as_uri()}?mode=ro&immutable=1", uri=True)
        try:
            ende = time.monotonic() + ZEIT
            v.set_progress_handler(lambda: time.monotonic() > ende, 1000)
            v.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 1 << 20)
            v.execute("PRAGMA trusted_schema=OFF")
            v.execute("PRAGMA cell_size_check=ON")
            v.text_factory = lambda b: b.decode("utf-8", "replace")
            schema = {str(n).lower(): (t, str(s or "")) for t, n, s in
                      v.execute("SELECT type, name, sql FROM sqlite_master LIMIT 500")}
            for tabelle in ("vehicles", "functions"):
                art, sql = schema.get(tabelle, ("", ""))
                if art != "table" or sql.lstrip().upper().startswith("CREATE VIRTUAL"):
                    raise ValueError(f"Die Datenbank hat keine Tabelle „{tabelle}“; so kenne ich den Z21-Export nicht.")
            v.set_authorizer(lambda aktion, *_: sqlite3.SQLITE_OK if aktion in _ERLAUBT else sqlite3.SQLITE_DENY)

            def alle(tabelle: str, hoechstens: int) -> list[dict]:
                c = v.execute(f"SELECT * FROM {tabelle} LIMIT {hoechstens + 1}")
                spalten = [s[0].lower() for s in c.description]
                zeilen = c.fetchmany(hoechstens + 1)
                if len(zeilen) > hoechstens:
                    raise ValueError("Die Datenbank enthält zu viele Einträge.")
                return [dict(zip(spalten, z)) for z in zeilen]
            return alle("vehicles", gemein.MAX_LOKS), alle("functions", gemein.MAX_LOKS * 40)
        except sqlite3.Error:
            raise ValueError("Die Datenbank in der Datei ist beschädigt oder zu aufwendig.") from None
        finally:
            v.close()


def _text(wert) -> str:
    return wert.strip() if isinstance(wert, str) else ""


def _funktion(f: dict, hinweise: list) -> dict:
    nr, knopf, dauer = gemein.zahl(f.get("function")), gemein.zahl(f.get("button_type")) or 0, f.get("time")
    try:
        dauer = float(dauer or 0)
    except (TypeError, ValueError):
        dauer = 0
    kurztext, bild = _text(f.get("shortcut")), _text(f.get("image_name"))
    symbol = lokformat.symbol_raten(f"{kurztext} {bild.replace('_', ' ')}")
    art = "dauer"
    if knopf == 1:
        art = "moment"
    elif knopf == 2 and dauer > 0:
        art = "zeit"
    elif knopf == 2:
        art = "moment"
        hinweise.append(f"F{nr} ist eine Zeitfunktion ohne Dauer; übernommen als Taste (an, solange gedrückt).")
    elif knopf:
        hinweise.append(f"Die Tastenart von F{nr} ist unbekannt; übernommen als an/aus.")
    name = kurztext or (lokformat.SYMBOLE[symbol] if symbol != "funktion" else f"F{nr}")
    return {"nr": f.get("function"), "name": name, "symbol": symbol, "art": art, "dauer_s": dauer}


def lesen(name: str, daten: bytes) -> list[dict]:
    a = gemein.Archiv(daten)
    datenbanken = _datenbanken(a)
    if not datenbanken:
        raise ValueError("In der Datei fehlt die Datenbank (Loco.sqlite).")
    fahrzeuge, funktionen = _tabellen(a.lesen(datenbanken[0], MAX_DB))
    je_fahrzeug: dict = {}
    for f in sorted(funktionen, key=lambda f: gemein.zahl(f.get("position")) or 0):
        je_fahrzeug.setdefault(f.get("vehicle_id"), []).append(f)
    bilder = {n.rsplit("/", 1)[-1]: n for n in a.namen}
    bildbytes = 0
    raus = gemein.Liste()
    raus.hinweis("Symbole und fehlende Funktionsnamen wurden aus den Bildnamen der Z21 vermutet.")
    for z in sorted(fahrzeuge, key=lambda z: gemein.zahl(z.get("position")) or 0):
        hinweise: list[str] = []
        liste = [_funktion(f, hinweise) for f in je_fahrzeug.get(z.get("id"), [])]
        art = gemein.zahl(z.get("type"))
        adresse = gemein.zahl(z.get("address"))
        protokoll = _text(z.get("protocol")).lower() or "dcc"
        if art == 2 and not liste:
            hinweise.append("Laut Datei ein Wagen ohne Funktionen; ohne Protokoll und Adresse übernommen.")
            protokoll, adresse = "", None
        elif art not in (None, 0, 1, 2):
            hinweise.append(f"Unbekannte Fahrzeugart {art} (vielleicht Zubehör).")
        eintrag = gemein.baue(_text(z.get("name")) or _text(z.get("full_name")), protokoll, adresse,
                              vmax=z.get("max_speed"), funktionen=liste, hinweise=hinweise)
        eintrag["auswaehlen"] = art in (None, 0, 1, 2)
        bild = _text(z.get("image_name"))
        if bild:
            pfad = bilder.get(bild.rsplit("/", 1)[-1])
            inhalt = None
            if pfad:
                try:
                    inhalt = a.lesen(pfad, MAX_BILD) if a.zip.getinfo(pfad).file_size <= MAX_BILD else None
                except ValueError:
                    inhalt = None
            if inhalt and inhalt.startswith((b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")) \
                    and bildbytes + len(inhalt) <= MAX_BILDER:
                bildbytes += len(inhalt)
                eintrag["bild"] = inhalt
            else:
                eintrag["hinweise"].append("Das Bild fehlt, ist zu groß oder kein JPEG/PNG.")
        raus.dazu(eintrag)
    if not raus:
        raise ValueError("In der Datei steht kein Fahrzeug.")
    raus.hinweis("Als Protokoll ist DCC angenommen, wenn die Datei nichts anderes nennt.")
    return raus
