"""Texte der MS2 lesen (`lokliste`, `lokinfo`) – nur zum Anzeigen und Vergleichen.

Das Original bleibt immer Byte für Byte erhalten; hier wird nichts zurückgeschrieben.
Aufbau: je Zeile ` .name=wert`, Gruppen wie ` .fkt` mit ` ..typ=1` darunter. Die MS2 füllt Zeilen mit
Leerzeichen auf 8 Byte auf, deshalb werden sie außen abgeschnitten.
"""
from __future__ import annotations

# Ändert sich beim Fahren von selbst und zählt deshalb nicht als geänderte Einstellung
LAUFEND = {"velocity", "richtung", "wert", "wert2"}


def als_text(b: bytes) -> str:
    b = b.rstrip(b"\0")
    try:
        return b.decode("utf-8")
    except UnicodeDecodeError:
        return b.decode("latin-1")


def namen(liste: bytes) -> list[bytes]:
    """Lok-Namen aus `lokliste`, in Reihenfolge und als rohe Bytes – sie sind der Schlüssel für `lokinfo`."""
    raus = []
    for zeile in liste.rstrip(b"\0").split(b"\n"):
        z = zeile.strip(b" \r\0")
        if z.startswith(b".name="):
            raus.append(z[6:])
    return raus


def felder(info: bytes) -> dict[str, str]:
    """Alle Werte flach: `adresse`, `fkt[3].typ`, `mfxAdr.addr` … Doppelte Gruppen werden durchgezählt."""
    raus: dict[str, str] = {}
    gruppe, zaehler = "", {}
    for zeile in als_text(info).split("\n"):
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


def einstellungen(info: bytes) -> dict[str, str]:
    return {k: v for k, v in felder(info).items() if k.rpartition(".")[2] not in LAUFEND}


def unterschiede(a: bytes, b: bytes) -> list[dict]:
    fa, fb = einstellungen(a), einstellungen(b)
    return [{"feld": k, "vorher": fa.get(k), "nachher": fb.get(k)}
            for k in dict.fromkeys([*fa, *fb]) if fa.get(k) != fb.get(k)]


def funktionen(info: bytes) -> list[dict]:
    """F0–F15 stehen in `fkt`, F16–F31 in `fkt2` (dort heißen die Felder typ2, dauer2). Typ 0 = nicht belegt."""
    f = felder(info)
    gruppen = list(dict.fromkeys(k.partition(".")[0] for k in f if k.startswith(("fkt[", "fkt2["))))
    raus = []
    for g in gruppen:
        zweite = g.startswith("fkt2")
        nr = f.get(f"{g}.nr", "")
        nummer = int(nr) if nr.isdigit() else int(g[g.index("[") + 1:-1]) + (16 if zweite else 0)
        typ = f.get(f"{g}.typ2" if zweite else f"{g}.typ") or f.get(f"{g}.typ") or "0"
        dauer = f.get(f"{g}.dauer2" if zweite else f"{g}.dauer") or f.get(f"{g}.dauer")
        if typ != "0":
            raus.append({"nr": nummer, "typ": typ, "dauer": dauer})
    return raus
