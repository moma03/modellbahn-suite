"""Die Haken für die gemeinsame Sicherung (hub/sicherung.py): Datenbank und Dateien des Betriebswerks."""
from __future__ import annotations

import os
import shutil
import sqlite3
import tempfile
from pathlib import Path

from gemeinsam import ablage

from . import daten

DB = "betriebswerk.db"


def sichern(werk, ordner: Path) -> None:
    """Stimmige Kopie in den leeren Ordner: betriebswerk.db und dateien/."""
    ordner = Path(ordner)
    (ordner / "dateien").mkdir(exist_ok=True)
    with werk.db._sperre:                      # Abbild und Dateiliste passen zusammen
        kopie = sqlite3.connect(ordner / DB)
        try:
            werk.db.verbindung.backup(kopie)
            kopie.execute("PRAGMA journal_mode=DELETE")
        finally:
            kopie.close()
        for r in werk.db.abfrage("SELECT sha FROM dokument"):
            quelle, ziel = werk.datei(r[0]), ordner / "dateien" / r[0]
            if quelle.is_file():
                try:
                    os.link(quelle, ziel)      # Dateien ändern sich nie, ein zweiter Name genügt
                except OSError:
                    shutil.copyfile(quelle, ziel)


def _objekte(db) -> set:
    return {(r[0], r[1], " ".join((r[2] or "").split()))
            for r in db.abfrage("SELECT type, name, sql FROM sqlite_master")}


def _pruefen(ordner: Path, arbeit: Path) -> None:
    """Auf einer Kopie der Datenbank in `arbeit` prüfen; die Kopie ist danach auf dem heutigen Stand."""
    shutil.copyfile(ordner / DB, arbeit / DB)
    db = ablage.Datenbank(arbeit / DB, daten.SCHEMA)        # hebt ältere Stände an
    leer = ablage.Datenbank(arbeit / "leer.db", daten.SCHEMA)
    try:
        if _objekte(db) != _objekte(leer):                  # keine fremden Trigger oder Sichten
            raise ValueError("Die Datenbank des Betriebswerks hat einen unbekannten Aufbau.")
        if db.zeile("PRAGMA quick_check")[0] != "ok" or db.abfrage("PRAGMA foreign_key_check"):
            raise ValueError("Die Datenbank des Betriebswerks ist beschädigt.")
        for r in db.abfrage("SELECT sha FROM dokument"):
            datei = ordner / "dateien" / r[0]
            if len(r[0]) != 64 or not datei.is_file() or daten.sha_datei(datei) != r[0]:
                raise ValueError("In der Sicherung des Betriebswerks fehlt eine Datei oder sie ist beschädigt.")
    finally:
        db.schliessen()
        leer.schliessen()


def wiederherstellen(werk, ordner: Path) -> None:
    """Den Bestand durch eine Kopie von `sichern` ersetzen. ValueError, wenn sie nicht passt."""
    ordner = Path(ordner)
    with tempfile.TemporaryDirectory(dir=werk.zwischen) as t:
        try:
            _pruefen(ordner, Path(t))
        except (OSError, sqlite3.Error, RuntimeError, TypeError) as e:
            raise ValueError(f"Die Sicherung des Betriebswerks ist nicht lesbar: {str(e)[:120]}") from None
        with werk.db._sperre:
            for datei in (ordner / "dateien").glob("*"):
                if len(datei.name) == 64 and not werk.datei(datei.name).exists():
                    shutil.copyfile(datei, werk.zwischen / datei.name)
                    os.replace(werk.zwischen / datei.name, werk.datei(datei.name))
            neu = sqlite3.connect(Path(t) / DB)
            try:
                neu.backup(werk.db.verbindung)          # eine Transaktion: ganz oder gar nicht
            finally:
                neu.close()
            with werk.db.transaktion() as v:
                behalten = {r[0] for r in v.execute("SELECT sha FROM dokument")}
                v.execute("UPDATE dokument SET text_status='wartet' WHERE text_status IN ('laeuft','ohne')")
                if werk.erkennung and not werk.erkennung.programm:
                    v.execute("UPDATE dokument SET text_status='ohne' WHERE text_status='wartet'")
            for datei in werk.dateien.iterdir():
                if datei.name not in behalten:
                    datei.unlink()
    if werk.erkennung:
        werk.erkennung.wecken()
    werk.geaendert()
