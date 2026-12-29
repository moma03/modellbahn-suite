"""Die HTTP-Schnittstelle des Betriebswerks. Adressen ohne Vorsatz: der Hub hängt sie unter /betriebswerk/ ein."""
from __future__ import annotations

import csv
import functools
import io
import json
import re
import shutil
import uuid
from pathlib import Path

from gemeinsam import web
from hub.loks import bildtyp

from . import daten
from .daten import Werk, pruefe_felder
from .erkennung import Erkennung
from .funktionen_lesen import vorschlaege

MAX_UPLOAD = 100 << 20
MAX_BILD = 3 << 20
ARTNAMEN = {"lok": "Lok", "triebzug": "Triebzug", "steuerwagen": "Steuerwagen", "personenwagen": "Personenwagen",
            "gueterwagen": "Güterwagen", "sonstiges": "Sonstiges"}


def bauen(werk: Werk) -> tuple[web.App, web.Verteiler]:
    """Die App samt Ereignisverteiler zu einem Werk, dessen Texterkennung schon gesetzt ist."""
    app = web.App("betriebswerk", "Betriebswerk", statisch=Path(__file__).parent / "web")
    strom = web.Verteiler(lambda: ("geaendert", {}))
    werk.melden = lambda: strom.senden("geaendert", {})
    db = werk.db

    def route(methode, muster):
        """Wie app.route; Konflikte bekommen die heutigen Werte mit, nach Schreibendem wird gemeldet."""
        def merken(funktion):
            @functools.wraps(funktion)
            def aufruf(a):
                try:
                    ergebnis = funktion(a)
                except web.Fehler as f:
                    if hasattr(f, "felder"):
                        return web.Antwort(409, {"fehler": f.text, "felder": f.felder})
                    raise
                if methode != "GET":
                    werk.geaendert()
                return ergebnis
            app.route(methode, muster)(aufruf)
            return funktion
        return merken

    def koerper(a) -> dict:
        d = a.json()
        if not isinstance(d, dict):
            raise web.Fehler(400, "Erwartet wird ein Objekt.")
        return d

    def nummer(a, teil="id") -> int:
        if not re.fullmatch(r"\d{1,12}", a.teile[teil]):
            raise web.Fehler(404, "Das gibt es nicht.")
        return int(a.teile[teil])

    def zeile(v, tabelle, nr):
        r = v.execute(f"SELECT * FROM {tabelle} WHERE id=?", (nr,)).fetchone()
        if not r:
            raise web.Fehler(404, "Diesen Eintrag gibt es nicht mehr.")
        return r

    def einfuegen(v, tabelle, werte: dict) -> int:
        return v.execute(f"INSERT INTO {tabelle}({','.join(werte)}) VALUES ({','.join('?' * len(werte))})",
                         tuple(werte.values())).lastrowid

    def vergleichen_setzen(a, tabelle, regeln):
        d = koerper(a)
        nr = nummer(a)
        with db.transaktion() as v:
            setzen = daten.vergleichen(regeln, dict(zeile(v, tabelle, nr)), d.get("alt"), d.get("neu"))
            if setzen:
                v.execute(f"UPDATE {tabelle} SET {', '.join(k + '=?' for k in setzen)} WHERE id=?",
                          (*setzen.values(), nr))

    def loeschen(a, tabelle):
        with db.transaktion() as v:
            v.execute(f"DELETE FROM {tabelle} WHERE id=?", (nummer(a),))

    def upload(a, grenze) -> Path:
        if a.laenge == 0:
            raise web.Fehler(400, "Die Datei ist leer.")
        if a.laenge > grenze:
            raise web.Fehler(413, f"Die Datei ist zu groß (höchstens {grenze >> 20} MB).")
        ziel = werk.zwischen / f"upload-{uuid.uuid4().hex}"
        a.speichern(ziel, grenze)
        return ziel

    # ------------------------------------------------------------ Fahrzeuge

    route("GET", "/api/ereignisse")(lambda a: strom)

    @route("GET", "/api/fahrzeuge")
    def fahrzeuge(a):
        return {"fahrzeuge": werk.liste()}

    @route("POST", "/api/fahrzeuge")
    def fahrzeug_neu(a):
        d = koerper(a)
        return {"id": werk.neu(d.get("name"), d.get("art", "lok"))}

    @route("GET", "/api/fahrzeuge/<id>")
    def fahrzeug(a):
        return werk.akte(a.teile["id"])

    @route("PUT", "/api/fahrzeuge/<id>")
    def fahrzeug_aendern(a):
        d = koerper(a)
        werk.aendern(a.teile["id"], d.get("alt"), d.get("neu"))

    def in_loks(funktion, fid, *werte):
        try:
            funktion(fid, *werte)
        except KeyError:
            raise web.Fehler(404, "Dieses Fahrzeug gibt es nicht.") from None

    @route("DELETE", "/api/fahrzeuge/<id>")
    def fahrzeug_weg(a):
        if a.query.get("endgueltig") == "1":
            werk.endgueltig_loeschen(a.teile["id"])
        else:
            in_loks(werk.loks.loesche, a.teile["id"])

    @route("POST", "/api/fahrzeuge/<id>/wiederherstellen")
    def fahrzeug_zurueck(a):
        in_loks(werk.loks.hole_zurueck, a.teile["id"])

    @route("PUT", "/api/fahrzeuge/<id>/funktionen")
    def funktionen(a):
        werk.funktionen_aendern(a.teile["id"], koerper(a).get("aenderungen"))

    @route("PUT", "/api/fahrzeuge/<id>/bild")
    def bild_setzen(a):
        fid = a.teile["id"]
        werk.eintrag(fid)
        neu = upload(a, MAX_BILD)
        try:
            if bildtyp(neu) != "image/jpeg":
                raise web.Fehler(415, "Als Titelbild wird nur JPEG angenommen.")
            in_loks(werk.loks.bild_setzen, fid, neu, "image/jpeg")
        finally:
            neu.unlink(missing_ok=True)
        return {"bild": werk.eintrag(fid)["bild"]}

    @route("DELETE", "/api/fahrzeuge/<id>/bild")
    def bild_weg(a):
        in_loks(werk.loks.bild_setzen, a.teile["id"], None)

    @route("GET", "/api/bild/<id>")
    def bild(a):
        pfad = werk.loks.bild(a.teile["id"])
        if not pfad:
            raise web.Fehler(404, "Kein Bild.")
        return web.Datei(pfad, bildtyp(pfad) or "application/octet-stream")

    @route("GET", "/api/verwaist")
    def verwaist(a):
        return {"akten": werk.verwaist()}

    @route("POST", "/api/verwaist/<id>")
    def verwaist_anlegen(a):
        werk.verwaist_anlegen(a.teile["id"])

    @route("DELETE", "/api/verwaist/<id>")
    def verwaist_loeschen(a):
        werk.verwaist_loeschen(a.teile["id"])

    # ------------------------------------------------------------ Dokumente

    @route("GET", "/api/dokumente")
    def dokumente(a):
        with db.transaktion() as v:
            return {"dokumente": werk.dokumente(v), "texterkennung": bool(werk.erkennung.programm)}

    @route("POST", "/api/dokumente")
    def dokument_neu(a):
        neu = upload(a, MAX_UPLOAD)
        try:
            did, schon_da = werk.dokument_aufnehmen(neu, a.query.get("name", ""), a.query.get("typ", ""),
                                                    a.query.get("fahrzeug") or None)
        finally:
            neu.unlink(missing_ok=True)
        return {"id": did, "schon_da": schon_da}

    @route("PUT", "/api/dokumente/<id>")
    def dokument_aendern(a):
        vergleichen_setzen(a, "dokument", daten.DOKUMENT)

    @route("DELETE", "/api/dokumente/<id>")
    def dokument_weg(a):
        with db.transaktion() as v:
            d = zeile(v, "dokument", nummer(a))
            if v.execute("SELECT 1 FROM verknuepfung WHERE dokument_id=? UNION ALL "
                         "SELECT 1 FROM umbau_dokument WHERE dokument_id=?", (d["id"], d["id"])).fetchone():
                raise web.Fehler(409, "Das Dokument hängt noch an einem Fahrzeug oder Umbau. Erst dort lösen.")
            v.execute("DELETE FROM dokument WHERE id=?", (d["id"],))
            werk.aufraeumen(v, d["sha"])

    @route("POST", "/api/dokumente/<id>/verknuepfen")
    def dokument_verknuepfen(a):
        d, nr = koerper(a), nummer(a)
        with db.transaktion() as v:
            zeile(v, "dokument", nr)
            fid = str(d.get("fahrzeug"))
            if d.get("an", True):
                werk.akte_anlegen(v, fid)
                v.execute("INSERT OR IGNORE INTO verknuepfung VALUES (?,?)", (nr, fid))
            else:
                v.execute("DELETE FROM verknuepfung WHERE dokument_id=? AND fahrzeug_id=?", (nr, fid))

    @route("POST", "/api/dokumente/<id>/erkennen")
    def erneut(a):
        with db.transaktion() as v:
            d = zeile(v, "dokument", nummer(a))
            if d["mime"] != "application/pdf" or not werk.erkennung.programm:
                raise web.Fehler(409, "Texterkennung ist für diese Datei nicht verfügbar.")
            if d["text_status"] != "laeuft":
                v.execute("UPDATE dokument SET text_status='wartet' WHERE id=?", (d["id"],))
        werk.erkennung.wecken()

    @route("GET", "/api/dokumente/<id>/datei")
    def dokument_datei(a):
        d = db.zeile("SELECT * FROM dokument WHERE id=?", (nummer(a),))
        if not d or not werk.datei(d["sha"]).is_file():
            raise web.Fehler(404, "Die Datei gibt es nicht.")
        mime = daten.mime_von(werk.datei(d["sha"]))
        name = d["dateiname"]
        if mime == "application/pdf" and not name.lower().endswith(".pdf"):
            name += ".pdf"
        return web.Datei(werk.datei(d["sha"]), mime, name, inline=mime in daten.INLINE)

    @route("GET", "/api/dokumente/<id>/funktionen")
    def funktionsvorschlaege(a):
        with db.transaktion() as v:
            d = zeile(v, "dokument", nummer(a))
            seiten = [""] * (d["seiten"] or 0)
            for r in v.execute("SELECT seite, text FROM dokument_seite WHERE dokument_id=?", (d["id"],)):
                seiten[r["seite"] - 1] = r["text"]
        return {"status": d["text_status"], "vorschlaege": vorschlaege(seiten)}

    # ------------------------------------------------------------ Ersatzteile

    @route("GET", "/api/teile")
    def teile(a):
        with db.transaktion() as v:
            return {"teile": werk.teile(v)}

    @route("POST", "/api/teile")
    def teil_neu(a):
        d = koerper(a)
        fid = d.pop("fahrzeug", None)
        werte = pruefe_felder(daten.TEIL, d)
        daten.TEIL["bezeichnung"](werte.get("bezeichnung"), "Bezeichnung")
        with db.transaktion() as v:
            nr = einfuegen(v, "teil", werte)
            if fid:
                v.execute("INSERT INTO teil_fahrzeug VALUES (?,?)", (nr, werk.akte_anlegen(v, str(fid))))
        return {"id": nr}

    @route("PUT", "/api/teile/<id>")
    def teil_aendern(a):
        vergleichen_setzen(a, "teil", daten.TEIL)

    @route("DELETE", "/api/teile/<id>")
    def teil_weg(a):
        loeschen(a, "teil")

    @route("POST", "/api/teile/<id>/fahrzeug")
    def teil_fahrzeug(a):
        d, nr = koerper(a), nummer(a)
        with db.transaktion() as v:
            zeile(v, "teil", nr)
            fid = str(d.get("fahrzeug"))
            if d.get("an", True):
                werk.akte_anlegen(v, fid)
                v.execute("INSERT OR IGNORE INTO teil_fahrzeug VALUES (?,?)", (nr, fid))
            else:
                v.execute("DELETE FROM teil_fahrzeug WHERE teil_id=? AND fahrzeug_id=?", (nr, fid))

    # ------------------------------------------------------------ Wartung

    @route("GET", "/api/wartung")
    def wartung_alle(a):
        offen = []
        with db.transaktion() as v:
            for e in werk.loks.alle():
                offen += [{**x, "fahrzeug": e["konfig"]["name"]} for x in werk.aufgaben(v, e)]
        offen.sort(key=lambda x: (-daten.wartung.RANG[x["status"]],
                                  x["rest_tage"] if x["rest_tage"] is not None else 10**9, x["fahrzeug"]))
        return {"aufgaben": offen}

    @route("POST", "/api/fahrzeuge/<id>/aufgaben")
    def aufgabe_neu(a):
        werte = pruefe_felder(daten.AUFGABE, koerper(a))
        daten.AUFGABE["titel"](werte.get("titel"), "Aufgabe")
        with db.transaktion() as v:
            werte["fahrzeug_id"] = werk.akte_anlegen(v, a.teile["id"])
            return {"id": einfuegen(v, "aufgabe", werte)}

    @route("PUT", "/api/aufgaben/<id>")
    def aufgabe_aendern(a):
        vergleichen_setzen(a, "aufgabe", daten.AUFGABE)

    @route("DELETE", "/api/aufgaben/<id>")
    def aufgabe_weg(a):
        loeschen(a, "aufgabe")

    @route("POST", "/api/aufgaben/<id>/erledigt")
    def erledigt(a):
        d = koerper(a)
        am = daten.datum(d.get("datum"), "Datum") or daten.jetzt_iso()[:10]
        notiz = daten.text(5000)(d.get("notiz"), "Notiz")
        with db.transaktion() as v:
            x = zeile(v, "aufgabe", nummer(a))
            h = daten.zahl(0, 1e6)(d.get("stunden"), "Stunden")
            if "stunden" not in d:
                e = werk.loks.lies(x["fahrzeug_id"])
                h = daten.stunden(e) if e else None
            einfuegen(v, "wartung_log", {"fahrzeug_id": x["fahrzeug_id"], "aufgabe_id": x["id"], "titel": x["titel"],
                                         "datum": am, "stunden": h, "notiz": notiz})
            # Ein nachgetragener älterer Eintrag setzt die Fälligkeit nicht zurück
            if not x["zuletzt_datum"] or am >= x["zuletzt_datum"]:
                v.execute("UPDATE aufgabe SET zuletzt_datum=?, zuletzt_stunden=? WHERE id=?", (am, h, x["id"]))

    @route("DELETE", "/api/wartungslog/<id>")
    def log_weg(a):
        loeschen(a, "wartung_log")

    # ------------------------------------------------------------ Umbauten und CVs

    def umbau_anhaenge(v, uid, d):
        if "dokumente" in d:
            v.execute("DELETE FROM umbau_dokument WHERE umbau_id=?", (uid,))
            for nr in d["dokumente"]:
                zeile(v, "dokument", nr)
                v.execute("INSERT OR IGNORE INTO umbau_dokument VALUES (?,?)", (uid, nr))
        if "teile" in d:
            v.execute("DELETE FROM umbau_teil WHERE umbau_id=?", (uid,))
            for t in d["teile"]:
                zeile(v, "teil", t["id"])
                anzahl = daten.zahl(1, 10000, True, True)(t.get("anzahl", 1), "Anzahl")
                v.execute("INSERT OR REPLACE INTO umbau_teil VALUES (?,?,?)", (uid, t["id"], anzahl))

    def anhaenge_pruefen(d):
        dok, teil = d.get("dokumente", []), d.get("teile", [])
        if not (isinstance(dok, list) and all(type(x) is int for x in dok) and isinstance(teil, list)
                and all(isinstance(t, dict) and type(t.get("id")) is int for t in teil)):
            raise web.Fehler(400, "Die Anhänge sind ungültig.")

    @route("POST", "/api/fahrzeuge/<id>/umbauten")
    def umbau_neu(a):
        d = koerper(a)
        anhaenge_pruefen(d)
        werte = pruefe_felder(daten.UMBAU, {k: w for k, w in d.items() if k in daten.UMBAU})
        daten.UMBAU["titel"](werte.get("titel"), "Titel")
        with db.transaktion() as v:
            werte["fahrzeug_id"] = werk.akte_anlegen(v, a.teile["id"])
            uid = einfuegen(v, "umbau", werte)
            umbau_anhaenge(v, uid, d)
        return {"id": uid}

    @route("PUT", "/api/umbauten/<id>")
    def umbau_aendern(a):
        vergleichen_setzen(a, "umbau", daten.UMBAU)

    @route("PUT", "/api/umbauten/<id>/anhaenge")
    def umbau_anhang(a):
        d, nr = koerper(a), nummer(a)
        anhaenge_pruefen(d)
        with db.transaktion() as v:
            zeile(v, "umbau", nr)
            umbau_anhaenge(v, nr, d)

    @route("DELETE", "/api/umbauten/<id>")
    def umbau_weg(a):
        loeschen(a, "umbau")

    @route("PUT", "/api/fahrzeuge/<id>/cv/<nr>")
    def cv_setzen(a):
        """`{alt: {wert,notiz,datum}|null, neu: …|null}` – neu = null löscht."""
        d, nr = koerper(a), nummer(a, "nr")
        if not 1 <= nr <= 65535:
            raise web.Fehler(400, "Die CV-Nummer muss zwischen 1 und 65535 liegen.")

        def normal(x):
            if x is None:
                return None
            werte = pruefe_felder(daten.CV, x)
            return {k: werte.get(k) for k in daten.CV}

        alt, neu = normal(d.get("alt")), normal(d.get("neu"))
        with db.transaktion() as v:
            fid = werk.akte_anlegen(v, a.teile["id"])
            r = v.execute("SELECT wert, notiz, datum FROM cv WHERE fahrzeug_id=? AND nummer=?", (fid, nr)).fetchone()
            jetzt = dict(r) if r else None
            if jetzt == neu:
                return
            if jetzt != alt:
                raise daten.konflikt({f"cv{nr}": jetzt})
            if neu is None:
                v.execute("DELETE FROM cv WHERE fahrzeug_id=? AND nummer=?", (fid, nr))
            else:
                v.execute("INSERT OR REPLACE INTO cv VALUES (?,?,?,?,?)",
                          (fid, nr, neu["wert"], neu["notiz"], neu["datum"]))

    # ------------------------------------------------------------ Suche

    @route("GET", "/api/suche")
    def suche(a):
        woerter = a.query.get("q", "").casefold().split()[:6]
        treffer = []
        if not woerter or len("".join(woerter)) < 2:
            return {"treffer": treffer}

        def passt(*werte):
            alles = " ".join(str(w) for w in werte if w not in (None, "")).casefold()
            return all(w in alles for w in woerter)

        def auszug(t):
            wo = max(t.casefold().find(woerter[0]) - 40, 0)
            return ("… " if wo else "") + " ".join(t[wo:wo + 140].split())

        with db.transaktion() as v:
            namen = {}
            for e in werk.loks.alle():
                k, r = e["konfig"], werk.akte_zeile(v, e["konfig"]["id"])
                namen[k["id"]] = k["name"]
                felder = [r[s] for s in daten.AKTENSPALTEN]
                if passt(k["name"], k["adresse"], ARTNAMEN[r["art"]], *felder, *(f["name"] for f in k["funktionen"])):
                    fund = next((str(x) for x in felder if x and woerter[0] in str(x).casefold()), k["name"])
                    treffer.append({"art": "fahrzeug", "titel": k["name"], "auszug": auszug(fund),
                                    "ziel": f"#/fahrzeug/{k['id']}"})
            for t in v.execute("SELECT * FROM teil"):
                if passt(t["bezeichnung"], t["artikelnr"], t["lieferant"], t["notiz"]):
                    treffer.append({"art": "teil", "titel": t["bezeichnung"], "ziel": "#/teile",
                                    "auszug": " · ".join(x for x in (t["artikelnr"], t["lieferant"], t["notiz"]) if x)})
            for u in v.execute("SELECT * FROM umbau"):
                if u["fahrzeug_id"] in namen and passt(u["titel"], u["text"]):
                    treffer.append({"art": "umbau", "titel": f"{u['titel']} ({namen[u['fahrzeug_id']]})",
                                    "auszug": auszug(u["text"] or ""), "ziel": f"#/fahrzeug/{u['fahrzeug_id']}/umbauten"})
            for c in v.execute("SELECT * FROM cv WHERE notiz IS NOT NULL"):
                if c["fahrzeug_id"] in namen and passt(f"CV{c['nummer']}", c["notiz"]):
                    treffer.append({"art": "cv", "titel": f"CV {c['nummer']} ({namen[c['fahrzeug_id']]})",
                                    "auszug": c["notiz"], "ziel": f"#/fahrzeug/{c['fahrzeug_id']}/decoder"})
            for d in v.execute("SELECT id, titel, dateiname FROM dokument"):
                if passt(d["titel"], d["dateiname"]):
                    treffer.append({"art": "dokument", "titel": d["titel"], "auszug": d["dateiname"],
                                    "dokument": d["id"], "seite": None})
            wo = " AND ".join("instr(s.klein, ?)" for _ in woerter)
            for s in v.execute(f"SELECT d.id, d.titel, s.seite, s.text FROM dokument_seite s JOIN dokument d "
                               f"ON d.id=s.dokument_id WHERE {wo} ORDER BY d.titel, s.seite LIMIT 60", woerter):
                treffer.append({"art": "seite", "titel": s["titel"], "auszug": auszug(s["text"]),
                                "dokument": s["id"], "seite": s["seite"]})
        return {"treffer": treffer[:120]}

    # ------------------------------------------------------------ CSV

    @route("GET", "/api/export.csv")
    def export(a):
        aus = io.StringIO()
        s = csv.writer(aus, delimiter=";", lineterminator="\r\n")
        spalten = [("Hersteller", "hersteller"), ("Artikelnummer", "artikelnr"), ("Baureihe", "baureihe"),
                   ("Betriebsnummer", "betriebsnummer"), ("Bahngesellschaft", "bahngesellschaft"), ("Epoche", "epoche"),
                   ("Standort", "standort"), ("Gekauft am", "gekauft_am"), ("Preis", "preis"), ("Händler", "haendler"),
                   ("Zustand", "zustand"), ("Decoder", "dec_typ"), ("Decoderhersteller", "dec_hersteller"),
                   ("Schnittstelle", "dec_schnittstelle"), ("Notizen", "notizen")]
        s.writerow(["Name", "Art", "Protokoll", "Adresse", "Betriebsstunden"] + [n for n, _ in spalten])

        def sicher(w):     # keine Formeln in der Tabellenkalkulation
            w = "" if w is None else str(w)
            return "'" + w if w.startswith(("=", "+", "-", "@", "\t")) else w

        with db.transaktion() as v:
            for e in werk.loks.alle():
                k, h, r = e["konfig"], daten.stunden(e), werk.akte_zeile(v, e["konfig"]["id"])
                s.writerow([sicher(x) for x in (k["name"], ARTNAMEN[r["art"]], k["protokoll"], k["adresse"],
                                                None if h is None else str(h).replace(".", ","))]
                           + [sicher(r[f]) for _, f in spalten])
        return web.Antwort(200, ("\ufeff" + aus.getvalue()).encode(), {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="fahrzeuge.csv"'})

    return app, strom
