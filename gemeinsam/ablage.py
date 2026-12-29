"""SQLite-Datenbank eines Moduls mit nummerierten Migrationen und atomares Schreiben von Dateien."""
from __future__ import annotations

import contextlib
import os
import sqlite3
import tempfile
import threading
from pathlib import Path


class Datenbank:
    """Eine Verbindung für alle Threads, hinter einer Sperre: einfach, und auf dem Pi reicht das.

    `schemata[i]` (SQL-Text oder Funktion(verbindung)) hebt `user_version` von i auf i+1. Nur anhängen!
    """

    def __init__(self, pfad: str | os.PathLike, schemata: list):
        Path(pfad).parent.mkdir(parents=True, exist_ok=True)
        self._sperre = threading.RLock()
        self._tiefe = 0
        self.verbindung = sqlite3.connect(pfad, check_same_thread=False, isolation_level=None)
        self.verbindung.row_factory = sqlite3.Row
        try:
            for pragma in ("busy_timeout=10000", "journal_mode=WAL", "synchronous=FULL", "foreign_keys=ON"):
                self.verbindung.execute("PRAGMA " + pragma)
            self._migrieren(schemata)
        except BaseException:
            self.verbindung.close()
            raise

    def _migrieren(self, schemata: list) -> None:
        v = self.verbindung
        version = v.execute("PRAGMA user_version").fetchone()[0]
        if version > len(schemata):
            raise RuntimeError("Die Datenbank stammt von einer neueren Version des Programms.")
        for nr, schema in enumerate(schemata[version:], version + 1):
            try:
                if callable(schema):
                    v.execute("BEGIN IMMEDIATE")
                    schema(v)
                    v.execute(f"PRAGMA user_version={nr}")
                    v.execute("COMMIT")
                else:
                    v.executescript(f"BEGIN IMMEDIATE;\n{schema}\n;PRAGMA user_version={nr};\nCOMMIT;")
            except BaseException:
                if v.in_transaction:
                    v.execute("ROLLBACK")
                raise

    @contextlib.contextmanager
    def transaktion(self):
        """`with db.transaktion() as v:` – alles oder nichts; darf geschachtelt werden."""
        with self._sperre:
            v, tiefe = self.verbindung, self._tiefe
            v.execute(f"SAVEPOINT s{tiefe}" if tiefe else "BEGIN IMMEDIATE")
            self._tiefe += 1
            try:
                yield v
                v.execute(f"RELEASE s{tiefe}" if tiefe else "COMMIT")
            except BaseException:
                if v.in_transaction:
                    if tiefe:
                        v.execute(f"ROLLBACK TO s{tiefe}")
                        v.execute(f"RELEASE s{tiefe}")
                    else:
                        v.execute("ROLLBACK")
                raise
            finally:
                self._tiefe -= 1

    def abfrage(self, sql: str, werte=()) -> list[sqlite3.Row]:
        with self._sperre:
            return self.verbindung.execute(sql, werte).fetchall()

    def zeile(self, sql: str, werte=()) -> sqlite3.Row | None:
        with self._sperre:
            return self.verbindung.execute(sql, werte).fetchone()

    def schliessen(self) -> None:
        with self._sperre:
            self.verbindung.close()


def schreibe_atomar(pfad: str | os.PathLike, daten: bytes) -> None:
    """Entweder steht danach der neue oder noch der alte Inhalt da, nie ein halber."""
    pfad = Path(pfad)
    fd, neben = tempfile.mkstemp(prefix=".neu-", dir=pfad.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(daten)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(neben, 0o644)
        os.replace(neben, pfad)
    finally:
        if os.path.exists(neben):
            os.unlink(neben)
    ordner = os.open(pfad.parent, os.O_RDONLY)
    try:
        os.fsync(ordner)
    finally:
        os.close(ordner)
