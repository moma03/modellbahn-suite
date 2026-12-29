"""Die Stellwerkslogik (app/stellwerk.js) als Kindprozess: `node app/stellwerk-dienst.js`, JSON-Zeilen auf stdin/stdout.

Der Server schickt Plan, Tasten und Meldungen der Anlage hinein; heraus kommen Stellbefehle (befehl), Schnappschüsse
des Zustands (zustand) und Protokollzeilen (log). Stirbt der Prozess, startet er mit wachsender Pause neu und bekommt
Plan und – über `beim_start` – den bekannten Zustand der Anlage noch einmal.
"""
from __future__ import annotations

import json
import logging
import subprocess
import threading
import time
from collections import deque
from pathlib import Path
from typing import Callable

log = logging.getLogger("stellwerk.prozess")

PAUSE_MIN = 0.3
PAUSE_MAX = 10.0
GESUND_NACH = 10.0          # so lange muss ein Prozess laufen, damit die Pause wieder klein wird


class StellwerkProzess:
    def __init__(self, skript: Path, node: str = "node", *, bei_befehl: Callable[[dict], None] | None = None,
                 bei_zustand: Callable[[dict | None], None] | None = None, bei_log: Callable[[dict], None] | None = None,
                 beim_start: Callable[[], None] | None = None,
                 bei_status: Callable[[bool], None] | None = None, log_zeilen: int = 200,
                 pause_min: float = PAUSE_MIN, pause_max: float = PAUSE_MAX):
        self.skript, self.node = Path(skript), node
        self._bei_befehl = bei_befehl or (lambda b: None)
        self._bei_zustand = bei_zustand or (lambda s: None)
        self._bei_log = bei_log or (lambda z: None)
        self._beim_start = beim_start or (lambda: None)
        self._bei_status = bei_status or (lambda laeuft: None)
        self._pause_min, self._pause_max = pause_min, pause_max
        self._sperre = threading.Lock()          # proc, plan, snap, protokoll
        self._schreiben = threading.Lock()       # ein Schreiber zur Zeit auf stdin
        self._proc: subprocess.Popen | None = None
        self._plan: dict | None = None
        self._snap: dict | None = None
        self._protokoll: deque[dict] = deque(maxlen=log_zeilen)
        self._stop = threading.Event()
        self._faden: threading.Thread | None = None
        self.starts = 0                          # wie oft der Prozess schon gestartet wurde

    # ------------------------------------------------------------ Zustand
    @property
    def schnappschuss(self) -> dict | None:
        with self._sperre:
            return self._snap

    def protokoll(self) -> list[dict]:
        with self._sperre:
            return list(self._protokoll)

    @property
    def laeuft(self) -> bool:
        with self._sperre:
            return self._proc is not None and self._proc.poll() is None

    # ------------------------------------------------------------ Steuerung
    def starten(self) -> None:
        if self._faden:
            return
        self._stop.clear()
        self._faden = threading.Thread(target=self._lauf, name="stellwerk-prozess", daemon=True)
        self._faden.start()

    def stoppen(self) -> None:
        self._stop.set()
        with self._sperre:
            p = self._proc
        if p and p.poll() is None:
            try:
                p.stdin.close()
            except OSError:
                pass
            try:
                p.wait(2)
            except subprocess.TimeoutExpired:
                p.kill()
        if self._faden:
            self._faden.join(3)
            self._faden = None

    def beende_hart(self) -> None:
        """Den Prozess abschießen (Test, Notfall) – die Aufsicht startet ihn neu."""
        with self._sperre:
            p = self._proc
        if p:
            p.kill()

    def senden(self, m: dict) -> bool:
        """Eine Nachricht an den Prozess; False, wenn er gerade nicht da ist."""
        with self._sperre:
            p = self._proc
        if not p or p.poll() is not None:
            return False
        zeile = json.dumps(m, ensure_ascii=False, separators=(",", ":")) + "\n"
        with self._schreiben:
            try:
                p.stdin.write(zeile)
                p.stdin.flush()
            except (OSError, ValueError):
                return False
        return True

    def setze_plan(self, spurplan: dict | None, einstellungen: dict | None = None) -> bool:
        """Den Spurplan laden (und bei jedem Neustart wieder); None: kein Plan, das Stellwerk ruht."""
        with self._sperre:
            self._plan = {"typ": "plan", "spurplan": spurplan, "einstellungen": einstellungen or {}} if spurplan else {"typ": "leer"}
            if not spurplan:
                self._snap = None
            m = self._plan
        return self.senden(m)

    # ------------------------------------------------------------ Aufsicht
    def _lauf(self) -> None:
        pause = self._pause_min
        while not self._stop.is_set():
            beginn = time.monotonic()
            try:
                p = subprocess.Popen([self.node, str(self.skript)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace", bufsize=1)
            except OSError as fehler:
                self.log_zeile(f"Stellwerk-Prozess lässt sich nicht starten: {fehler}", "fehler")
                if self._stop.wait(pause):
                    return
                pause = min(pause * 2, self._pause_max)
                continue
            self.starts += 1
            with self._sperre:
                self._proc, plan = p, self._plan
                self._snap = None
            if plan:
                self.senden(plan)
            self._melde_status(True)
            try:
                self._beim_start()
            except Exception:                                   # noqa: BLE001 – die Aufsicht darf daran nicht sterben
                log.exception("beim Start des Stellwerk-Prozesses")
            self._lesen(p)
            with self._sperre:
                self._proc = None
            self._melde_status(False)
            try:
                p.wait(1)
            except subprocess.TimeoutExpired:
                p.kill()
            for rohr in (p.stdin, p.stdout):
                try:
                    rohr.close()
                except OSError:
                    pass
            if self._stop.is_set():
                return
            self.log_zeile(f"Stellwerk-Prozess beendet (Code {p.returncode}) – startet neu", "fehler")
            pause = self._pause_min if time.monotonic() - beginn > GESUND_NACH else min(pause * 2, self._pause_max)
            if self._stop.wait(pause):
                return

    def _lesen(self, p: subprocess.Popen) -> None:
        for zeile in p.stdout:
            zeile = zeile.strip()
            if not zeile:
                continue
            try:
                m = json.loads(zeile)
                if not isinstance(m, dict):
                    raise ValueError
            except ValueError:                                  # Ausgabe von node selbst (Absturz, Warnung)
                self.log_zeile(zeile[:500], "fehler")
                continue
            try:
                self._verarbeite(m)
            except Exception:                                   # noqa: BLE001
                log.exception("Meldung des Stellwerk-Prozesses %s", m.get("typ"))

    def _verarbeite(self, m: dict) -> None:
        typ = m.get("typ")
        if typ == "befehl" and isinstance(m.get("b"), dict):
            self._bei_befehl(m["b"])
        elif typ == "zustand":
            snap = m.get("snap") if isinstance(m.get("snap"), dict) else None
            with self._sperre:
                self._snap = snap
            self._bei_zustand(snap)
        elif typ == "log":
            self.log_zeile(str(m.get("text", "")), m.get("art"))
        elif typ == "fehler":
            self.log_zeile(f"Stellwerk-Prozess: {m.get('text', 'Fehler')}", "fehler")

    def _melde_status(self, laeuft: bool) -> None:
        try:
            self._bei_status(laeuft)
        except Exception:                                       # noqa: BLE001
            log.exception("Statusmeldung des Stellwerk-Prozesses")

    def log_zeile(self, text: str, art: str | None = None) -> None:
        eintrag = {"typ": "stellwerk-log", "text": text, "zeit": time.time(), **({"art": art} if art else {})}
        with self._sperre:
            self._protokoll.append(eintrag)
        (log.warning if art == "fehler" else log.debug)("%s", text)
        self._bei_log(eintrag)
