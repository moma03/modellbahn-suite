"""Loks aus einer Sicherung der MS2 Helper Suite lesen (ZIP oder JSON von `GET /api/sicherungen/<k>`).

Nur lesen, nie auf die Platte entpacken. Der Textaufbau der MS2 ist aus ms2suite/lokdaten.py übernommen.
Echte Daten hat noch niemand gesehen: was fehlt oder unklar ist, bleibt leer und steht in den Hinweisen.
Die Bedeutung der Funktionstypen ist außer 1 (Licht) nicht belegt und wird nicht geraten.
"""
from __future__ import annotations

import io
import json
import os
import zipfile
import zlib

from . import lokformat

MAX_ARCHIV = 32 << 20           # gepackt
MAX_EINTRAG = 1 << 20           # ausgepackt je Datei
MAX_GESAMT = 32 << 20           # ausgepackt zusammen
MAX_EINTRAEGE = 2000


def _felder(text: str) -> dict[str, str]:
    """Alle Werte flach: `adresse`, `fkt[3].typ` … Doppelte Gruppen werden durchgezählt."""
    raus: dict[str, str] = {}
    gruppe, zaehler = "", {}
    for zeile in text.split("\n"):
        z = zeile.strip(" \r\0")
        if not z.startswith("."):
            continue
        tiefe = len(z) - len(z.lstrip("."))
        name, gleich, wert = z.lstrip(".").partition("=")
        if tiefe == 1 and not gleich:
            nr = zaehler.get(name, 0)
            zaehler[name] = nr + 1
            gruppe = f"{name}[{nr}]"
            continue
        if tiefe == 1:
            gruppe = ""
        raus[f"{gruppe}.{name}" if tiefe > 1 and gruppe else name] = wert.strip()
    return raus


def _zahl(text) -> int | None:
    """„0x18“, „24“, „-1“ → Zahl; alles andere → None."""
    if type(text) is int:
        return text
    if not isinstance(text, str) or len(text) > 20:
        return None
    t = text.strip().lower()
    try:
        return int(t, 16 if t.lstrip("-").startswith("0x") else 10)
    except ValueError:
        return None


def _funktionsliste(felder: dict) -> list[dict]:
    """F0–F15 stehen in `fkt`, F16–F31 in `fkt2` (dort heißen die Felder typ2, dauer2).
    Die lokomotive.cs2 der CS2/CS3 nennt die Gruppen `funktionen` und `funktionen_2`."""
    raus = []
    for g in dict.fromkeys(k.partition(".")[0] for k in felder if k.startswith(("fkt[", "fkt2[", "funktionen[", "funktionen_2["))):
        zweite = g.startswith(("fkt2", "funktionen_2"))
        nr = _zahl(felder.get(f"{g}.nr"))
        if nr is None:
            nr = int(g[g.index("[") + 1:-1]) + (16 if zweite else 0)
        hole = lambda n: (felder.get(f"{g}.{n}2") if zweite else None) or felder.get(f"{g}.{n}")
        raus.append({"nr": nr, "typ": hole("typ"), "dauer": hole("dauer")})
    return raus


def _lok(name, felder: dict, funktionen: list) -> dict:
    hinweise: list[str] = []
    name = " ".join(str(name or felder.get("name") or "").split())
    if not name:
        name = "Lok ohne Namen"
        hinweise.append("Die Lok hat keinen Namen.")
    if len(name) > lokformat.NAME_MAX:
        name = name[:lokformat.NAME_MAX]
        hinweise.append("Der Name wurde gekürzt.")

    typ = str(felder.get("typ") or "").strip().lower()
    protokoll = next((p for p in ("mfx", "dcc", "mm") if typ.startswith(p)), None)
    adresse = None
    if protokoll is None:
        hinweise.append(f"Unbekannter Decodertyp „{typ[:20]}“." if typ else "Der Decodertyp fehlt.")
    elif protokoll == "mfx":
        uid = _zahl(felder.get("uid"))
        if uid is not None and 0x4000 < uid <= 0x7FFF:
            adresse = uid - 0x4000
        else:
            hinweise.append("Die mfx-SID ist nicht bekannt; so ist die Lok nicht fahrbar.")
    else:
        adresse = _zahl(felder.get("adresse"))
        if adresse is None or not 1 <= adresse <= lokformat.ADRESSEN[protokoll]:
            hinweise.append("Die Adresse fehlt oder ist ungültig; das Protokoll wurde nicht übernommen.")
            protokoll = adresse = None

    mfx_uid = _zahl(felder.get("mfxuid") or felder.get("mfxUID"))
    mfx_uid = f"{mfx_uid:08x}" if mfx_uid is not None and 0 < mfx_uid <= 0xFFFFFFFF else None
    vmax = _zahl(felder.get("tachomax"))            # „vmax“ der MS2 ist ein Decoderwert, keine km/h
    vmax = vmax if vmax is not None and 1 <= vmax <= 999 else None

    belegt: dict[int, dict] = {}
    for f in funktionen:
        if not isinstance(f, dict):
            continue
        nr, art_nr, dauer = _zahl(f.get("nr")), _zahl(f.get("typ")), _zahl(f.get("dauer"))
        if not art_nr:                              # 0 oder fehlt = nicht belegt
            continue
        if nr is None or not 0 <= nr <= 31 or nr in belegt:
            hinweise.append("Eine Funktion mit ungültiger oder doppelter Nummer wurde ausgelassen.")
            continue
        art, dauer_s = "dauer", None
        if dauer == -1 or art_nr >= 128:
            art = "moment"
        elif dauer is not None and dauer > 0:
            art, dauer_s = "zeit", min(dauer, 3600)
        licht = art_nr == 1
        belegt[nr] = {"nr": nr, "name": "Licht" if licht else f"F{nr}", "symbol": "licht" if licht else "funktion",
                      "art": art, "dauer_s": dauer_s, "sichtbar": True}

    konfig = lokformat.neu(name, protokoll, adresse, funktionen=list(belegt.values()), vmax=vmax, mfx_uid=mfx_uid)
    return {"konfig": konfig, "hinweise": hinweise}


def aus_json(daten) -> list[dict]:
    """`daten`: die Antwort von `GET /api/sicherungen/<k>` (dict, str oder bytes) → [{"konfig", "hinweise"}]."""
    if isinstance(daten, (str, bytes, bytearray)):
        if len(daten) > MAX_GESAMT:
            raise ValueError("Die Datei ist zu groß.")
        try:
            daten = json.loads(daten)
        except (ValueError, RecursionError):
            raise ValueError("Das ist kein gültiges JSON.") from None
    loks = daten.get("loks") if isinstance(daten, dict) else None
    if not isinstance(loks, list) or len(loks) > MAX_EINTRAEGE:
        raise ValueError("Das ist keine Sicherung der MS2 Helper Suite.")
    raus = []
    for l in loks:
        if not isinstance(l, dict):
            continue
        if isinstance(l.get("original"), str):
            felder = _felder(l["original"])
            funktionen = _funktionsliste(felder)
        else:
            felder = l.get("felder") if isinstance(l.get("felder"), dict) else {}
            funktionen = l.get("funktionen") if isinstance(l.get("funktionen"), list) else _funktionsliste(felder)
        raus.append(_lok(l.get("name"), felder, funktionen))
    return raus


def _als_text(b: bytes) -> str:
    b = b.rstrip(b"\0")
    try:
        return b.decode("utf-8")
    except UnicodeDecodeError:
        return b.decode("latin-1")


def aus_zip(quelle) -> list[dict]:
    """`quelle`: ZIP als bytes, Pfad oder offene Binärdatei → [{"konfig", "hinweise"}]."""
    if isinstance(quelle, (bytes, bytearray)):
        groesse, quelle = len(quelle), io.BytesIO(quelle)
    elif isinstance(quelle, (str, os.PathLike)):
        groesse = os.path.getsize(quelle)
    else:
        groesse = quelle.seek(0, os.SEEK_END)
    if groesse > MAX_ARCHIV:
        raise ValueError("Das Archiv ist zu groß.")
    try:
        with zipfile.ZipFile(quelle) as z:
            return _aus_archiv(z)
    except (zipfile.BadZipFile, zlib.error, NotImplementedError, RuntimeError, EOFError, OSError):
        raise ValueError("Das Archiv ist beschädigt oder kein lesbares ZIP.") from None


def _aus_archiv(z: zipfile.ZipFile) -> list[dict]:
    eintraege = z.infolist()
    if len(eintraege) > MAX_EINTRAEGE:
        raise ValueError("Das Archiv enthält zu viele Dateien.")
    for e in eintraege:
        if e.filename.startswith("/") or "\\" in e.filename or ".." in e.filename.split("/"):
            raise ValueError("Das Archiv enthält unerlaubte Pfade.")
    namen = {e.filename: e for e in eintraege}
    gelesen = 0

    def lesen(name: str) -> bytes:
        nonlocal gelesen
        with z.open(namen[name]) as f:
            b = f.read(MAX_EINTRAG + 1)             # der Angabe im Verzeichnis wird nicht geglaubt
        gelesen += len(b)
        if len(b) > MAX_EINTRAG or gelesen > MAX_GESAMT:
            raise ValueError("Eine Datei im Archiv ist zu groß.")
        return b

    angaben = sorted((n for n in namen if n == "sicherung.json" or n.endswith("/sicherung.json")), key=len)
    if not angaben:
        raise ValueError("Im Archiv fehlt sicherung.json; das ist keine Sicherung der MS2 Helper Suite.")
    vorn = angaben[0][:-len("sicherung.json")]
    try:
        inhalt = json.loads(lesen(angaben[0]))
    except (UnicodeDecodeError, json.JSONDecodeError, RecursionError):
        raise ValueError("sicherung.json ist beschädigt.") from None
    loks = inhalt.get("loks") if isinstance(inhalt, dict) else None
    if not isinstance(loks, list) or len(loks) > MAX_EINTRAEGE:
        raise ValueError("sicherung.json enthält keine Lokliste.")
    raus = []
    for l in loks:
        datei = l.get("datei") if isinstance(l, dict) else None
        if not isinstance(datei, str) or vorn + datei not in namen:
            raise ValueError("Im Archiv fehlt die Datei zu einer Lok.")
        felder = _felder(_als_text(lesen(vorn + datei)))
        raus.append(_lok(l.get("name"), felder, _funktionsliste(felder)))
    return raus
