"""Was alle Formate brauchen: Grenzen, Text, ZIP und XML mit Vorsicht, und der Bau einer Konfiguration.

Fremde Dateien sind misstrauisch zu behandeln (VERTRAG.md). Was nicht übernommen werden kann, wird zum Hinweis.
"""
from __future__ import annotations

import io
import json
import re
import uuid
import zipfile
import zlib
from xml.etree import ElementTree
from xml.parsers import expat

from .. import lokformat

MAX_DATEI = 64 << 20            # hochgeladen
MAX_TEXT = 16 << 20             # Text, XML, JSON
MAX_GESAMT = 64 << 20           # aus einem Archiv ausgepackt zusammen
MAX_EINTRAEGE = 4000            # Dateien im Archiv
MAX_LOKS = 2000
MAX_TIEFE = 40                  # XML
MAX_ELEMENTE = 300_000
OHNE_NAMEN = "Lok ohne Namen"
_ANDERE = {"motorola": "mm", "mm2": "mm", "m4": "mfx", "dcc_short": "dcc", "dcc_long": "dcc"}


class Liste(list):
    """Die Einträge einer Datei; `.hinweise` gilt für die ganze Datei."""

    def __init__(self, eintraege=()):
        super().__init__(eintraege)
        self.hinweise: list[str] = []

    def hinweis(self, satz: str) -> None:
        if satz not in self.hinweise:
            self.hinweise.append(satz)

    def dazu(self, eintrag: dict) -> None:
        if len(self) >= MAX_LOKS:
            raise ValueError(f"Die Datei enthält mehr als {MAX_LOKS} Fahrzeuge.")
        self.append(eintrag)


# ---------------------------------------------------------------- Werte

def kurz(wert) -> str:
    return " ".join(str(wert).split())[:30]


def zahl(wert) -> int | None:
    """„24“, „0x18“, 24.0 → Zahl; alles andere → None."""
    if type(wert) is int:
        return wert
    if type(wert) is float:
        return int(wert) if wert.is_integer() else None
    if not isinstance(wert, str) or len(wert) > 20:
        return None
    t = wert.strip().lower()
    try:
        return int(t, 16 if t.startswith("0x") else 10)
    except ValueError:
        return None


def _name(wert, grenze: int, was: str, hinweise: list) -> str:
    name = re.sub(r"[\x00-\x1f\x7f\ud800-\udfff]+", " ", wert if isinstance(wert, str) else "").strip()
    if len(name) > grenze:
        hinweise.append(f"{was} wurde gekürzt.")
        name = name[:grenze].strip()
    return name


def _funktionen(liste, hinweise: list) -> list[dict]:
    belegt: dict[int, dict] = {}
    for f in liste if isinstance(liste, list) else []:
        if not isinstance(f, dict):
            continue
        nr = zahl(f.get("nr"))
        if nr is None or not 0 <= nr <= 31:
            hinweise.append(f"Funktion „{kurz(f.get('nr'))}“ wurde ausgelassen (nur F0 bis F31).")
            continue
        if nr in belegt:
            hinweise.append(f"F{nr} kommt doppelt vor; es gilt der erste Eintrag.")
            continue
        symbol = f.get("symbol") or "funktion"
        if not isinstance(symbol, str) or symbol not in lokformat.SYMBOLE:
            hinweise.append(f"Das Symbol von F{nr} ist unbekannt.")
            symbol = "funktion"
        art, dauer = f.get("art") or "dauer", f.get("dauer_s")
        if art not in lokformat.ARTEN:
            hinweise.append(f"Die Art von F{nr} ist unbekannt; übernommen als an/aus.")
            art = "dauer"
        if art != "zeit":
            dauer = None
        elif type(dauer) not in (int, float) or not dauer >= 0.1:
            hinweise.append(f"Die Dauer von F{nr} fehlt; übernommen als an/aus.")
            art, dauer = "dauer", None
        elif dauer > 3600:
            hinweise.append(f"Die Dauer von F{nr} wurde auf eine Stunde begrenzt.")
            dauer = 3600
        belegt[nr] = {"nr": nr, "name": _name(f.get("name"), lokformat.FUNKTIONSNAME_MAX, f"Der Name von F{nr}", hinweise),
                      "symbol": symbol, "art": art, "dauer_s": dauer, "sichtbar": f.get("sichtbar") is not False}
    return list(belegt.values())


def baue(name, protokoll, adresse, *, vmax=None, mfx_uid=None, funktionen=(), kennung=None, hinweise=()) -> dict:
    """`{"konfig", "hinweise"}` aus rohen Werten; None und "" heißen „nicht angegeben“."""
    hinweise = list(hinweise)
    name = _name(name, lokformat.NAME_MAX, "Der Name", hinweise)
    if not name:
        name = OHNE_NAMEN
        hinweise.append("Die Lok hat keinen Namen.")

    roh = str(protokoll or "").strip().lower()
    protokoll = _ANDERE.get(roh, roh)
    nummer = None if adresse in (None, "") else zahl(adresse)
    if protokoll not in lokformat.PROTOKOLLE:
        if roh:
            hinweise.append(f"Unbekanntes Protokoll „{kurz(roh)}“; ohne Protokoll und Adresse übernommen.")
        elif adresse not in (None, ""):
            hinweise.append("Das Protokoll fehlt; die Adresse wurde nicht übernommen.")
        protokoll = nummer = None
    elif nummer is None or not 1 <= nummer <= lokformat.ADRESSEN[protokoll]:
        if protokoll == "mfx":
            hinweise.append("Die mfx-SID ist nicht bekannt; so ist die Lok nicht fahrbar.")
            nummer = None
        else:
            hinweise.append("Die Adresse fehlt oder ist ungültig; das Protokoll wurde nicht übernommen.")
            protokoll = nummer = None

    if vmax in (None, ""):
        vmax = None
    else:
        zahlwert = zahl(vmax)
        if zahlwert is None or not 1 <= zahlwert <= 999:
            if zahlwert != 0:
                hinweise.append(f"Die Höchstgeschwindigkeit „{kurz(vmax)}“ wurde nicht übernommen.")
            zahlwert = None
        vmax = zahlwert
    if mfx_uid in (None, ""):
        mfx_uid = None
    elif not (isinstance(mfx_uid, str) and re.fullmatch(r"[0-9a-fA-F]{8}", mfx_uid)):
        hinweise.append("Die mfx-UID ist ungültig und wurde nicht übernommen.")
        mfx_uid = None
    if not (isinstance(kennung, str) and re.fullmatch(r"[0-9a-f]{32}", kennung)):
        kennung = uuid.uuid4().hex
    konfig = lokformat.pruefen({"id": kennung, "name": name, "protokoll": protokoll, "adresse": nummer,
                                "mfx_uid": mfx_uid, "vmax": vmax, "funktionen": _funktionen(funktionen, hinweise)})
    return {"konfig": konfig, "hinweise": hinweise}


# ---------------------------------------------------------------- Text und JSON

def als_text(daten: bytes) -> str:
    if len(daten) > MAX_TEXT:
        raise ValueError("Die Datei ist zu groß.")
    if daten.startswith((b"\xff\xfe", b"\xfe\xff")):
        return daten.decode("utf-16", "replace")
    for kodierung in ("utf-8-sig", "cp1252"):
        try:
            return daten.decode(kodierung)
        except UnicodeDecodeError:
            pass
    return daten.decode("latin-1")


def anfang(daten: bytes) -> str:
    """Die ersten Zeichen zum Erkennen, ohne BOM und Leerraum davor."""
    kopf = daten[:4096]
    if kopf.startswith((b"\xff\xfe", b"\xfe\xff")):
        return kopf.decode("utf-16", "replace").lstrip()
    return kopf.decode("utf-8-sig", "replace").lstrip()


def als_json(daten: bytes):
    try:
        return json.loads(als_text(daten))
    except (json.JSONDecodeError, RecursionError):
        raise ValueError("Das ist kein gültiges JSON (Datei beschädigt?).") from None


# ---------------------------------------------------------------- ZIP

def ist_zip(daten: bytes) -> bool:
    return daten.startswith(b"PK\x03\x04")


class Archiv:
    """Ein ZIP im Speicher. Nichts wird nach außen entpackt; der Größenangabe im Verzeichnis wird nicht geglaubt."""

    def __init__(self, daten: bytes):
        try:
            self.zip = zipfile.ZipFile(io.BytesIO(daten))
            eintraege = self.zip.infolist()
        except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError):
            raise ValueError("Das Archiv ist beschädigt oder kein lesbares ZIP.") from None
        if len(eintraege) > MAX_EINTRAEGE:
            raise ValueError("Das Archiv enthält zu viele Dateien.")
        for e in eintraege:
            if e.filename.startswith("/") or "\\" in e.filename or ".." in e.filename.split("/"):
                raise ValueError("Das Archiv enthält unerlaubte Pfade.")
        self.namen = [e.filename for e in eintraege if not e.is_dir()]
        self.gelesen = 0

    def lesen(self, name: str, grenze: int) -> bytes:
        try:
            with self.zip.open(name) as f:
                b = f.read(grenze + 1)
        except (zipfile.BadZipFile, zlib.error, NotImplementedError, RuntimeError, EOFError, OSError, KeyError):
            raise ValueError("Das Archiv ist beschädigt oder verschlüsselt.") from None
        self.gelesen += len(b)
        if len(b) > grenze or self.gelesen > MAX_GESAMT:
            raise ValueError("Eine Datei im Archiv ist zu groß.")
        return b


# ---------------------------------------------------------------- XML

def wurzelname(daten: bytes) -> str:
    """Der Name des ersten Elements, ohne die Datei zu parsen; "" wenn es kein XML ist."""
    t = anfang(daten)
    if not t.startswith("<"):
        return ""
    t = re.sub(r"<!--.*?-->|<\?.*?\?>|<!DOCTYPE[^\[>]*(\[.*?\])?\s*>", "", t, flags=re.S)
    m = re.search(r"<([A-Za-z_][\w.:-]*)", t)
    return m[1] if m else ""


def xml(daten: bytes) -> ElementTree.Element:
    """Der Baum. Eine DTD (und damit jede Entität) wird abgelehnt, bevor sie gelesen ist."""
    if len(daten) > MAX_TEXT:
        raise ValueError("Die Datei ist zu groß.")
    bau, stand = ElementTree.TreeBuilder(), {"tiefe": 0, "anzahl": 0}

    def dtd(*_):
        raise ValueError("Die XML-Datei enthält eine DTD (DOCTYPE/Entitäten); solche Dateien werden nicht gelesen.")

    def auf(name, attribute):
        stand["tiefe"] += 1
        stand["anzahl"] += 1
        if stand["tiefe"] > MAX_TIEFE or stand["anzahl"] > MAX_ELEMENTE:
            raise ValueError("Die XML-Datei ist zu groß oder zu tief verschachtelt.")
        bau.start(name, attribute)

    def zu(name):
        stand["tiefe"] -= 1
        bau.end(name)

    parser = expat.ParserCreate()
    parser.StartDoctypeDeclHandler = parser.EntityDeclHandler = dtd
    parser.StartElementHandler, parser.EndElementHandler, parser.CharacterDataHandler = auf, zu, bau.data
    try:
        parser.Parse(daten, True)
        return bau.close()
    except (expat.ExpatError, LookupError):
        raise ValueError("Die XML-Datei ist beschädigt.") from None
