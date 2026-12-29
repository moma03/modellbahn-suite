"""Eine Sicherung für alles: die Lokliste und was jedes Modul über `sichern` liefert (VERTRAG.md).

ZIP: inhalt.json, loks/…, module/<id>/…. Keine HTTP-Routen, die hängt der Hub an.
    erstellen(ziel_datei, loks, module)          baut das ZIP
    pruefen(zip_datei, module) -> dict           prüft alles, ändert nichts (für die Rückfrage)
    wiederherstellen(zip_datei, loks, module)    ersetzt; der alte Stand liegt danach in vorher-<Zeit>/
`module` sind `gemeinsam.modul.Modul`-Objekte (Liste oder dict id → Modul). Fehler sind ValueError mit deutschem Satz.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import re
import shutil
import tempfile
import time
import uuid
import zipfile
from pathlib import Path

from .loks import Loks

log = logging.getLogger("hub.sicherung")

FORMAT = "modellbahn-suite/1"
MAX_DATEI = 2 << 30
MAX_GESAMT = 8 << 30
MAX_ANZAHL = 50000
_ID = re.compile(r"[a-z0-9_-]{1,40}")


def _module(module) -> dict:
    return dict(module) if isinstance(module, dict) else {m.id: m for m in module}


def erstellen(ziel_datei: str | Path, loks, module, fehlende: dict | None = None) -> dict:
    """Das ZIP nach `ziel_datei` schreiben → der Inhalt von inhalt.json. Scheitert ein Modul, scheitert alles.

    `fehlende`: {id: {"name", "grund"}} der Module, die nicht laufen; sie stehen mit Grund in inhalt.json."""
    ziel = Path(ziel_datei)
    inhalt = {"format": FORMAT, "erstellt": dt.datetime.now().isoformat(timespec="seconds"), "module": {}}
    with tempfile.TemporaryDirectory(prefix=".bau-", dir=ziel.parent) as t:
        bau = Path(t)
        # erst die Module, dann die Lokliste: so fehlt zu keiner Akte die Lok
        for mid, angabe in (fehlende or {}).items():
            inhalt["module"][mid] = {"name": angabe["name"], "enthalten": False, "grund": angabe["grund"]}
        for mid, m in _module(module).items():
            enthalten = m.sichern is not None and m.wiederherstellen is not None
            inhalt["module"][mid] = {"name": m.name, "enthalten": enthalten}
            if enthalten:
                (bau / "module" / mid).mkdir(parents=True)
                m.sichern(bau / "module" / mid)
        (bau / "loks").mkdir()
        loks.sichern(bau / "loks")
        halb = bau / "sicherung.zip"
        with zipfile.ZipFile(halb, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            z.writestr("inhalt.json", json.dumps(inhalt, ensure_ascii=False, indent=1))
            for p in sorted(bau.rglob("*")):
                if p.is_file() and not p.is_symlink() and p != halb:
                    gepackt = p.suffix in (".db", ".json")          # PDF und Bilder sind schon dicht
                    z.write(p, p.relative_to(bau).as_posix(),
                            compress_type=zipfile.ZIP_DEFLATED if gepackt else zipfile.ZIP_STORED)
        halb.replace(ziel)
    return inhalt


def _sicherer_name(name: str) -> bool:
    teile = name.split("/")
    if "\\" in name or "\0" in name or any(x in ("", ".", "..") for x in teile):
        return False
    return (name == "inhalt.json" or (teile[0] == "loks" and len(teile) > 1)
            or (teile[0] == "module" and len(teile) > 2 and bool(_ID.fullmatch(teile[1]))))


def _auspacken(zip_datei: Path, ziel: Path) -> dict:
    """Vollständig nach `ziel` auspacken und prüfen → inhalt.json."""
    try:
        with zipfile.ZipFile(zip_datei) as z:
            infos = z.infolist()
            namen = [i.filename for i in infos]
            if len(infos) > MAX_ANZAHL or len(set(namen)) != len(namen) or "inhalt.json" not in namen:
                raise ValueError("Das ist keine Sicherung der Modellbahn-Suite.")
            if not all(_sicherer_name(n) for n in namen):
                raise ValueError("Die Sicherung enthält unerlaubte Pfade.")
            gesamt = sum(i.file_size for i in infos)
            if gesamt > MAX_GESAMT or gesamt > shutil.disk_usage(ziel).free * 0.9:
                raise ValueError("Die Sicherung ist zu groß für diesen Speicher.")
            for info in infos:
                datei = ziel / info.filename
                datei.parent.mkdir(parents=True, exist_ok=True)
                geschrieben = 0
                with z.open(info) as q, open(datei, "wb") as f:
                    while stueck := q.read(1 << 16):
                        geschrieben += len(stueck)
                        if geschrieben > min(MAX_DATEI, info.file_size):
                            raise ValueError("Eine Datei in der Sicherung ist zu groß.")
                        f.write(stueck)
        inhalt = json.loads((ziel / "inhalt.json").read_text(encoding="utf-8"))
        if (not isinstance(inhalt, dict) or inhalt.get("format") != FORMAT
                or not isinstance(inhalt.get("module"), dict)
                or not all(_ID.fullmatch(k) and isinstance(w, dict) for k, w in inhalt["module"].items())):
            raise ValueError("Das ist keine Sicherung der Modellbahn-Suite.")
        return inhalt
    except (zipfile.BadZipFile, OSError, EOFError, RuntimeError, NotImplementedError, UnicodeError,
            json.JSONDecodeError) as e:
        raise ValueError(f"Die Sicherung ist nicht lesbar: {str(e)[:120]}") from None


def _plan(inhalt: dict, ordner: Path, module: dict) -> tuple[list[str], dict[str, str]]:
    """(wiederherzustellende Module, übersprungene mit Grund)."""
    ja, nein = [], {}
    for mid, angabe in inhalt["module"].items():
        if not angabe.get("enthalten") or not (ordner / "module" / mid).is_dir():
            grund = str(angabe.get("grund") or "")[:200]
            nein[mid] = "steht nicht in der Sicherung" + (f" ({grund})" if grund else "")
        elif mid not in module:
            nein[mid] = "Modul ist nicht installiert oder ausgeschaltet"
        elif module[mid].wiederherstellen is None:
            nein[mid] = "Modul kann nichts wiederherstellen"
        else:
            ja.append(mid)
    for mid in module:
        if mid not in ja:
            nein.setdefault(mid, "steht nicht in der Sicherung")
    return ja, nein


def pruefen(zip_datei: str | Path, module, arbeit: str | Path | None = None) -> dict:
    """Alles prüfen, was ohne Ändern prüfbar ist → {"erstellt", "fahrzeuge", "module": [ids], "uebersprungen"}.

    `arbeit`: Ordner zum Auspacken (ab Werk neben dem ZIP). Module prüfen ihre Daten erst beim Wiederherstellen.
    """
    zip_datei = Path(zip_datei)
    with tempfile.TemporaryDirectory(prefix=".pruefen-", dir=arbeit or zip_datei.parent) as t:
        inhalt = _auspacken(zip_datei, Path(t))
        fahrzeuge = Loks.pruefen(Path(t) / "loks")
        ja, nein = _plan(inhalt, Path(t), _module(module))
    return {"erstellt": str(inhalt.get("erstellt", ""))[:30], "fahrzeuge": fahrzeuge, "module": ja,
            "uebersprungen": nein}


def wiederherstellen(zip_datei: str | Path, loks, module, neben: str | Path | None = None,
                     fehlende: dict | None = None) -> dict:
    """Ersetzt die Lokliste und die Daten der enthaltenen Module.

    Der bisherige Stand liegt vorher als vorher-<Zeit>/vorher.zip in `neben` (ab Werk neben dem Ordner der
    Lokliste). Scheitert ein Teil, wird alles schon Ersetzte aus diesem Stand zurückgeholt.
    → {"vorher": Ordner, "module": [ids], "uebersprungen": {id: Grund}}
    """
    module = _module(module)
    neben = Path(neben or loks.ordner.parent)
    with tempfile.TemporaryDirectory(prefix=".einspielen-", dir=neben) as t:
        neu = Path(t) / "neu"
        neu.mkdir()
        inhalt = _auspacken(Path(zip_datei), neu)
        Loks.pruefen(neu / "loks")
        ja, nein = _plan(inhalt, neu, module)
        vorher = neben / f"vorher-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"
        vorher.mkdir()
        erstellen(vorher / "vorher.zip", loks, module, fehlende)
        alt = Path(t) / "alt"
        alt.mkdir()
        _auspacken(vorher / "vorher.zip", alt)
        angefasst = []                  # auch das Teil, das gerade scheitert: es kann halb ersetzt sein
        try:
            for mid in ja:
                angefasst.append((module[mid].name, module[mid].wiederherstellen, alt / "module" / mid))
                module[mid].wiederherstellen(neu / "module" / mid)
            angefasst.append(("Lokliste", loks.wiederherstellen, alt / "loks"))
            loks.wiederherstellen(neu / "loks")
        except Exception as e:
            log.exception("Wiederherstellen gescheitert")
            kaputt = []
            for name, zurueck, quelle in angefasst:
                try:
                    zurueck(quelle)
                except Exception:          # noqa: BLE001 – die übrigen trotzdem zurückholen
                    log.exception("Zurückholen von %s; der alte Stand liegt in %s", name, vorher)
                    kaputt.append(name)
            grund = str(e) if isinstance(e, ValueError) else "unerwarteter Fehler"
            if kaputt:
                raise ValueError(f"Nicht wiederhergestellt: {grund}. ACHTUNG, nicht zurückgeholt und möglicherweise "
                                 f"beschädigt: {', '.join(kaputt)}. Der alte Stand liegt in "
                                 f"{vorher / 'vorher.zip'}.") from e
            raise ValueError(f"Nicht wiederhergestellt, alles bleibt wie es war: {grund}") from e
    return {"vorher": str(vorher), "module": ja, "uebersprungen": nein}
