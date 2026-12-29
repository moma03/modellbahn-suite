"""Texterkennung im Hintergrund: ein PDF nach dem anderen mit `pdftotext -layout` (falls vorhanden)."""
from __future__ import annotations

import logging
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

log = logging.getLogger("betriebswerk.erkennung")

ZEIT = 600                  # Sekunden je Dokument; der Pi 2B ist langsam
MAX_SEITEN = 600
MAX_TEXT = 8 << 20          # Zeichen je Dokument


class Erkennung:
    def __init__(self, werk, programm: str | None = None):
        self.werk = werk
        self.programm = shutil.which("pdftotext") if programm is None else programm
        self._wecker, self._ende = threading.Event(), threading.Event()
        self._faden = self._lauf = None
        with werk.db.transaktion() as v:      # nach einem Neustart: Angefangenes noch einmal
            v.execute("UPDATE dokument SET text_status='wartet' WHERE text_status='laeuft'")
            if self.programm:
                v.execute("UPDATE dokument SET text_status='wartet' WHERE text_status='ohne'")
            else:
                v.execute("UPDATE dokument SET text_status='ohne' WHERE text_status='wartet'")

    @property
    def status_neu(self) -> str:
        return "wartet" if self.programm else "ohne"

    def starten(self) -> None:
        if self.programm and not self._faden:
            self._faden = threading.Thread(target=self._laufen, daemon=True, name="erkennung")
            self._faden.start()

    def wecken(self) -> None:
        self._wecker.set()

    def beenden(self) -> bool:
        """Den Arbeiter anhalten (bricht ein laufendes Lesen ab). False, wenn er noch nicht fertig ist."""
        self._ende.set()
        self._wecker.set()
        if lauf := self._lauf:
            lauf.kill()
        if self._faden:
            self._faden.join(timeout=2)
            return not self._faden.is_alive()
        return True

    def _laufen(self) -> None:
        while not self._ende.is_set():
            self._wecker.clear()
            try:
                if self.einer():
                    continue
            except Exception:                  # noqa: BLE001 – der Arbeiter darf nicht sterben
                log.exception("Texterkennung")
            self._wecker.wait(30)

    def einer(self) -> bool:
        """Das nächste wartende Dokument bearbeiten. False, wenn nichts wartet."""
        with self.werk.db.transaktion() as v:
            d = v.execute("SELECT id, sha FROM dokument WHERE text_status='wartet' ORDER BY id LIMIT 1").fetchone()
            if not d:
                return False
            v.execute("UPDATE dokument SET text_status='laeuft', text_meldung='' WHERE id=?", (d["id"],))
        self.werk.geaendert()
        status, meldung, seiten = "fehler", "", []
        try:
            seiten, meldung = self._lesen(self.werk.datei(d["sha"]))
            status = "fertig"
        except subprocess.TimeoutExpired:
            meldung = "Abgebrochen: Das Lesen hat zu lange gedauert."
        except (OSError, RuntimeError) as e:
            meldung = str(e)[:200]
        if self._ende.is_set():
            return False                        # beim nächsten Start noch einmal
        with self.werk.db.transaktion() as v:
            # inzwischen gelöscht oder durch eine Sicherung ersetzt?
            if v.execute("SELECT 1 FROM dokument WHERE id=? AND sha=?", (d["id"], d["sha"])).fetchone():
                v.execute("DELETE FROM dokument_seite WHERE dokument_id=?", (d["id"],))
                v.executemany("INSERT INTO dokument_seite VALUES (?,?,?,?)",
                              [(d["id"], nr, t, t.casefold()) for nr, t in enumerate(seiten, 1) if t.strip()])
                v.execute("UPDATE dokument SET text_status=?, text_meldung=?, seiten=? WHERE id=?",
                          (status, meldung, len(seiten) or None, d["id"]))
        self.werk.geaendert()
        return True

    def _lesen(self, pfad: Path) -> tuple[list[str], str]:
        with tempfile.TemporaryDirectory(dir=self.werk.zwischen) as ordner:
            ziel = Path(ordner) / "text.txt"
            befehl = [self.programm, "-layout", "-enc", "UTF-8", "-l", str(MAX_SEITEN), str(pfad), str(ziel)]
            if nice := shutil.which("nice"):   # das Fahren geht vor
                befehl = [nice, "-n", "15", *befehl]
            with subprocess.Popen(befehl, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL) as lauf:
                self._lauf = lauf
                try:
                    lauf.wait(timeout=ZEIT)
                except subprocess.TimeoutExpired:
                    lauf.kill()
                    raise
                finally:
                    self._lauf = None
            if lauf.returncode or not ziel.exists():
                raise RuntimeError("pdftotext konnte die Datei nicht lesen (beschädigt oder geschützt).")
            with open(ziel, encoding="utf-8", errors="replace") as f:
                text = f.read(MAX_TEXT + 1)
        meldung = []
        if len(text) > MAX_TEXT:
            text = text[:MAX_TEXT]
            meldung.append("Text gekürzt.")
        seiten = text.split("\f")
        if seiten and not seiten[-1].strip():
            seiten.pop()
        if len(seiten) >= MAX_SEITEN:
            meldung.append(f"Nur die ersten {MAX_SEITEN} Seiten gelesen.")
        if not any(s.strip() for s in seiten):
            meldung.append("Kein Text gefunden (vermutlich eingescannt).")
        return seiten, " ".join(meldung)
