"""Datenbank, Dateiablage und die Akten des Betriebswerks."""
from __future__ import annotations

import datetime as dt
import hashlib
import os
import re
from pathlib import Path

from gemeinsam import ablage, lokformat
from gemeinsam.web import Fehler
from hub.loks import Veraltet

from . import wartung

ARTEN = ("lok", "triebzug", "steuerwagen", "personenwagen", "gueterwagen", "sonstiges")
DOKUMENTTYPEN = ("anleitung", "decoder", "ersatzteilblatt", "rechnung", "foto", "sonstiges")
INLINE = ("application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif")

# Name, Adresse, Funktionen, Bild, Laufzeit und Papierkorb stehen in der Lokliste des Hubs (kontext.loks).
# `fahrzeug` ist die Akte zur selben id; `letzter_name` benennt sie, falls die Lok dort verschwindet.
SCHEMA = ["""
CREATE TABLE fahrzeug(id TEXT PRIMARY KEY, art TEXT NOT NULL, letzter_name TEXT NOT NULL,
  hersteller TEXT, artikelnr TEXT, baureihe TEXT, betriebsnummer TEXT, bahngesellschaft TEXT, epoche TEXT,
  standort TEXT, gekauft_am TEXT, preis TEXT, haendler TEXT, zustand TEXT, notizen TEXT,
  dec_hersteller TEXT, dec_typ TEXT, dec_firmware TEXT, dec_schnittstelle TEXT, dec_notizen TEXT,
  angelegt TEXT NOT NULL, geaendert TEXT NOT NULL);
CREATE TABLE dokument(id INTEGER PRIMARY KEY AUTOINCREMENT, sha TEXT NOT NULL UNIQUE, titel TEXT NOT NULL,
  typ TEXT NOT NULL, dateiname TEXT NOT NULL, mime TEXT NOT NULL, groesse INTEGER NOT NULL, seiten INTEGER,
  text_status TEXT NOT NULL, text_meldung TEXT NOT NULL DEFAULT '', angelegt TEXT NOT NULL);
CREATE TABLE dokument_seite(dokument_id INTEGER NOT NULL REFERENCES dokument ON DELETE CASCADE,
  seite INTEGER NOT NULL, text TEXT NOT NULL, klein TEXT NOT NULL, PRIMARY KEY(dokument_id, seite));
CREATE TABLE verknuepfung(dokument_id INTEGER NOT NULL REFERENCES dokument ON DELETE CASCADE,
  fahrzeug_id TEXT NOT NULL REFERENCES fahrzeug ON DELETE CASCADE, PRIMARY KEY(dokument_id, fahrzeug_id));
CREATE TABLE teil(id INTEGER PRIMARY KEY AUTOINCREMENT, bezeichnung TEXT NOT NULL, artikelnr TEXT, lieferant TEXT,
  link TEXT, bestand INTEGER, mindestbestand INTEGER, notiz TEXT);
CREATE TABLE teil_fahrzeug(teil_id INTEGER NOT NULL REFERENCES teil ON DELETE CASCADE,
  fahrzeug_id TEXT NOT NULL REFERENCES fahrzeug ON DELETE CASCADE, PRIMARY KEY(teil_id, fahrzeug_id));
CREATE TABLE aufgabe(id INTEGER PRIMARY KEY AUTOINCREMENT,
  fahrzeug_id TEXT NOT NULL REFERENCES fahrzeug ON DELETE CASCADE, titel TEXT NOT NULL,
  intervall_tage INTEGER, intervall_stunden REAL, zuletzt_datum TEXT, zuletzt_stunden REAL);
CREATE TABLE wartung_log(id INTEGER PRIMARY KEY AUTOINCREMENT,
  fahrzeug_id TEXT NOT NULL REFERENCES fahrzeug ON DELETE CASCADE,
  aufgabe_id INTEGER REFERENCES aufgabe ON DELETE SET NULL, titel TEXT NOT NULL, datum TEXT NOT NULL,
  stunden REAL, notiz TEXT);
CREATE TABLE umbau(id INTEGER PRIMARY KEY AUTOINCREMENT,
  fahrzeug_id TEXT NOT NULL REFERENCES fahrzeug ON DELETE CASCADE, datum TEXT, titel TEXT NOT NULL, text TEXT);
CREATE TABLE umbau_dokument(umbau_id INTEGER NOT NULL REFERENCES umbau ON DELETE CASCADE,
  dokument_id INTEGER NOT NULL REFERENCES dokument ON DELETE CASCADE, PRIMARY KEY(umbau_id, dokument_id));
CREATE TABLE umbau_teil(umbau_id INTEGER NOT NULL REFERENCES umbau ON DELETE CASCADE,
  teil_id INTEGER NOT NULL REFERENCES teil ON DELETE CASCADE, anzahl INTEGER NOT NULL, PRIMARY KEY(umbau_id, teil_id));
CREATE TABLE cv(fahrzeug_id TEXT NOT NULL REFERENCES fahrzeug ON DELETE CASCADE, nummer INTEGER NOT NULL,
  wert INTEGER, notiz TEXT, datum TEXT, PRIMARY KEY(fahrzeug_id, nummer));
"""]


# ---------------------------------------------------------------- Werte prüfen (leer = None)

def text(hoechstens=200, pflicht=False):
    def pruefen(w, name):
        if w is None:
            w = ""
        if not isinstance(w, str):
            raise Fehler(400, f"„{name}“ muss ein Text sein.")
        w = re.sub(r"[\x00-\x08\x0b-\x1f\x7f\ud800-\udfff]", "", w.replace("\r\n", "\n"))
        if len(w) > hoechstens:
            raise Fehler(400, f"„{name}“ ist zu lang (höchstens {hoechstens} Zeichen).")
        if not w.strip():
            if pflicht:
                raise Fehler(400, f"„{name}“ darf nicht leer sein.")
            return None
        return w
    return pruefen


def datum(w, name):
    if w in (None, ""):
        return None
    try:
        if not isinstance(w, str) or not re.fullmatch(r"\d{4}-\d\d-\d\d", w):
            raise ValueError
        dt.date.fromisoformat(w)
    except ValueError:
        raise Fehler(400, f"„{name}“ ist kein Datum.") from None
    return w


def zahl(von, bis, ganz=False, pflicht=False):
    def pruefen(w, name):
        if w is None or w == "":
            if pflicht:
                raise Fehler(400, f"„{name}“ fehlt.")
            return None
        if type(w) not in ((int,) if ganz else (int, float)) or not von <= w <= bis:
            raise Fehler(400, f"„{name}“ muss eine {'ganze ' if ganz else ''}Zahl von {von} bis {bis} sein.")
        return w if ganz else float(w)
    return pruefen


def einer(erlaubt):
    def pruefen(w, name):
        if w not in erlaubt:
            raise Fehler(400, f"„{name}“ ist unbekannt.")
        return w
    return pruefen


def link(w, name):
    w = text(500)(w, name)
    if w and not re.match(r"https?://", w, re.IGNORECASE):
        raise Fehler(400, "Ein Link muss mit http:// oder https:// beginnen.")
    return w


FAHRZEUG = {"art": einer(ARTEN), "gekauft_am": datum,
            **{k: text() for k in ("hersteller", "artikelnr", "baureihe", "betriebsnummer", "bahngesellschaft",
                                   "epoche", "standort", "preis", "haendler", "zustand", "dec_hersteller",
                                   "dec_typ", "dec_firmware", "dec_schnittstelle")},
            "notizen": text(20000), "dec_notizen": text(20000)}
KONFIGFELDER = ("name", "protokoll", "adresse", "mfx_uid", "vmax")
START = {"start_stunden": zahl(0, 1e6)}
AKTENSPALTEN = tuple(k for k in FAHRZEUG if k != "art")
TEIL = {"bezeichnung": text(200, True), "artikelnr": text(), "lieferant": text(), "link": link,
        "bestand": zahl(0, 100000, True), "mindestbestand": zahl(0, 100000, True), "notiz": text(5000)}
AUFGABE = {"titel": text(120, True), "intervall_tage": zahl(1, 36500, True), "intervall_stunden": zahl(0.1, 100000),
           "zuletzt_datum": datum, "zuletzt_stunden": zahl(0, 1e6)}
UMBAU = {"titel": text(200, True), "datum": datum, "text": text(20000)}
DOKUMENT = {"titel": text(200, True), "typ": einer(DOKUMENTTYPEN)}
CV = {"wert": zahl(0, 65535, True), "notiz": text(2000), "datum": datum}


def pruefe_felder(regeln: dict, daten: dict) -> dict:
    """Nur bekannte Felder, jedes geprüft."""
    if not isinstance(daten, dict) or any(k not in regeln for k in daten):
        raise Fehler(400, "Unbekannte Felder.")
    return {k: regeln[k](w, k) for k, w in daten.items()}


def konflikt(felder: dict):
    f = Fehler(409, "Inzwischen woanders geändert.")
    f.felder = felder
    return f


def vergleichen(regeln: dict, jetzt: dict, alt: dict, neu: dict) -> dict:
    """Feldweises Vergleichen-und-Setzen → die zu schreibenden Werte, sonst Konflikt mit den heutigen Werten."""
    if not isinstance(alt, dict):
        raise Fehler(400, "Die bisherigen Werte fehlen.")
    neu = pruefe_felder(regeln, neu)
    streit, setzen = {}, {}
    for k, w in neu.items():
        if k not in alt:
            raise Fehler(400, f"Der bisherige Wert von „{k}“ fehlt.")
        if jetzt[k] == w:
            continue
        if jetzt[k] != regeln[k](alt[k], k):
            streit[k] = jetzt[k]
        setzen[k] = w
    if streit:
        raise konflikt(streit)
    return setzen


def stunden(eintrag: dict) -> float | None:
    """Betriebsstunden aus der Lokliste; ohne Startwert und ohne gezählte Fahrzeit unbekannt (nicht 0)."""
    if eintrag.get("laufzeit_start_s") is None and not eintrag["laufzeit_s"]:
        return None
    return round(eintrag["laufzeit_s"] / 3600, 2)


def start_stunden(eintrag: dict) -> float | None:
    s = eintrag.get("laufzeit_start_s")
    return None if s is None else round(s / 3600, 2)


def jetzt_iso() -> str:
    return dt.datetime.now().isoformat(timespec="seconds")


def sha_datei(pfad: Path) -> str:
    h = hashlib.sha256()
    with open(pfad, "rb") as f:
        while stueck := f.read(1 << 16):
            h.update(stueck)
    return h.hexdigest()


def mime_von(pfad: Path) -> str:
    """Die Art nach dem Inhalt, nicht nach dem Namen."""
    with open(pfad, "rb") as f:
        k = f.read(16)
    if k.startswith(b"%PDF-"):
        return "application/pdf"
    if k.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if k.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if k.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if k[:4] == b"RIFF" and k[8:12] == b"WEBP":
        return "image/webp"
    return "application/octet-stream"


class Werk:
    """Die Akten und Dateien. Dateien werden nur unter der eigenen Datenbanksperre angelegt und entfernt.

    Reihenfolge der Sperren: erst die eigene, dann die der Lokliste. Geschrieben wird in die Lokliste
    nie innerhalb einer eigenen Transaktion, denn dort laufen Beobachter.
    """

    def __init__(self, ordner: str | os.PathLike, loks):
        self.ordner, self.loks = Path(ordner), loks
        self.dateien = self.ordner / "dateien"
        self.zwischen = self.ordner / "tmp"
        for p in (self.dateien, self.zwischen):
            p.mkdir(parents=True, exist_ok=True)
        self.db = ablage.Datenbank(self.ordner / "betriebswerk.db", SCHEMA)
        self.erkennung = None
        self.melden = lambda: None
        self._abmelden = loks.beobachten(self._lok_geaendert)

    def schliessen(self) -> None:
        self._abmelden()
        if self.erkennung and not self.erkennung.beenden():
            return                              # der Arbeiter schreibt vielleicht noch: Datenbank offen lassen
        self.db.schliessen()

    def geaendert(self) -> None:
        self.melden()

    def _lok_geaendert(self, meldung: dict) -> None:
        eintrag = meldung.get("eintrag")
        if eintrag:
            with self.db.transaktion() as v:
                v.execute("UPDATE fahrzeug SET letzter_name=? WHERE id=?", (eintrag["konfig"]["name"], meldung["id"]))
        self.geaendert()

    def datei(self, sha: str) -> Path:
        return self.dateien / sha

    def ablegen(self, quelle: Path, sha: str) -> None:
        """Innerhalb einer Transaktion rufen: die Datei unter ihrer Prüfsumme ablegen."""
        ziel = self.datei(sha)
        if ziel.exists():
            quelle.unlink()
        else:
            os.replace(quelle, ziel)

    def aufraeumen(self, v, *shas) -> None:
        """Dateien entfernen, zu denen es kein Dokument mehr gibt."""
        for sha in shas:
            if sha and not v.execute("SELECT 1 FROM dokument WHERE sha=?", (sha,)).fetchone():
                self.datei(sha).unlink(missing_ok=True)

    # ------------------------------------------------------------ Lokliste und Akte

    def eintrag(self, fid: str) -> dict:
        e = self.loks.lies(fid)
        if e is None:
            raise Fehler(404, "Dieses Fahrzeug gibt es nicht.")
        return e

    def akte_zeile(self, v, fid: str) -> dict:
        """Die Aktenfelder; ohne Akte sind alle leer."""
        r = v.execute("SELECT * FROM fahrzeug WHERE id=?", (fid,)).fetchone()
        if r:
            return dict(r)
        k = self.eintrag(fid)["konfig"]
        return {**dict.fromkeys(AKTENSPALTEN), "id": fid, "art": "lok" if k["protokoll"] else "sonstiges",
                "geaendert": None}

    def akte_anlegen(self, v, fid: str, art: str | None = None) -> str:
        """Vor dem ersten Schreiben an der Akte: ihre Zeile anlegen → fid."""
        e = self.eintrag(fid)
        jetzt = jetzt_iso()
        v.execute("INSERT OR IGNORE INTO fahrzeug(id, art, letzter_name, angelegt, geaendert) VALUES (?,?,?,?,?)",
                  (fid, art or self.akte_zeile(v, fid)["art"], e["konfig"]["name"], jetzt, jetzt))
        return fid

    def neu(self, name: str, art: str) -> str:
        einer(ARTEN)(art, "art")
        try:
            konfig = lokformat.neu(name)
        except ValueError as e:
            raise Fehler(400, str(e)) from None
        self.loks.schreibe(konfig, None)
        with self.db.transaktion() as v:
            self.akte_anlegen(v, konfig["id"], art)
        return konfig["id"]

    def konfig_aendern(self, fid: str, wandeln) -> None:
        """`wandeln(konfig) -> konfig` auf den jetzigen Stand anwenden; kam jemand dazwischen, noch einmal."""
        for _ in range(8):
            e = self.eintrag(fid)
            if e["geloescht"]:
                raise Fehler(409, "Die Akte liegt im Papierkorb. Erst wiederherstellen.")
            try:
                ziel = lokformat.pruefen(wandeln(e["konfig"]))
            except ValueError as x:
                raise Fehler(400, str(x)) from None
            if ziel == e["konfig"]:
                return
            try:
                self.loks.schreibe(ziel, e["stand"])
                return
            except Veraltet:
                continue
        raise Fehler(409, "Die Lok wird gerade laufend geändert. Bitte noch einmal.")

    def aendern(self, fid: str, alt: dict, neu: dict) -> None:
        if not isinstance(alt, dict) or not isinstance(neu, dict):
            raise Fehler(400, "Erwartet werden „alt“ und „neu“.")
        self.eintrag(fid)
        konfig_neu = {k: (None if w == "" else w) for k, w in neu.items() if k in KONFIGFELDER}
        start = {k: w for k, w in neu.items() if k in START}
        rest = {k: w for k, w in neu.items() if k not in KONFIGFELDER and k not in START}
        pruefe_felder(FAHRZEUG, rest)
        if konfig_neu:
            def wandeln(konfig):
                ziel = lokformat.pruefen({**konfig, **konfig_neu})
                streit = {k: konfig[k] for k in konfig_neu
                          if konfig[k] != ziel[k] and konfig[k] != (None if alt.get(k) == "" else alt.get(k))}
                if streit:
                    raise konflikt(streit)
                return ziel
            self.konfig_aendern(fid, wandeln)
        if start:
            jetzt = start_stunden(self.eintrag(fid))
            setzen = vergleichen(START, {"start_stunden": jetzt}, alt, start)
            if setzen:
                h = setzen["start_stunden"]
                self.loks.laufzeit_start(fid, None if h is None else h * 3600)
        if rest:
            with self.db.transaktion() as v:
                setzen = vergleichen(FAHRZEUG, self.akte_zeile(v, fid), alt, rest)
                if setzen:
                    self.akte_anlegen(v, fid)
                    v.execute(f"UPDATE fahrzeug SET {', '.join(k + '=?' for k in setzen)}, geaendert=? WHERE id=?",
                              (*setzen.values(), jetzt_iso(), fid))

    def funktionen_aendern(self, fid: str, aenderungen: list) -> None:
        """`[{nr, alt: Funktion|None, neu: Funktion|None}]`, alles oder nichts."""
        if not isinstance(aenderungen, list) or not aenderungen:
            raise Fehler(400, "Keine Änderungen angegeben.")

        def normal(f, nr):
            if f is None:
                return None
            g = lokformat.pruefen({"id": "0" * 32, "name": "x", "funktionen": [f]})["funktionen"][0]
            if g["nr"] != nr:
                raise ValueError("Die Funktionsnummer passt nicht.")
            return g

        def wandeln(konfig):
            jetzt = {f["nr"]: f for f in konfig["funktionen"]}
            streit = {}
            for a in aenderungen:
                if not isinstance(a, dict) or type(a.get("nr")) is not int:
                    raise ValueError("Jede Änderung braucht eine Funktionsnummer.")
                nr = a["nr"]
                alt, neu = normal(a.get("alt"), nr), normal(a.get("neu"), nr)
                if jetzt.get(nr) == neu:
                    continue
                if jetzt.get(nr) != alt:
                    streit[f"f{nr}"] = jetzt.get(nr)
                elif neu is None:
                    jetzt.pop(nr, None)
                else:
                    jetzt[nr] = neu
            if streit:
                raise konflikt(streit)
            return {**konfig, "funktionen": list(jetzt.values())}

        self.konfig_aendern(fid, wandeln)

    def aufgaben(self, v, eintrag: dict) -> list[dict]:
        h = stunden(eintrag)
        liste = [dict(a) for a in v.execute("SELECT * FROM aufgabe WHERE fahrzeug_id=? ORDER BY titel",
                                            (eintrag["konfig"]["id"],))]
        for a in liste:
            a.update(wartung.bewerten(a, h))
        return liste

    def kurz(self, v, e: dict) -> dict:
        """Eine Zeile der Fahrzeugliste."""
        k = e["konfig"]
        akte = self.akte_zeile(v, k["id"])
        zustaende = [a["status"] for a in self.aufgaben(v, e)]
        return {"id": k["id"], "art": akte["art"], "name": k["name"], "protokoll": k["protokoll"],
                "adresse": k["adresse"], "bild": e["bild"],
                **{s: akte[s] for s in ("artikelnr", "hersteller", "baureihe", "betriebsnummer", "bahngesellschaft",
                                        "standort")},
                "geaendert": max(e["geaendert"], akte["geaendert"] or ""),
                "geloescht_am": e["geaendert"] if e["geloescht"] else None,
                "wartung": "faellig" if "faellig" in zustaende else "bald" if "bald" in zustaende else None}

    def liste(self) -> list[dict]:
        with self.db.transaktion() as v:
            return [self.kurz(v, e) for e in self.loks.alle(papierkorb=True)]

    def akte(self, fid: str) -> dict:
        with self.db.transaktion() as v:
            e = self.eintrag(fid)
            a = self.akte_zeile(v, fid)
            a["konfig"] = e["konfig"]
            a["titelbild"] = e["bild"]
            a["geloescht_am"] = e["geaendert"] if e["geloescht"] else None
            a["stunden"] = stunden(e)
            a["start_stunden"] = start_stunden(e)
            a["laufzeit_stunden"] = round((e["laufzeit_s"] - (e.get("laufzeit_start_s") or 0)) / 3600, 2)
            a["aufgaben"] = self.aufgaben(v, e)

            def alle(sql):
                return [dict(x) for x in v.execute(sql, (fid,))]

            a["dokumente"] = self.dokumente(v, "WHERE d.id IN (SELECT dokument_id FROM verknuepfung WHERE fahrzeug_id=?)",
                                            (fid,))
            a["teile"] = self.teile(v, "WHERE id IN (SELECT teil_id FROM teil_fahrzeug WHERE fahrzeug_id=?)", (fid,))
            a["log"] = alle("SELECT * FROM wartung_log WHERE fahrzeug_id=? ORDER BY datum DESC, id DESC")
            a["cvs"] = alle("SELECT nummer, wert, notiz, datum FROM cv WHERE fahrzeug_id=? ORDER BY nummer")
            a["umbauten"] = alle("SELECT * FROM umbau WHERE fahrzeug_id=? ORDER BY datum DESC, id DESC")
            for u in a["umbauten"]:
                u["dokumente"] = self.dokumente(
                    v, "WHERE d.id IN (SELECT dokument_id FROM umbau_dokument WHERE umbau_id=?)", (u["id"],))
                u["teile"] = [dict(x) for x in v.execute(
                    "SELECT t.id, t.bezeichnung, u.anzahl FROM umbau_teil u JOIN teil t ON t.id=u.teil_id "
                    "WHERE u.umbau_id=? ORDER BY t.bezeichnung", (u["id"],))]
            return a

    def endgueltig_loeschen(self, fid: str) -> None:
        """Lok und Akte; die Dokumente bleiben in der Ablage."""
        try:
            self.loks.endgueltig(fid)
        except KeyError:
            raise Fehler(404, "Dieses Fahrzeug gibt es nicht.") from None
        except ValueError as e:
            raise Fehler(409, str(e)) from None
        with self.db.transaktion() as v:
            v.execute("DELETE FROM fahrzeug WHERE id=?", (fid,))

    def verwaist(self) -> list[dict]:
        """Akten, deren Lok es in der Lokliste nicht mehr gibt. Leere werden dabei entfernt."""
        inhalt = " UNION ALL ".join(f"SELECT 1 FROM {t} WHERE fahrzeug_id=:id" for t in (
            "aufgabe", "wartung_log", "umbau", "cv", "verknuepfung", "teil_fahrzeug"))
        with self.db.transaktion() as v:
            da = {e["konfig"]["id"] for e in self.loks.alle(papierkorb=True)}
            liste = []
            for r in v.execute("SELECT * FROM fahrzeug ORDER BY letzter_name").fetchall():
                if r["id"] in da:
                    continue
                if any(r[s] for s in AKTENSPALTEN) or v.execute(inhalt, {"id": r["id"]}).fetchone():
                    liste.append({"id": r["id"], "name": r["letzter_name"], "artikelnr": r["artikelnr"]})
                else:
                    v.execute("DELETE FROM fahrzeug WHERE id=?", (r["id"],))
            return liste

    def verwaist_anlegen(self, fid: str) -> None:
        """Die Lok zu einer verwaisten Akte unter derselben id neu in die Lokliste schreiben."""
        r = self.db.zeile("SELECT letzter_name FROM fahrzeug WHERE id=?", (fid,))
        if not r or self.loks.lies(fid):
            raise Fehler(404, "Diese verwaiste Akte gibt es nicht.")
        self.loks.schreibe(lokformat.pruefen({"id": fid, "name": r["letzter_name"]}), None)

    def verwaist_loeschen(self, fid: str) -> None:
        with self.db.transaktion() as v:
            if self.loks.lies(fid) or not v.execute("DELETE FROM fahrzeug WHERE id=?", (fid,)).rowcount:
                raise Fehler(404, "Diese verwaiste Akte gibt es nicht.")

    # ------------------------------------------------------------ Dokumente und Teile

    def namen(self, v, fids) -> list[dict]:
        liste = []
        for fid in fids:
            e = self.loks.lies(fid)
            if e:
                liste.append({"id": fid, "name": e["konfig"]["name"]})
            else:
                r = v.execute("SELECT letzter_name FROM fahrzeug WHERE id=?", (fid,)).fetchone()
                liste.append({"id": fid, "name": r[0] + " (verwaist)", "verwaist": True})
        return liste

    def dokumente(self, v, wo="", werte=()) -> list[dict]:
        liste = [dict(d) for d in v.execute(f"SELECT d.* FROM dokument d {wo} ORDER BY d.titel COLLATE NOCASE", werte)]
        for d in liste:
            d["fahrzeuge"] = self.namen(v, [r[0] for r in v.execute(
                "SELECT fahrzeug_id FROM verknuepfung WHERE dokument_id=?", (d["id"],))])
            d["in_umbauten"] = v.execute("SELECT count(*) FROM umbau_dokument WHERE dokument_id=?",
                                         (d["id"],)).fetchone()[0]
        return liste

    def teile(self, v, wo="", werte=()) -> list[dict]:
        liste = [dict(t) for t in v.execute(f"SELECT * FROM teil {wo} ORDER BY bezeichnung COLLATE NOCASE", werte)]
        for t in liste:
            t["fahrzeuge"] = self.namen(v, [r[0] for r in v.execute(
                "SELECT fahrzeug_id FROM teil_fahrzeug WHERE teil_id=?", (t["id"],))])
        return liste

    def dokument_aufnehmen(self, quelle: Path, dateiname: str, typ: str, fahrzeug: str | None) -> tuple[int, bool]:
        """Hochgeladene Datei aufnehmen → (id, war schon da)."""
        sha, groesse, mime = sha_datei(quelle), quelle.stat().st_size, mime_von(quelle)
        dateiname = text(200)(Path(dateiname.replace("\\", "/")).name, "name") or "Datei"
        typ = typ or ("foto" if mime.startswith("image/") else "sonstiges")
        einer(DOKUMENTTYPEN)(typ, "typ")
        status = "nicht_noetig"
        if mime == "application/pdf":
            status = self.erkennung.status_neu if self.erkennung else "ohne"
        with self.db.transaktion() as v:
            if fahrzeug:
                self.akte_anlegen(v, fahrzeug)
            alt = v.execute("SELECT id FROM dokument WHERE sha=?", (sha,)).fetchone()
            self.ablegen(quelle, sha)
            if alt:
                did = alt["id"]
            else:
                titel = (Path(dateiname).stem or dateiname)[:200]
                did = v.execute(
                    "INSERT INTO dokument(sha,titel,typ,dateiname,mime,groesse,text_status,angelegt) "
                    "VALUES (?,?,?,?,?,?,?,?)",
                    (sha, titel, typ, dateiname, mime, groesse, status, jetzt_iso())).lastrowid
            if fahrzeug:
                v.execute("INSERT OR IGNORE INTO verknuepfung VALUES (?,?)", (did, fahrzeug))
        if self.erkennung:
            self.erkennung.wecken()
        return did, bool(alt)
