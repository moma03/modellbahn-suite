"""Der Gleisplan, wenn kein Stellwerk läuft: eine Datei mit dem X-Stand-Verfahren und ein paar Sicherungen.

Im Datenordner:
  gleisplan.omrp                      der Gleisplan
  gleisplan.json                      {name, stand, zeit} – `stand` zählt nur hoch, auch über das Zurückspielen
  sicherungen/gleisplan-<Sek>-<n>.omrp   frühere Stände, die neuesten SICHERUNGEN
"""
from __future__ import annotations

import json
import logging
import shutil
import threading
import time
from pathlib import Path

from gemeinsam.ablage import schreibe_atomar
from gemeinsam.omrp import MAX_GLEISPLAN, Konflikt, bereinige_name, pruefe_omrp

log = logging.getLogger("gleisplan")

SICHERUNGEN = 10
ABSTAND = 600                  # Sekunden: der Planer speichert oft, nicht jedes Mal sichern


class Ablage:
    def __init__(self, daten: Path, uhr=time.time):
        self.daten, self.uhr = Path(daten), uhr
        self.sperre = threading.RLock()
        self.plan = self.daten / "gleisplan.omrp"
        self.kennwerte = self.daten / "gleisplan.json"
        self.sicherungen = self.daten / "sicherungen"
        self.daten.mkdir(parents=True, exist_ok=True)

    def _werte(self) -> dict:
        try:
            w = json.loads(self.kennwerte.read_bytes())
        except (OSError, ValueError):
            w = None
        return w if isinstance(w, dict) else {}

    def _zaehler(self) -> int:
        stand = self._werte().get("stand")
        return stand if isinstance(stand, int) and stand >= 0 else 0

    def stand(self) -> int:
        """Der Stand des gespeicherten Plans; 0, wenn es keinen gibt."""
        return max(self._zaehler(), 1) if self.plan.exists() else 0

    def lies(self) -> tuple[bytes, str, int] | None:
        with self.sperre:
            if not self.plan.exists():
                return None
            return self.plan.read_bytes(), bereinige_name(self._werte().get("name")), self.stand()

    def speichere(self, roh: bytes, name: str | None, basis: int | None = None) -> int:
        """`basis` ist der Stand, auf dem der Sender aufbaut (0 = „es gab noch keinen“), None überschreibt.
        Passt er nicht: Konflikt. Zurück: der neue Stand."""
        pruefe_omrp(roh)
        with self.sperre:
            if basis is not None and basis != self.stand():
                raise Konflikt(self.stand())
            self._sichere()
            return self._schreibe(roh, bereinige_name(name), self._zaehler() + 1)

    def _schreibe(self, roh: bytes, name: str, stand: int) -> int:
        # erst die Kennwerte: bricht der Strom dazwischen weg, gibt es einen Konflikt statt stillen Überschreibens
        self._schreibe_werte(name, stand)
        schreibe_atomar(self.plan, roh)
        return stand

    def _schreibe_werte(self, name: str, stand: int) -> None:
        schreibe_atomar(self.kennwerte, json.dumps(
            {"name": name, "stand": stand, "zeit": int(self.uhr())}, ensure_ascii=False).encode())

    def _alte(self) -> list[tuple[int, int, Path]]:
        """Die Sicherungen als (Sekunden, Nummer, Pfad), die neueste zuerst."""
        alle = []
        for p in self.sicherungen.glob("gleisplan-*.omrp"):
            teile = p.stem.split("-")
            if len(teile) == 3 and teile[1].isdigit() and teile[2].isdigit():
                alle.append((int(teile[1]), int(teile[2]), p))
        return sorted(alle, reverse=True)

    def _sichere(self, erzwingen: bool = False) -> None:
        if not self.plan.exists():
            return
        jetzt, alte = int(self.uhr()), self._alte()
        if not erzwingen and alte and jetzt - alte[0][0] < ABSTAND:
            return
        try:                                     # eine Sicherung darf das Speichern nie verhindern
            self.sicherungen.mkdir(exist_ok=True)
            n = 0
            while (ziel := self.sicherungen / f"gleisplan-{jetzt}-{n}.omrp").exists():
                n += 1
            schreibe_atomar(ziel, self.plan.read_bytes())
            for _, _, alt in self._alte()[SICHERUNGEN:]:
                alt.unlink()
        except OSError as fehler:
            log.warning("Sicherung nicht angelegt: %s", fehler)

    # ------------------------------------------------------------ für die Sicherung des Hubs
    def sichern(self, ziel: Path) -> None:
        """Stimmige Kopie. gleisplan.json ist immer dabei, auch ohne Plan („leer“ ist auch ein Stand)."""
        ziel = Path(ziel)
        with self.sperre:
            werte = self._werte() or {"stand": 0}
            (ziel / "gleisplan.json").write_text(json.dumps(werte, ensure_ascii=False), encoding="utf-8")
            if self.plan.exists():
                shutil.copyfile(self.plan, ziel / "gleisplan.omrp")
            if self.sicherungen.is_dir():
                shutil.copytree(self.sicherungen, ziel / "sicherungen", dirs_exist_ok=True)

    def wiederherstellen(self, quelle: Path) -> None:
        """Aus einem Ordner von `sichern`; ValueError, wenn er nicht passt. Der jetzige Plan wird vorher gesichert."""
        quelle = Path(quelle)
        plan = quelle / "gleisplan.omrp"
        try:
            werte = json.loads((quelle / "gleisplan.json").read_bytes())
            if not isinstance(werte, dict):
                raise ValueError
            roh = None
            if plan.exists():
                if plan.stat().st_size > MAX_GLEISPLAN:
                    raise ValueError
                roh = plan.read_bytes()
                pruefe_omrp(roh)
        except (OSError, ValueError):
            raise ValueError("Das ist keine Sicherung des Gleisplans.") from None
        with self.sperre:
            self._sichere(erzwingen=True)
            stand = self._zaehler() + 1          # nie zurück: offene Planer sollen den Wechsel bemerken
            if roh is None:
                self.plan.unlink(missing_ok=True)
                self._schreibe_werte("", stand)
            else:
                self._schreibe(roh, bereinige_name(werte.get("name")), stand)
