"""Tagebuch auf der SD-Karte: hält jeden Start und jede Änderung am Netz fest.

DietPi hat /var/log nur im Speicher – nach einem Neustart wäre sonst nicht mehr zu sehen, warum der Pi nicht erreichbar war.
Geschrieben wird nur bei Änderungen, sofort auf die Karte. Vorne steht die Laufzeit seit dem Start, denn ohne Netz geht die
Uhr des Pi falsch.
"""
from __future__ import annotations

import json
import logging
import os
import subprocess
import time
from datetime import datetime
from pathlib import Path

log = logging.getLogger("netz.tagebuch")
MAX_BYTES = 200_000
CAN_ABSTAND = 10                 # s zwischen zwei Blicken auf CAN und Spannung


def can_zustand() -> str:
    try:
        r = subprocess.run(["ip", "-j", "-d", "link", "show", "can0"], capture_output=True, text=True, timeout=5)
        return json.loads(r.stdout)[0]["linkinfo"]["info_data"]["state"]
    except (OSError, ValueError, LookupError, TypeError, subprocess.TimeoutExpired):
        return "fehlt"


def unterspannung(hwmon: Path = Path("/sys/class/hwmon")) -> bool:
    for p in hwmon.glob("*/in0_lcrit_alarm"):
        try:
            if p.read_text().strip() == "1":
                return True
        except OSError:
            pass
    return False


class Tagebuch:
    def __init__(self, pfad: Path, can=can_zustand, spannung=unterspannung, uhr=time.monotonic):
        self.pfad = Path(pfad)
        self.can, self.spannung, self.uhr = can, spannung, uhr
        self._vorher: str | None = None
        self._can_zeit = -1e9
        self._neben = ""

    def schreibe(self, text: str) -> None:
        """Fehler (Karte voll, nur lesbar) dürfen das Netz nie aufhalten."""
        try:
            self.pfad.parent.mkdir(parents=True, exist_ok=True)
            if self.pfad.exists() and self.pfad.stat().st_size > MAX_BYTES:
                os.replace(self.pfad, self.pfad.with_suffix(".alt"))
            with self.pfad.open("a", encoding="utf-8") as f:
                f.write(f"{datetime.now():%Y-%m-%d %H:%M:%S} +{self.uhr():.0f}s {text}\n")
                f.flush()
                os.fsync(f.fileno())
        except OSError as e:
            log.debug("Tagebuch: %s", e)

    def stand(self, stand: dict) -> None:
        if self.uhr() - self._can_zeit >= CAN_ABSTAND:
            self._can_zeit = self.uhr()
            self._neben = f"CAN {self.can()}" + (" · UNTERSPANNUNG" if self.spannung() else "")
        lan, wlan, hs = stand["lan"], stand["wlan"], stand["hotspot"]
        zeile = " · ".join([
            "Kabel " + ((lan["adresse"] or "ohne Adresse") if lan["kabel"] else "nicht verbunden"),
            "WLAN " + ("kein Adapter" if not wlan["vorhanden"] else (wlan["adresse"] or "verbunden") if wlan["verbunden"]
                       else "nicht verbunden"),
            "Hotspot " + ("an" if hs["aktiv"] else "aus"),
            self._neben,
            *[m["text"] for m in stand["meldungen"]],
        ])
        if zeile != self._vorher:
            self._vorher = zeile
            self.schreibe(zeile)
