"""Die eine Lokliste der Suite (VERTRAG.md, Abschnitt „Die Lokliste“): Konfiguration, Bild, Laufzeit, Papierkorb.

Fadensicher. Beobachter werden nach der Änderung aufgerufen, ohne dass eine Sperre oder Transaktion gehalten wird.
Ein Eintrag:
    {"konfig", "stand", "bild": sha|None, "laufzeit_s": int, "laufzeit_start_s": int|None,
     "geloescht": bool, "geaendert": iso}
`laufzeit_s` = von Hand gesetzter Startwert + gezählte Fahrzeit. Ist `laufzeit_start_s` None und `laufzeit_s` 0,
ist über die Laufzeit nichts bekannt.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import logging
import math
import os
import re
import shutil
import sqlite3
import tempfile
import threading
from pathlib import Path

from gemeinsam import ablage, lokformat

log = logging.getLogger("hub.loks")

SCHEMA = ["""
CREATE TABLE lok(id TEXT PRIMARY KEY, konfig TEXT NOT NULL, bild TEXT, gezaehlt REAL NOT NULL DEFAULT 0,
  start REAL, geloescht INTEGER NOT NULL DEFAULT 0, angelegt TEXT NOT NULL, geaendert TEXT NOT NULL);
"""]

BILDTYPEN = {"image/jpeg": (b"\xff\xd8\xff",), "image/png": (b"\x89PNG\r\n\x1a\n",),
             "image/gif": (b"GIF87a", b"GIF89a"), "image/webp": (b"RIFF",)}
MAX_BILD = 8 << 20
MAX_SEKUNDEN = 1e10


class Veraltet(Exception):
    """Der Schreibende kannte nicht den jetzigen Stand. `eintrag` ist der jetzige (None: gibt es nicht)."""

    def __init__(self, eintrag: dict | None):
        if eintrag and eintrag["geloescht"]:
            text = "Die Lok liegt im Papierkorb."
        else:
            text = "Die Lok wurde inzwischen woanders geändert."
        super().__init__(text)
        self.eintrag = eintrag


def bildtyp(pfad: str | os.PathLike) -> str | None:
    """Der Bildtyp nach dem Inhalt oder None."""
    with open(pfad, "rb") as f:
        kopf = f.read(12)
    for typ, anfaenge in BILDTYPEN.items():
        if kopf.startswith(anfaenge) and (typ != "image/webp" or kopf[8:12] == b"WEBP"):
            return typ
    return None


def _sha(pfad: Path) -> str:
    h = hashlib.sha256()
    with open(pfad, "rb") as f:
        while stueck := f.read(1 << 16):
            h.update(stueck)
    return h.hexdigest()


def _jetzt() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def _sekunden(wert) -> float:
    if type(wert) not in (int, float) or not 0 <= wert <= MAX_SEKUNDEN or not math.isfinite(wert):
        raise ValueError("Die Laufzeit muss eine Zahl ab 0 Sekunden sein.")
    return float(wert)


def _eintrag(r) -> dict:
    konfig = json.loads(r["konfig"])
    start = None if r["start"] is None else round(r["start"])
    return {"konfig": konfig, "stand": lokformat.stand(konfig), "bild": r["bild"],
            "laufzeit_s": int(round(r["gezaehlt"] + (r["start"] or 0))), "laufzeit_start_s": start,
            "geloescht": bool(r["geloescht"]), "geaendert": r["geaendert"]}


class Loks:
    def __init__(self, ordner: str | os.PathLike):
        self.ordner = Path(ordner)
        self.bilder = self.ordner / "bilder"
        self.bilder.mkdir(parents=True, exist_ok=True)
        self.db = ablage.Datenbank(self.ordner / "loks.db", SCHEMA)
        self._beobachter: list = []
        self._beobachter_sperre = threading.Lock()

    def schliessen(self) -> None:
        self.db.schliessen()

    # ------------------------------------------------------------ Lesen

    def alle(self, papierkorb: bool = False) -> list[dict]:
        """Alle Einträge in der Reihenfolge des Anlegens; mit `papierkorb` auch die gelöschten."""
        wo = "" if papierkorb else "WHERE geloescht=0"
        return [_eintrag(r) for r in self.db.abfrage(f"SELECT * FROM lok {wo} ORDER BY angelegt, rowid")]

    def lies(self, lid: str) -> dict | None:
        r = self.db.zeile("SELECT * FROM lok WHERE id=?", (lid,))
        return _eintrag(r) if r else None

    def bild(self, lid: str) -> Path | None:
        r = self.db.zeile("SELECT bild FROM lok WHERE id=?", (lid,))
        if not r or not r["bild"]:
            return None
        pfad = self.bilder / r["bild"]
        return pfad if pfad.is_file() else None

    # ------------------------------------------------------------ Schreiben

    def schreibe(self, konfig: dict, basis: str | None) -> dict:
        """Anlegen (`basis` None) oder ändern, nur wenn der jetzige Stand = `basis` ist, sonst Veraltet.

        ValueError bei einer ungültigen Konfiguration. Einträge im Papierkorb ändert man erst nach `hole_zurueck`.
        """
        konfig = lokformat.pruefen(konfig)
        lid = konfig["id"]
        roh = json.dumps(konfig, ensure_ascii=False)
        with self.db.transaktion() as v:
            r = v.execute("SELECT * FROM lok WHERE id=?", (lid,)).fetchone()
            alt = _eintrag(r) if r else None
            if (alt and alt["geloescht"]) or (alt["stand"] if alt else None) != basis:
                raise Veraltet(alt)
            if alt and alt["konfig"] == konfig:
                return alt
            jetzt = _jetzt()
            if alt:
                v.execute("UPDATE lok SET konfig=?, geaendert=? WHERE id=?", (roh, jetzt, lid))
            else:
                v.execute("INSERT INTO lok(id, konfig, angelegt, geaendert) VALUES (?,?,?,?)", (lid, roh, jetzt, jetzt))
            neu = _eintrag(v.execute("SELECT * FROM lok WHERE id=?", (lid,)).fetchone())
        self._melden(lid)
        return neu

    def _setzen(self, lid: str, sql: str, werte: tuple) -> None:
        """Eine Spalte eines vorhandenen Eintrags setzen und melden. KeyError, wenn es ihn nicht gibt."""
        with self.db.transaktion() as v:
            if not v.execute(f"UPDATE lok SET {sql}, geaendert=? WHERE id=?", (*werte, _jetzt(), lid)).rowcount:
                raise KeyError(lid)
        self._melden(lid)

    def loesche(self, lid: str) -> None:
        """In den Papierkorb. Liegt sie schon dort, geschieht nichts."""
        eintrag = self.lies(lid)
        if eintrag is None:
            raise KeyError(lid)
        if not eintrag["geloescht"]:
            self._setzen(lid, "geloescht=?", (1,))

    def hole_zurueck(self, lid: str) -> None:
        eintrag = self.lies(lid)
        if eintrag is None:
            raise KeyError(lid)
        if eintrag["geloescht"]:
            self._setzen(lid, "geloescht=?", (0,))

    def endgueltig(self, lid: str) -> None:
        """Nur aus dem Papierkorb (sonst ValueError)."""
        with self.db.transaktion() as v:
            r = v.execute("SELECT geloescht, bild FROM lok WHERE id=?", (lid,)).fetchone()
            if not r:
                raise KeyError(lid)
            if not r["geloescht"]:
                raise ValueError("Erst in den Papierkorb legen, dann endgültig löschen.")
            v.execute("DELETE FROM lok WHERE id=?", (lid,))
            self._bild_aufraeumen(v, r["bild"])
        self._melden(lid)

    def _bild_aufraeumen(self, v, sha: str | None) -> None:
        if sha and not v.execute("SELECT 1 FROM lok WHERE bild=?", (sha,)).fetchone():
            (self.bilder / sha).unlink(missing_ok=True)

    def bild_setzen(self, lid: str, datei: str | os.PathLike | None, typ: str | None = None) -> None:
        """Titelbild aus `datei` übernehmen (die Datei bleibt liegen); `datei` None entfernt es.

        ValueError, wenn Inhalt und `typ` kein erlaubtes Bild sind.
        """
        sha = neben = None
        try:
            if datei is not None:
                if Path(datei).stat().st_size > MAX_BILD:
                    raise ValueError("Das Bild ist zu groß.")
                echt = bildtyp(datei)
                if echt is None or (typ and typ != echt):
                    raise ValueError("Die Datei ist kein Bild dieser Art.")
                fd, neben = tempfile.mkstemp(prefix=".neu-", dir=self.bilder)
                os.close(fd)
                shutil.copyfile(datei, neben)
                os.chmod(neben, 0o644)
                sha = _sha(Path(neben))
            with self.db.transaktion() as v:
                r = v.execute("SELECT bild FROM lok WHERE id=?", (lid,)).fetchone()
                if not r:
                    raise KeyError(lid)
                if sha:
                    os.replace(neben, self.bilder / sha)
                v.execute("UPDATE lok SET bild=?, geaendert=? WHERE id=?", (sha, _jetzt(), lid))
                self._bild_aufraeumen(v, r["bild"])
        finally:
            if neben and os.path.exists(neben):
                os.unlink(neben)
        self._melden(lid)

    def laufzeit_dazu(self, lid: str, sekunden: float) -> None:
        sekunden = _sekunden(sekunden)
        if sekunden:
            self._setzen(lid, "gezaehlt=gezaehlt+?", (sekunden,))

    def laufzeit_start(self, lid: str, sekunden: float | None) -> None:
        """Den von Hand bekannten Stand vor der Zählung setzen (ersetzt den bisherigen; None = unbekannt)."""
        self._setzen(lid, "start=?", (None if sekunden is None else _sekunden(sekunden),))

    # ------------------------------------------------------------ Beobachten

    def beobachten(self, funktion):
        """`funktion({"typ": "lok-eintrag", "id", "eintrag": … | None})` nach jeder Änderung → `abmelden()`."""
        with self._beobachter_sperre:
            self._beobachter.append(funktion)

        def abmelden():
            with self._beobachter_sperre:
                if funktion in self._beobachter:
                    self._beobachter.remove(funktion)
        return abmelden

    def _melden(self, lid: str) -> None:
        with self._beobachter_sperre:
            alle = list(self._beobachter)
        for funktion in alle:
            try:            # frisch gelesen, damit bei zwei schnellen Änderungen nicht die ältere zuletzt ankommt
                funktion({"typ": "lok-eintrag", "id": lid, "eintrag": self.lies(lid)})
            except Exception:                  # noqa: BLE001 – ein Beobachter darf das Schreiben nicht verderben
                log.exception("Beobachter der Lokliste")

    # ------------------------------------------------------------ Sicherung

    def sichern(self, ordner: str | os.PathLike) -> None:
        """Stimmige Kopie (loks.db und bilder/) in den leeren Ordner."""
        ordner = Path(ordner)
        (ordner / "bilder").mkdir(parents=True, exist_ok=True)
        with self.db._sperre:
            kopie = sqlite3.connect(ordner / "loks.db")
            try:
                self.db.verbindung.backup(kopie)
                kopie.execute("PRAGMA journal_mode=DELETE")
            finally:
                kopie.close()
            for r in self.db.abfrage("SELECT DISTINCT bild FROM lok WHERE bild IS NOT NULL"):
                if (self.bilder / r[0]).is_file():
                    shutil.copyfile(self.bilder / r[0], ordner / "bilder" / r[0])

    @staticmethod
    def pruefen(ordner: str | os.PathLike) -> int:
        """Eine Kopie von `sichern` prüfen → Zahl der Einträge; ValueError, wenn sie nicht passt. Arbeitet auf
        einer eigenen Kopie der Datenbank und lässt den Ordner unverändert."""
        ordner = Path(ordner)
        with tempfile.TemporaryDirectory() as t:
            try:
                shutil.copyfile(ordner / "loks.db", Path(t) / "loks.db")
                db = ablage.Datenbank(Path(t) / "loks.db", SCHEMA)
                leer = ablage.Datenbank(Path(t) / "leer.db", SCHEMA)
                try:
                    def objekte(d):
                        return {(r[0], r[1], " ".join((r[2] or "").split()))
                                for r in d.abfrage("SELECT type, name, sql FROM sqlite_master")}
                    if objekte(db) != objekte(leer) or db.zeile("PRAGMA quick_check")[0] != "ok":
                        raise ValueError("Die Lokliste hat einen unbekannten Aufbau oder ist beschädigt.")
                    zeilen = db.abfrage("SELECT * FROM lok")
                    for r in zeilen:
                        if lokformat.pruefen(_eintrag(r)["konfig"])["id"] != r["id"]:
                            raise ValueError("Ein Eintrag der Lokliste ist beschädigt.")
                        sha = r["bild"]
                        if sha and (not re.fullmatch(r"[0-9a-f]{64}", sha) or not (ordner / "bilder" / sha).is_file()
                                    or _sha(ordner / "bilder" / sha) != sha):
                            raise ValueError("Ein Bild der Lokliste fehlt oder ist beschädigt.")
                    return len(zeilen)
                finally:
                    db.schliessen()
                    leer.schliessen()
            except (OSError, sqlite3.Error, RuntimeError, KeyError, TypeError) as e:
                raise ValueError(f"Die Lokliste ist nicht lesbar: {str(e)[:120]}") from None

    def wiederherstellen(self, ordner: str | os.PathLike) -> None:
        """Den Inhalt durch eine Kopie von `sichern` ersetzen (ganz oder gar nicht) und alles melden."""
        ordner = Path(ordner)
        self.pruefen(ordner)
        with tempfile.TemporaryDirectory(dir=self.ordner) as t:
            shutil.copyfile(ordner / "loks.db", Path(t) / "loks.db")
            ablage.Datenbank(Path(t) / "loks.db", SCHEMA).schliessen()      # hebt ältere Stände an
            with self.db._sperre:
                vorher = {r[0] for r in self.db.abfrage("SELECT id FROM lok")}
                for bild in (ordner / "bilder").glob("*"):
                    if re.fullmatch(r"[0-9a-f]{64}", bild.name):
                        shutil.copyfile(bild, self.bilder / bild.name)
                neu = sqlite3.connect(Path(t) / "loks.db")
                try:
                    neu.backup(self.db.verbindung)
                finally:
                    neu.close()
                nachher = {r[0] for r in self.db.abfrage("SELECT id FROM lok")}
                behalten = {r[0] for r in self.db.abfrage("SELECT bild FROM lok WHERE bild IS NOT NULL")}
                for bild in self.bilder.iterdir():
                    if bild.name not in behalten:
                        bild.unlink()
        for lid in vorher | nachher:
            self._melden(lid)
