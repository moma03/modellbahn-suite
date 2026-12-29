"""Die Lokkonfiguration `modellbahn-lok/1` (VERTRAG.md): prüfen, Stand, Symbole, CAN-Kennung, dreiseitig mischen."""
from __future__ import annotations

import copy
import hashlib
import json
import re
import uuid

FORMAT = "modellbahn-lok/1"
SYMBOLE = {"licht": "Licht", "fernlicht": "Fernlicht", "innenlicht": "Innenbeleuchtung",
           "fuehrerstand": "Führerstandsbeleuchtung", "motor": "Fahrgeräusch", "pfeife": "Pfeife", "horn": "Horn",
           "glocke": "Glocke", "ansage": "Ansage", "kupplung": "Kupplung", "bremse": "Bremsgeräusch",
           "rauch": "Rauch", "pumpe": "Pumpe", "tuer": "Tür", "pantograf": "Stromabnehmer",
           "rangiergang": "Rangiergang", "stumm": "Stumm", "sound": "Geräusch", "funktion": "Funktion"}
PROTOKOLLE = ("mm", "dcc", "mfx")
ADRESSEN = {"mm": 255, "dcc": 10239, "mfx": 16383}
ARTEN = ("dauer", "moment", "zeit")
NAME_MAX, FUNKTIONSNAME_MAX = 60, 40
_CAN = {"mm": 0, "mfx": 0x4000, "dcc": 0xC000}

# Reihenfolge zählt: das Genauere steht vorn (Fernlicht vor Licht, Dampfpfeife vor Dampf).
_RATEN = [
    ("fernlicht", r"fernlicht|aufblend|high ?beam"),
    ("fuehrerstand", r"fuehrerstand|fuehrerhaus|\bcab\b|cabin ?light|driver.?s? ?cab"),
    ("innenlicht", r"innen(be)?(licht|leucht)|innenraum|interior|zugbeleuchtung"),
    ("stumm", r"stumm|\bmute|sound ?(aus|off)|leise"),
    ("tuer", r"tuer|\bdoors?\b"),
    ("kupplung", r"kupp(el|l)|telex|coupl"),
    ("rangiergang", r"rangiergang|rangierfahrt|rangiermodus|shunting|\babv\b|verzoegerung|momentum"),
    ("bremse", r"brems|brake"),
    ("pfeife", r"pfeif|pfiff|whistle"),
    ("horn", r"horn|hupe|makrofon|typhon"),
    ("glocke", r"glocke|laeute|\bbell\b"),
    ("ansage", r"ansage|durchsage|announce|station"),
    ("rauch", r"rauch|smoke|verdampf"),
    ("pumpe", r"pumpe|\bpump|kompressor|compressor|injektor|injector"),
    ("pantograf", r"panto|stromabnehmer"),
    ("motor", r"motor|fahrgeraeusch|betriebsgeraeusch|fahrsound|engine|running ?sound|driving ?sound|diesel"),
    ("licht", r"licht|leucht|lampe|light|lamp|spitzensignal|schlusslicht"),
    ("sound", r"geraeusch|sound|quietsch|squeal|schaufel|shovel|dampf|steam|sanden|sanding|luefter|\bfan\b"),
]


def symbol_raten(name: str) -> str:
    """Vermutetes Symbol zu einem Funktionsnamen (deutsch oder englisch), sonst „funktion“."""
    n = str(name).lower()
    for umlaut, ersatz in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        n = n.replace(umlaut, ersatz)
    return next((s for s, muster in _RATEN if re.search(muster, n)), "funktion")


# ---------------------------------------------------------------- Prüfen

def _text(wert, was: str, mindestens: int, hoechstens: int) -> str:
    if not isinstance(wert, str):
        raise ValueError(f"{was} muss ein Text sein.")
    wert = re.sub(r"[\x00-\x1f\x7f\ud800-\udfff]+", " ", wert).strip()
    if not mindestens <= len(wert) <= hoechstens:
        raise ValueError(f"{was} muss {mindestens} bis {hoechstens} Zeichen lang sein.")
    return wert


def _ganz(wert, was: str, von: int, bis: int) -> int:
    if type(wert) is not int or not von <= wert <= bis:     # type(): True ist keine Zahl
        raise ValueError(f"{was} muss eine ganze Zahl von {von} bis {bis} sein.")
    return wert


def _einer(wert, was: str, erlaubt):
    if not isinstance(wert, str) or wert not in erlaubt:
        raise ValueError(f"{was} ist unbekannt: {str(wert)[:40]!r}.")
    return wert


def _funktion(f) -> dict:
    if not isinstance(f, dict):
        raise ValueError("Jede Funktion muss ein Objekt sein.")
    nr = _ganz(f.get("nr"), "Die Funktionsnummer", 0, 31)
    art = _einer(f.get("art", "dauer"), f"Die Art von F{nr}", ARTEN)
    dauer = None
    if art == "zeit":
        dauer = f.get("dauer_s")
        if type(dauer) not in (int, float) or not 0.1 <= dauer <= 3600:
            raise ValueError(f"F{nr} braucht eine Dauer von 0,1 bis 3600 Sekunden.")
        dauer = round(float(dauer), 1)
        dauer = int(dauer) if dauer.is_integer() else dauer     # 5 und 5.0 sind derselbe Stand
    sichtbar = f.get("sichtbar", True)
    if type(sichtbar) is not bool:
        raise ValueError(f"„sichtbar“ von F{nr} muss wahr oder falsch sein.")
    return {"nr": nr, "name": _text(f.get("name", ""), f"Der Name von F{nr}", 0, FUNKTIONSNAME_MAX),
            "symbol": _einer(f.get("symbol", "funktion"), f"Das Symbol von F{nr}", SYMBOLE),
            "art": art, "dauer_s": dauer, "sichtbar": sichtbar}


def pruefen(konfig) -> dict:
    """Die normalisierte Konfiguration (neues dict, Unbekanntes entfällt) oder ValueError mit deutschem Satz."""
    if not isinstance(konfig, dict):
        raise ValueError("Die Lokkonfiguration muss ein Objekt sein.")
    if konfig.get("format", FORMAT) != FORMAT:
        raise ValueError("Unbekanntes Format der Lokkonfiguration.")
    kennung = konfig.get("id")
    if not isinstance(kennung, str) or not re.fullmatch(r"[0-9a-f]{32}", kennung):
        raise ValueError("Die id muss aus 32 Hex-Zeichen bestehen.")
    protokoll, adresse = konfig.get("protokoll"), konfig.get("adresse")
    if protokoll is None:
        if adresse is not None:
            raise ValueError("Eine Adresse braucht ein Protokoll.")
    else:
        _einer(protokoll, "Das Protokoll", PROTOKOLLE)
        if adresse is not None or protokoll != "mfx":
            _ganz(adresse, f"Die {protokoll}-Adresse", 1, ADRESSEN[protokoll])
    mfx_uid = konfig.get("mfx_uid")
    if mfx_uid is not None:
        if not isinstance(mfx_uid, str) or not re.fullmatch(r"[0-9a-fA-F]{8}", mfx_uid):
            raise ValueError("Die mfx-UID muss aus 8 Hex-Zeichen bestehen.")
        mfx_uid = mfx_uid.lower()
    vmax = konfig.get("vmax")
    if vmax is not None:
        _ganz(vmax, "Die Höchstgeschwindigkeit", 1, 999)
    liste = konfig.get("funktionen", [])
    if not isinstance(liste, list) or len(liste) > 32:
        raise ValueError("Die Funktionen müssen eine Liste mit höchstens 32 Einträgen sein.")
    funktionen = sorted((_funktion(f) for f in liste), key=lambda f: f["nr"])
    if len({f["nr"] for f in funktionen}) != len(funktionen):
        raise ValueError("Eine Funktionsnummer kommt doppelt vor.")
    return {"format": FORMAT, "id": kennung, "name": _text(konfig.get("name"), "Der Name", 1, NAME_MAX),
            "protokoll": protokoll, "adresse": adresse, "mfx_uid": mfx_uid, "vmax": vmax, "funktionen": funktionen}


def neu(name: str, protokoll: str | None = None, adresse: int | None = None, *, funktionen: list | None = None,
        vmax: int | None = None, mfx_uid: str | None = None) -> dict:
    """Eine neue, geprüfte Konfiguration mit frischer id."""
    return pruefen({"id": uuid.uuid4().hex, "name": name, "protokoll": protokoll, "adresse": adresse,
                    "mfx_uid": mfx_uid, "vmax": vmax, "funktionen": funktionen or []})


def stand(konfig: dict) -> str:
    roh = json.dumps(pruefen(konfig), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(roh.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------- CAN

def can_id(konfig: dict) -> int | None:
    protokoll, adresse = konfig.get("protokoll"), konfig.get("adresse")
    return None if protokoll is None or adresse is None else _CAN[protokoll] + adresse


def aus_can_id(nummer: int) -> tuple[str, int] | None:
    """`(protokoll, adresse)` zu einer Lok-Kennung auf dem CAN-Bus, sonst None."""
    for protokoll, basis in _CAN.items():
        if 1 <= nummer - basis <= ADRESSEN[protokoll]:
            return protokoll, nummer - basis
    return None


# ---------------------------------------------------------------- Mischen
# Was zusammengehört, wird als Ganzes gemischt: (schluessel, felder)
_LOKFELDER = (("name", ("name",)), ("adresse", ("protokoll", "adresse")), ("mfx_uid", ("mfx_uid",)),
              ("vmax", ("vmax",)))
_FUNKFELDER = (("name", ("name",)), ("symbol", ("symbol",)), ("art", ("art", "dauer_s")), ("sichtbar", ("sichtbar",)))


def _wert(quelle: dict, felder: tuple):
    return quelle[felder[0]] if len(felder) == 1 else {f: quelle[f] for f in felder}


def _setzen(ziel: dict, felder: tuple, wert) -> None:
    if len(felder) == 1:
        ziel[felder[0]] = wert
    else:
        ziel.update({f: wert[f] for f in felder})


def _waehle(basis: dict | None, hier: dict, dort: dict, felder: tuple) -> tuple[object, bool]:
    """(Wert, Konflikt?) für ein Feld bzw. eine Gruppe."""
    h, d = _wert(hier, felder), _wert(dort, felder)
    if h == d:
        return h, False
    if basis is not None:
        b = _wert(basis, felder)
        if h == b:
            return d, False
        return h, d != b
    # ohne Basis: nur Leeres weicht
    if felder == ("protokoll", "adresse"):
        for leer, voll in ((h, d), (d, h)):
            if leer["adresse"] is None and leer["protokoll"] in (None, voll["protokoll"]):
                return voll, False
        return h, True
    if h in (None, "", []):
        return d, False
    return h, d not in (None, "", [])


def zusammenfuehren(basis: dict | None, hier: dict, dort: dict) -> tuple[dict, list[dict]]:
    """Dreiseitig mischen → `(ergebnis, konflikte)`; bei Konflikten steht im Ergebnis der Wert von „hier“.

    Schlüssel: "name", "adresse" (Protokoll+Adresse), "mfx_uid", "vmax", "f3" (gelöscht gegen geändert),
    "f3.name", "f3.symbol", "f3.art" (Art+Dauer), "f3.sichtbar".
    """
    basis = None if basis is None else pruefen(basis)
    hier, dort = pruefen(hier), pruefen(dort)
    ergebnis, konflikte = copy.deepcopy(hier), []

    def melde(schluessel, h, d):
        konflikte.append({"schluessel": schluessel, "hier": h, "dort": d})

    for schluessel, felder in _LOKFELDER:
        wert, streit = _waehle(basis, hier, dort, felder)
        _setzen(ergebnis, felder, wert)
        if streit:
            melde(schluessel, _wert(hier, felder), _wert(dort, felder))

    b_f, h_f, d_f = ({f["nr"]: f for f in (k or {}).get("funktionen", [])} for k in (basis, hier, dort))
    funktionen = []
    for nr in sorted(b_f.keys() | h_f.keys() | d_f.keys()):
        b, h, d = b_f.get(nr), h_f.get(nr), d_f.get(nr)
        if h is None and d is None:
            continue
        if h is None or d is None:
            da = h or d
            if b is None:                    # auf einer Seite neu
                funktionen.append(dict(da))
            elif da != b:                    # gelöscht gegen geändert
                melde(f"f{nr}", h and dict(h), d and dict(d))
                if h is not None:
                    funktionen.append(dict(h))
            continue
        f = dict(h)
        for name, felder in _FUNKFELDER:
            wert, streit = _waehle(b, h, d, felder)
            _setzen(f, felder, wert)
            if streit:
                melde(f"f{nr}.{name}", _wert(h, felder), _wert(d, felder))
        funktionen.append(f)
    ergebnis["funktionen"] = funktionen
    return pruefen(ergebnis), konflikte


def aufloesen(ergebnis: dict, konflikte: list[dict], wahl: dict[str, str]) -> dict:
    """Die Entscheidungen `{schluessel: "hier"|"dort"}` anwenden; ohne Entscheidung bleibt „hier“."""
    k = pruefen(ergebnis)
    funktionen = {f["nr"]: f for f in k["funktionen"]}
    offen = {c["schluessel"]: c for c in konflikte}
    for schluessel, seite in wahl.items():
        if schluessel not in offen or seite not in ("hier", "dort"):
            raise ValueError(f"Ungültige Entscheidung für {str(schluessel)[:40]!r}.")
        wert = copy.deepcopy(offen[schluessel][seite])
        m = re.fullmatch(r"f(\d+)(?:\.(\w+))?", schluessel)
        if not m:
            _setzen(k, dict(_LOKFELDER)[schluessel], wert)
        elif m[2] is None:
            funktionen.pop(int(m[1]), None)
            if wert is not None:
                funktionen[int(m[1])] = wert
        elif int(m[1]) in funktionen:
            _setzen(funktionen[int(m[1])], dict(_FUNKFELDER)[m[2]], wert)
        else:
            raise ValueError(f"Die Funktion F{m[1]} gibt es nicht mehr.")
    k["funktionen"] = list(funktionen.values())
    return pruefen(k)
