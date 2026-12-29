"""Die Einstellungen des Hubs in <daten>/hub.json:
{"module": {"<id>": {"aktiv": bool}}, "eigene": [{"id", "name", "url"}]}
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
import uuid
from pathlib import Path
from urllib.parse import urlsplit

from gemeinsam.ablage import schreibe_atomar

log = logging.getLogger("hub.register")

MAX_EIGENE = 12


def pruefe_url(wert: object) -> str:
    """Eine http(s)-Adresse ohne Zugangsdaten, sonst ValueError."""
    if not isinstance(wert, str) or not wert or len(wert) > 500 or any(ord(z) <= 32 or z in '\\"<>' for z in wert):
        raise ValueError("Die Adresse ist ungültig.")
    u = urlsplit(wert)
    if u.scheme not in ("http", "https") or not u.hostname or "@" in u.netloc:
        raise ValueError("Die Adresse muss mit http:// oder https:// beginnen und ohne Zugangsdaten sein.")
    _ = u.port                                  # ValueError bei unsinnigem Port
    return wert


def pruefen(daten: object, bekannt) -> dict:
    """Die Einstellungen in normalisierter Form, sonst ValueError."""
    if not isinstance(daten, dict) or set(daten) - {"module", "eigene"}:
        raise ValueError("Erwartet werden „module“ und „eigene“.")
    module, eigene = daten.get("module", {}), daten.get("eigene", [])
    if not isinstance(module, dict) or not isinstance(eigene, list):
        raise ValueError("„module“ oder „eigene“ hat die falsche Form.")
    raus = {"module": {}, "eigene": []}
    for mid, m in module.items():
        if mid not in bekannt:
            raise ValueError(f"Das Modul „{mid}“ gibt es nicht.")
        if not isinstance(m, dict) or set(m) != {"aktiv"} or type(m["aktiv"]) is not bool:
            raise ValueError(f"Zu „{mid}“ wird „aktiv“ mit wahr oder falsch erwartet.")
        raus["module"][mid] = {"aktiv": m["aktiv"]}
    if len(eigene) > MAX_EIGENE:
        raise ValueError(f"Höchstens {MAX_EIGENE} eigene Seiten.")
    ids = set()
    for s in eigene:
        if not isinstance(s, dict) or set(s) - {"id", "name", "url"}:
            raise ValueError("Eine eigene Seite braucht Name und Adresse.")
        name = s.get("name")
        if not isinstance(name, str) or not 0 < len(name.strip()) <= 40:
            raise ValueError("Der Name muss 1 bis 40 Zeichen lang sein.")
        sid = s.get("id") or "eigen-" + uuid.uuid4().hex[:8]
        if not isinstance(sid, str) or not re.fullmatch(r"eigen-[a-z0-9]{1,16}", sid) or sid in ids:
            raise ValueError("Die Kennung einer eigenen Seite ist ungültig oder doppelt.")
        ids.add(sid)
        raus["eigene"].append({"id": sid, "name": name.strip(), "url": pruefe_url(s.get("url"))})
    return raus


class Register:
    def __init__(self, daten: Path, bekannt):
        self.datei, self.bekannt = Path(daten) / "hub.json", bekannt
        self.datei.parent.mkdir(parents=True, exist_ok=True)
        self._sperre = threading.Lock()
        self.werte = {"module": {}, "eigene": []}
        try:
            self.werte = pruefen(json.loads(self.datei.read_text(encoding="utf-8")), bekannt)
        except FileNotFoundError:
            pass
        except (OSError, ValueError) as fehler:
            log.warning("%s ist unbrauchbar (%s) – es gelten die Vorgaben.", self.datei, fehler)
            try:
                os.replace(self.datei, self.datei.with_suffix(".json.kaputt"))
            except OSError:
                pass

    def speichern(self, daten: object) -> None:
        werte = pruefen(daten, self.bekannt)
        with self._sperre:
            schreibe_atomar(self.datei, json.dumps(werte, ensure_ascii=False, indent=1).encode())
            self.werte = werte

    def aktiv(self, mid: str) -> bool:
        return self.werte["module"].get(mid, {}).get("aktiv", True)
