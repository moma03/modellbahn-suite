"""Kleiner HTTP-Server der Suite: Routen, Schutz vor fremden Webseiten, Dateien, Ereignisströme (SSE).

Mehrere `App`s teilen sich einen Server: `wurzel.einhaengen("fahrpult", app)` macht aus der Route
`/api/x` der App von außen `/fahrpult/api/x`. Ihre `Verteiler` lassen sich in einen Strom mischen (`Mischstrom`).

Nur Standardbibliothek. Die Regeln stehen in VERTRAG.md, die Benutzung in gemeinsam/README.md.
Die Dateien im Ordner `web/` daneben sind unter `/gemeinsam/…` erreichbar (der Ordner ist kein Paket).
"""
from __future__ import annotations

import argparse
import gzip
import ipaddress
import json
import logging
import mimetypes
import os
import queue
import re
import signal
import socket
import tempfile
import threading
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, quote, unquote, urlsplit

log = logging.getLogger("suite.web")

GEMEINSAM = Path(__file__).resolve().parent / "web"
MAX_JSON = 1 << 20
BLOCK = 64 * 1024
RUHE = 30                       # Sekunden ohne Daten, dann wird eine Verbindung geschlossen
TYPEN = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
         ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
         ".webp": "image/webp", ".ico": "image/x-icon", ".pdf": "application/pdf", ".txt": "text/plain",
         ".md": "text/plain", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2"}
# Hochgeladene Dateien dieser Arten könnten im Browser Skripte ausführen: nie inline zeigen
AKTIV = {"text/html", "application/xhtml+xml", "image/svg+xml", "text/xml", "application/xml", "text/javascript"}


class Fehler(Exception):
    """Wird zur Antwort `{"fehler": text}` mit diesem Status."""

    def __init__(self, status: int, text: str):
        super().__init__(text)
        self.status, self.text = status, text


@dataclass
class Antwort:
    status: int = 200
    daten: object = None                 # dict/list → JSON, bytes/str → so wie sie sind, None → leer
    kopf: dict = field(default_factory=dict)


@dataclass
class Datei:
    pfad: str | os.PathLike
    typ: str | None = None               # sonst aus der Endung von name bzw. pfad
    name: str | None = None              # Dateiname für Content-Disposition
    inline: bool = True


def _typ(pfad: str) -> str:
    endung = os.path.splitext(pfad)[1].lower()
    return TYPEN.get(endung) or mimetypes.guess_type(pfad)[0] or "application/octet-stream"


def _mit_zeichensatz(typ: str) -> str:
    textartig = typ.startswith("text/") or typ in ("application/json", "application/manifest+json", "image/svg+xml")
    return typ + "; charset=utf-8" if textartig and "charset=" not in typ else typ


def _json(daten: object) -> bytes:
    return json.dumps(daten, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()


# ---------------------------------------------------------------- Ereignisströme

class _Empfaenger:
    """Ein offener Strom: eine Warteschlange, in die ein oder mehrere Verteiler liefern."""

    def __init__(self, platz: int):
        self.schlange: queue.Queue = queue.Queue(maxsize=platz)
        self.ab = False


class _Kunde:
    """Ein Empfänger bei einem Verteiler; `marke` wird jeder Zeile vorn eingefügt (Name des Moduls)."""

    def __init__(self, empfaenger: _Empfaenger, marke: bytes = b""):
        self.empfaenger, self.marke = empfaenger, marke

    @property
    def schlange(self) -> queue.Queue:
        return self.empfaenger.schlange

    @property
    def ab(self) -> bool:
        return self.empfaenger.ab

    def zeile(self, roh: bytes) -> bytes:
        if not self.marke:
            return roh
        rest = roh[len(b"data: {"):]
        marke = self.marke.rstrip(b",") if rest.startswith(b"}") else self.marke      # leere Nachricht
        return b"data: {" + marke + rest

    def einreihen(self, roh: bytes) -> bool:
        try:
            self.empfaenger.schlange.put_nowait(self.zeile(roh))
            return True
        except queue.Full:
            return False


class Verteiler:
    """Verteilt Ereignisse an alle offenen Ströme. Eine Route gibt den Verteiler zurück, dann läuft der Strom.

    `anfang()` liefert `(typ, daten)` oder eine Liste davon und wird unter `sperre` aufgerufen. Wer den Zustand
    unter derselben `sperre` ändert und dort `senden` ruft, verliert und vertauscht nichts.
    `form(typ, daten) -> dict` bestimmt die Gestalt der Nachricht, ab Werk `{"typ": typ, "daten": daten}`.
    """

    def __init__(self, anfang=None, *, sperre=None, platz: int = 200, ping: float = 15.0, form=None):
        self.anfang, self.platz, self.ping, self.form = anfang, platz, ping, form
        self.sperre = sperre or threading.RLock()
        self._kunden: set[_Kunde] = set()

    def senden(self, typ: str, daten: object = None) -> None:
        roh = self._zeile(typ, daten)
        with self.sperre:
            for k in list(self._kunden):
                if not k.einreihen(roh):       # Browser hängt: Strom beenden, er verbindet sich neu
                    self._abmelden(k)

    def anzahl(self) -> int:
        with self.sperre:
            return len(self._kunden)

    def schliessen(self) -> None:
        with self.sperre:
            for k in list(self._kunden):
                self._abmelden(k)

    def _zeile(self, typ: str, daten: object) -> bytes:
        nachricht = self.form(typ, daten) if self.form else {"typ": typ, "daten": daten}
        return b"data: " + _json(nachricht) + b"\n\n"

    def _anmelden(self, empfaenger: _Empfaenger | None = None, marke: bytes = b"") -> tuple[_Kunde, list[bytes]]:
        with self.sperre:
            erste = self.anfang() if self.anfang else []
            if isinstance(erste, tuple):
                erste = [erste]
            kunde = _Kunde(empfaenger or _Empfaenger(self.platz), marke)
            zeilen = [kunde.zeile(self._zeile(t, d)) for t, d in erste]
            self._kunden.add(kunde)
            return kunde, zeilen

    def _abmelden(self, kunde: _Kunde, beenden: bool = True) -> None:
        with self.sperre:
            self._kunden.discard(kunde)
            if not beenden:
                return
            kunde.empfaenger.ab = True
            try:
                kunde.empfaenger.schlange.put_nowait(b"")      # weckt den wartenden Strom
            except queue.Full:
                pass


class Mischstrom:
    """Mehrere Verteiler in einem Strom: `[(modul, verteiler), …]`, jedes Ereignis trägt `"modul"`.

    Schließt einer der Verteiler oder kommt der Browser nicht nach, endet der ganze Strom.
    """

    def __init__(self, quellen: list[tuple[str, Verteiler]]):
        self.quellen = list(quellen)


# ---------------------------------------------------------------- Anfrage

class Anfrage:
    """Was eine Route bekommt: `methode`, `pfad`, `teile` (aus dem Muster), `query`, `kopf`."""

    def __init__(self, handler: "_Handler", teile: dict, laenge: int):
        u = urlsplit(handler.path)
        self.methode, self.pfad, self.teile = handler.command, u.path, teile
        self.query = dict(parse_qsl(u.query, keep_blank_values=True))
        self.kopf = handler.headers
        self.absender = handler.client_address[0]
        self.laenge, self.rest = laenge, laenge
        self.ziel = handler.path            # wie gesendet, mit Vorsatz und Query
        self._rfile = handler.rfile

    def _stuecke(self, grenze: int):
        if self.laenge > grenze:
            raise Fehler(413, "Die Daten sind zu groß.")
        if self.rest != self.laenge:
            raise RuntimeError("Der Anfragekörper wurde schon gelesen.")
        while self.rest:
            stueck = self._rfile.read(min(self.rest, BLOCK))
            if not stueck:
                raise Fehler(400, "Die Übertragung ist abgebrochen.")
            self.rest -= len(stueck)
            yield stueck

    def lesen(self, grenze: int = MAX_JSON) -> bytes:
        """Der Körper, wie er ist."""
        return b"".join(self._stuecke(grenze))

    def json(self, grenze: int = MAX_JSON):
        if _medientyp(self.kopf) != "application/json":
            raise Fehler(415, "Erwartet wird Content-Type application/json.")
        if not hasattr(self, "_daten"):
            roh = b"".join(self._stuecke(grenze))
            try:
                self._daten = json.loads(roh.decode("utf-8"), parse_constant=_keine_zahl)
            except (ValueError, RecursionError):
                raise Fehler(400, "Die Daten sind kein gültiges JSON.") from None
        return self._daten

    def speichern(self, ziel: str | os.PathLike, grenze: int) -> int:
        """Hochgeladene Datei stückweise nach `ziel` schreiben (erst vollständig, dann umbenennen)."""
        if self.kopf.get("X-Suite") != "1":
            raise Fehler(403, "Beim Hochladen fehlt der Kopf X-Suite: 1.")
        if self.kopf.get("Content-Length") is None:
            raise Fehler(411, "Die Länge der Datei fehlt.")
        ziel = Path(ziel)
        fd, neben = tempfile.mkstemp(prefix=".neu-", dir=ziel.parent)
        try:
            with os.fdopen(fd, "wb") as f:
                for stueck in self._stuecke(grenze):
                    f.write(stueck)
                f.flush()
                os.fsync(f.fileno())
            os.chmod(neben, 0o644)
            os.replace(neben, ziel)
        finally:
            if os.path.exists(neben):
                os.unlink(neben)
        return self.laenge


def _keine_zahl(wert: str):
    raise ValueError(wert)


def _medientyp(kopf) -> str:
    return (kopf.get("Content-Type") or "").split(";")[0].strip().lower()


def medientyp(pfad: str | os.PathLike) -> str:
    """Content-Type zu einem Dateinamen, bei Text mit charset=utf-8."""
    return _mit_zeichensatz(_typ(str(pfad)))


# ---------------------------------------------------------------- Schutz

_HOST = re.compile(r"(?:\[(?P<v6>[0-9A-Fa-f:.]+(?:%[0-9A-Za-z_.-]+)?)\]|(?P<name>[A-Za-z0-9_.-]+))(?::\d{1,5})?")


def rechnername(host: str | None) -> str | None:
    """Der geprüfte Rechnername aus einem Host-Wert (ohne Port und Klammern, klein) oder None."""
    m = _HOST.fullmatch(host or "")
    if not m:
        return None
    return (m["v6"] or m["name"]).lower().rstrip(".") or None


# Namen, die es nur im eigenen Netz gibt (Schutz gegen DNS-Rebinding: ein fremder Name zeigt auf unseren Rechner)
HEIMNETZ = (".local", ".fritz.box", ".speedport.ip", ".lan", ".home", ".home.arpa", ".internal", ".localdomain")


def host_erlaubt(name: str) -> bool:
    try:
        ipaddress.ip_address(name.split("%")[0])
        return True
    except ValueError:
        return "." not in name or name.endswith(HEIMNETZ)


# ---------------------------------------------------------------- Anwendung

class App:
    """Routen und statische Dateien eines Moduls. `GET /api/info` gibt es von selbst;
    `info(anfrage)` liefert dort stattdessen eine eigene Antwort."""

    def __init__(self, modul: str, name: str, *, version: str = "1", statisch: str | os.PathLike | None = None,
                 info=None):
        self.modul, self.name, self.version = modul, name, version
        self.statisch = Path(statisch).resolve() if statisch else None
        self.ruhe = RUHE
        self._routen: list[tuple[str, re.Pattern, object, bool]] = []
        self._unter: dict[str, App] = {}
        self._gepackt: dict[str, tuple[str, bytes]] = {}
        self.route("GET", "/api/info")(info or (lambda a: {"modul": self.modul, "name": self.name, "version": self.version}))

    def route(self, methode: str, muster: str, *, jeder_typ: bool = False):
        """`@app.route("PUT", "/api/loks/<id>")` – `<id>` passt auf genau einen Pfadteil, ein `/*` am Ende
        auf alles darunter. `jeder_typ` erlaubt schreibende Aufrufe ohne JSON-Kopf (nur für Weiterleitungen;
        Host und Origin werden trotzdem geprüft)."""
        rest = ""
        if muster.endswith("/*"):
            muster, rest = muster[:-2], "/.*"
        teile = re.split(r"<(\w+)>", muster)
        regex = "".join(f"(?P<{t}>[^/]+)" if i % 2 else re.escape(t) for i, t in enumerate(teile)) + rest

        def merken(funktion):
            self._routen.append((methode.upper(), re.compile(regex), funktion, jeder_typ))
            return funktion
        return merken

    def einhaengen(self, vorsatz: str, app: "App") -> None:
        """`app` unter `/<vorsatz>/` bedienen. Geht auch im laufenden Betrieb."""
        self._unter = {**self._unter, vorsatz: app}

    def aushaengen(self, vorsatz: str) -> None:
        self._unter = {k: v for k, v in self._unter.items() if k != vorsatz}

    def _finde(self, methode: str, pfad: str):
        andere = set()
        for m, regex, funktion, jeder_typ in self._routen:
            treffer = regex.fullmatch(pfad)
            if not treffer:
                continue
            teile = {k: unquote(v) for k, v in treffer.groupdict().items()}
            if any(v in (".", "..") or "/" in v or "\\" in v or "\0" in v for v in teile.values()):
                continue
            if m == methode:
                return funktion, teile, andere, jeder_typ
            andere.add(m)
        return None, {}, andere, False

    def _statische_datei(self, pfad: str) -> Path | None:
        wurzel, rest = self.statisch, unquote(pfad)[1:]
        if rest.startswith("gemeinsam/"):
            wurzel, rest = GEMEINSAM, rest[len("gemeinsam/"):]
        if wurzel is None or "\\" in rest or "\0" in rest:
            return None
        if not rest or rest.endswith("/"):
            rest += "index.html"
        if any(t.startswith(".") or not t for t in rest.split("/")):
            return None
        try:
            datei = (wurzel / rest).resolve(strict=True)
        except (OSError, RuntimeError, ValueError):
            return None
        return datei if datei.is_relative_to(wurzel) and datei.is_file() else None   # kein Ausbruch per Symlink

    def gepackt(self, datei: Path, marke: str) -> bytes:
        """`datei` mit gzip, je `marke` (z. B. Änderungszeit und Größe) nur einmal gepackt."""
        alt = self._gepackt.get(str(datei))
        if not alt or alt[0] != marke:          # der Pi 2B soll nicht bei jedem Aufruf neu packen
            alt = self._gepackt[str(datei)] = (marke, gzip.compress(datei.read_bytes(), 6, mtime=0))
        return alt[1]


# ---------------------------------------------------------------- Handler

class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True
    headers = None

    def setup(self):
        self.timeout = self.server.app.ruhe
        super().setup()

    def version_string(self):
        return "suite"

    def log_message(self, text, *werte):
        log.debug("%s " + text, self.client_address[0], *werte)

    def end_headers(self):
        self.send_header("Content-Security-Policy", "frame-ancestors 'self'")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_error(self, code, message=None, explain=None):
        """Fehler aus der Basisklasse (kaputte Anfrage, unbekannte Methode): auch als JSON."""
        self.close_connection = True
        if self.request_version == "HTTP/0.9":
            self.request_version = "HTTP/1.1"
        try:
            self._senden(code, _json({"fehler": "Diese Anfrage versteht der Server nicht."}), "application/json")
        except OSError:
            pass

    def _senden(self, status: int, roh: bytes, typ: str | None, kopf: dict | None = None) -> None:
        kopf = dict(kopf or {})
        for k, v in kopf.items():
            if "\r" in f"{k}{v}" or "\n" in f"{k}{v}":
                raise ValueError(f"Zeilenumbruch im Kopf {k!r}")
        self.send_response(status)
        self._gesendet = True
        if typ:
            kopf.setdefault("Content-Type", _mit_zeichensatz(typ))
        kopf.setdefault("Cache-Control", "no-store")
        if status not in (204, 304):
            kopf["Content-Length"] = str(len(roh))
        if self.close_connection:
            kopf["Connection"] = "close"
        for k, v in kopf.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD" and status not in (204, 304):
            for i in range(0, len(roh), BLOCK):
                self.wfile.write(roh[i:i + BLOCK])

    def _fehler(self, status: int, text: str, kopf: dict | None = None) -> None:
        self._senden(status, _json({"fehler": text}), "application/json", kopf)

    def _laenge(self) -> int | None:
        if self.headers.get("Transfer-Encoding"):
            return None
        werte = {w.strip() for w in self.headers.get_all("Content-Length", [])}
        if not werte:
            return 0
        wert = werte.pop()
        return int(wert) if not werte and re.fullmatch(r"\d{1,15}", wert) else None

    def _schutz(self) -> None:
        hosts = self.headers.get_all("Host", [])
        name = rechnername(hosts[0]) if len(hosts) == 1 else None
        if name is None or not host_erlaubt(name):
            raise Fehler(403, "Anfrage an einen fremden Rechnernamen abgelehnt. Bitte die IP-Adresse benutzen.")
        if self.command in ("GET", "HEAD"):
            return
        origin = self.headers.get("Origin")
        if origin is not None:
            try:
                von = urlsplit(origin).hostname
            except ValueError:
                von = None
            if von is None or von.rstrip(".") != name:
                raise Fehler(403, "Anfrage von einer fremden Webseite abgelehnt.")

    def _inhaltsart(self) -> None:
        if self.command in ("GET", "HEAD"):
            return
        if _medientyp(self.headers) != "application/json" and self.headers.get("X-Suite") != "1":
            raise Fehler(415, "Erwartet wird Content-Type application/json (Uploads: X-Suite: 1).")

    def _bearbeiten(self):
        self._gesendet = False
        laenge = self._laenge()
        if laenge is None:
            self.close_connection = True
            return self._fehler(400, "Die Länge der Anfrage ist unklar.")
        anfrage = None
        rest = laenge
        try:
            try:
                self._schutz()
                ergebnis = None
                app, pfad = self.server.app, urlsplit(self.path).path
                erster = pfad.split("/", 2)[1] if pfad.startswith("/") else ""
                if unter := app._unter.get(erster):
                    pfad = pfad[len(erster) + 1:]
                    if not pfad:                      # relative Adressen brauchen den Schrägstrich
                        ziel = f"/{erster}/" + (f"?{q}" if (q := urlsplit(self.path).query) else "")
                        ergebnis = Antwort(302, None, {"Location": ziel})
                    app = unter
                methode = "GET" if self.command == "HEAD" else self.command
                funktion, teile, andere, jeder_typ = app._finde(methode, pfad)
                if ergebnis is None:
                    if not jeder_typ:
                        self._inhaltsart()
                    if funktion:
                        anfrage = Anfrage(self, teile, laenge)
                        anfrage.pfad = pfad
                        ergebnis = funktion(anfrage)
                    elif andere:
                        raise Fehler(405, "Diese Methode gibt es hier nicht.")
                    elif methode == "GET" and (datei := app._statische_datei(pfad)):
                        ergebnis = (app, datei)
                    else:
                        raise Fehler(404, "Das gibt es nicht.")
            except Fehler as f:
                ergebnis = Antwort(f.status, {"fehler": f.text})
            rest = anfrage.rest if anfrage else laenge
            if rest:                              # Unterschobene Bytes dürfen nie als nächste Anfrage gelten
                self.close_connection = True
            self._ausliefern(ergebnis)
        except TimeoutError:
            self.close_connection = True
            if not self._gesendet:
                self._fehler(408, "Die Übertragung hat zu lange gedauert.")
        except ConnectionError:
            self.close_connection = True
        except Exception:                          # noqa: BLE001 – nichts davon darf den Server beenden
            log.exception("Fehler bei %s %s", self.command, self.path)
            self.close_connection = True
            if not self._gesendet:
                self._fehler(500, "Da ist etwas schiefgegangen. Näheres steht im Protokoll.")
        finally:
            rest = anfrage.rest if anfrage else laenge
            if rest:
                self._abfliessen(rest)

    do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = _bearbeiten

    def _abfliessen(self, rest: int) -> None:
        """Vor dem Schließen etwas nachlesen, sonst verwirft TCP (RST) die schon gesendete Antwort."""
        self.close_connection = True
        try:
            self.connection.shutdown(socket.SHUT_WR)
            self.connection.settimeout(1)
            rest = min(rest, 4 << 20)
            while rest > 0 and (stueck := self.rfile.read1(min(rest, BLOCK))):
                rest -= len(stueck)
        except OSError:
            pass

    def _ausliefern(self, e) -> None:
        if isinstance(e, Verteiler):
            return self._strom([(b"", e)])
        if isinstance(e, Mischstrom):
            return self._strom([(b'"modul":' + _json(name) + b",", v) for name, v in e.quellen])
        if isinstance(e, Datei):
            return self._datei(e)
        if isinstance(e, tuple):
            return self._statisch(*e)
        if isinstance(e, Path):
            return self._statisch(self.server.app, e)
        if e is None:
            e = Antwort(204)
        elif not isinstance(e, Antwort):
            e = Antwort(200, e)
        if e.daten is None:
            return self._senden(e.status, b"", None, e.kopf)
        if isinstance(e.daten, bytes):
            return self._senden(e.status, e.daten, "application/octet-stream", e.kopf)
        if isinstance(e.daten, str):
            return self._senden(e.status, e.daten.encode(), "text/plain", e.kopf)
        self._senden(e.status, _json(e.daten), "application/json", e.kopf)

    def _bekannt(self, marke: str) -> bool:
        return marke in [m.strip() for m in (self.headers.get("If-None-Match") or "").split(",")]

    def _statisch(self, app: App, datei: Path) -> None:
        st, typ = datei.stat(), _typ(str(datei))
        marke = f"{st.st_mtime_ns:x}-{st.st_size:x}"
        packbar = st.st_size > 1024 and (typ.startswith("text/") or typ in
                                         ("application/json", "image/svg+xml", "application/manifest+json"))
        packen = packbar and "gzip" in (self.headers.get("Accept-Encoding") or "")
        kopf = {"ETag": f'"{marke}{"-gz" if packen else ""}"', "Cache-Control": "no-cache"}
        if packbar:
            kopf["Vary"] = "Accept-Encoding"
        if self._bekannt(kopf["ETag"]):
            return self._senden(304, b"", None, kopf)
        if packen:
            kopf["Content-Encoding"] = "gzip"
            return self._senden(200, app.gepackt(datei, marke), typ, kopf)
        self._senden(200, datei.read_bytes(), typ, kopf)

    def _datei(self, d: Datei) -> None:
        try:
            f = open(d.pfad, "rb")
        except (FileNotFoundError, IsADirectoryError):
            return self._fehler(404, "Die Datei gibt es nicht.")
        with f:
            st = os.fstat(f.fileno())
            typ = d.typ or _typ(d.name or str(d.pfad))
            art = "inline" if d.inline and typ.split(";")[0].strip().lower() not in AKTIV else "attachment"
            if d.name:
                art += f"; filename*=UTF-8''{quote(d.name, safe='')}"
            marke = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
            kopf = {"ETag": marke, "Cache-Control": "no-cache", "Accept-Ranges": "bytes",
                    "Content-Disposition": art, "Content-Type": _mit_zeichensatz(typ)}
            if self._bekannt(marke):
                return self._senden(304, b"", None, kopf)
            status, von, bis = 200, 0, st.st_size - 1
            bereich = re.fullmatch(r"bytes=(\d*)-(\d*)", (self.headers.get("Range") or "").strip())
            if bereich and any(bereich.groups()) and self.headers.get("If-Range", marke) == marke:
                a, b = bereich.groups()
                if a:
                    von, bis = int(a), min(int(b), bis) if b else bis
                    gueltig = von < st.st_size and (not b or int(b) >= von)
                else:
                    von = max(st.st_size - int(b), 0)
                    gueltig = int(b) > 0 and st.st_size > 0
                if not gueltig:
                    if a and b and int(b) < int(a):
                        von, bis = 0, st.st_size - 1          # sinnlose Angabe: wird ignoriert
                    else:
                        kopf = {"Content-Range": f"bytes */{st.st_size}"}
                        return self._fehler(416, "Diesen Ausschnitt gibt es nicht.", kopf)
                else:
                    status = 206
                    kopf["Content-Range"] = f"bytes {von}-{bis}/{st.st_size}"
            rest = bis - von + 1
            self.send_response(status)
            self._gesendet = True
            kopf["Content-Length"] = str(rest)
            if self.close_connection:
                kopf["Connection"] = "close"
            for k, v in kopf.items():
                self.send_header(k, v)
            self.end_headers()
            if self.command == "HEAD":
                return
            f.seek(von)
            while rest:
                stueck = f.read(min(rest, BLOCK))
                if not stueck:                      # Datei wurde gekürzt: Länge stimmt nicht mehr
                    self.close_connection = True
                    return
                self.wfile.write(stueck)
                rest -= len(stueck)

    def _strom(self, quellen: list[tuple[bytes, Verteiler]]) -> None:
        self.close_connection = True
        if self.command == "HEAD":
            return self._senden(200, b"", "text/event-stream")
        empfaenger = _Empfaenger(max([v.platz for _, v in quellen], default=200) * max(len(quellen), 1))
        angemeldet, erste = [], []
        try:
            if len(quellen) == 1:
                marke, verteiler = quellen[0]
                kunde, erste = verteiler._anmelden(empfaenger, marke)
                angemeldet.append((verteiler, kunde))
            else:
                for marke, verteiler in quellen:
                    self._dazu(verteiler, empfaenger, marke, angemeldet)
            ping = min([v.ping for _, v in quellen], default=15.0)
            self.send_response(200)
            self._gesendet = True
            for k, v in (("Content-Type", "text/event-stream; charset=utf-8"), ("Cache-Control", "no-cache"),
                         ("X-Accel-Buffering", "no"), ("Connection", "close")):
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(b"retry: 2000\n\n" + b"".join(erste))
            while not empfaenger.ab:
                try:
                    roh = empfaenger.schlange.get(timeout=ping)
                except queue.Empty:
                    roh = b": ping\n\n"
                if not empfaenger.ab:
                    self.wfile.write(roh)
        except OSError:                             # Browser weg
            pass
        finally:
            empfaenger.ab = True
            for verteiler, kunde in list(angemeldet):
                verteiler._abmelden(kunde, beenden=False)

    @staticmethod
    def _dazu(verteiler: Verteiler, empfaenger: _Empfaenger, marke: bytes, angemeldet: list) -> None:
        """Eine Quelle an den gemischten Strom hängen. `anfang()` ist Modulcode: hängt oder scheitert es, laufen die
        anderen Quellen weiter; kommt es später doch, folgt der Anfangsstand dann."""
        def lauf():
            try:
                with verteiler.sperre:              # Anfangsstand vor jeder späteren Meldung in die Schlange
                    kunde, zeilen = verteiler._anmelden(empfaenger, marke)
                    for zeile in zeilen:
                        empfaenger.schlange.put_nowait(zeile)
                    angemeldet.append((verteiler, kunde))
                    if empfaenger.ab:               # der Strom ist inzwischen zu
                        verteiler._abmelden(kunde, beenden=False)
            except queue.Full:
                empfaenger.ab = True
            except Exception:                       # noqa: BLE001 – ein Modul darf die anderen nicht kippen
                log.exception("Anfangsstand eines Stroms")
        faden = threading.Thread(target=lauf, name="strom-anfang", daemon=True)
        faden.start()
        faden.join(0.5)                             # im Normalfall bleibt so die Reihenfolge der Quellen


# ---------------------------------------------------------------- Server

class _Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, app: App, host: str, port: int):
        self.app = app
        if ":" in host:
            self.address_family = socket.AF_INET6
        super().__init__((host, port), _Handler)

    def server_bind(self):
        # HTTPServer fragt hier den DNS nach dem eigenen Namen; ohne Netz kann das lange hängen
        self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.socket.bind(self.server_address)
        self.server_address = self.socket.getsockname()
        self.server_name, self.server_port = self.server_address[:2]


def erzeugen(app: App, host: str = "127.0.0.1", port: int = 0) -> ThreadingHTTPServer:
    """Gebundener, noch nicht laufender Server (für Tests: `port=0`, dann `server.server_port`)."""
    return _Server(app, host, port)


def starten(app: App, host: str, port: int) -> None:
    """Bedient, bis SIGTERM oder SIGINT kommt. Danach kann der Aufrufer aufräumen."""
    server = erzeugen(app, host, port)

    def ende(*_):
        threading.Thread(target=server.shutdown, daemon=True).start()   # shutdown() darf nicht im Signal warten

    vorher = {s: signal.signal(s, ende) for s in (signal.SIGTERM, signal.SIGINT)}
    log.info("%s auf http://%s:%d", app.name, f"[{host}]" if ":" in host else host, server.server_port)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()
        for s, alt in vorher.items():
            signal.signal(s, alt)
    log.info("%s beendet", app.name)


def args_grund(parser: argparse.ArgumentParser, praefix: str, port: int, daten: str = "daten") -> None:
    """--host, --port, --daten; Vorgaben aus <PRAEFIX>_HOST, <PRAEFIX>_PORT, <PRAEFIX>_DATEN."""
    u = lambda name, sonst: os.environ.get(f"{praefix}_{name}") or sonst
    parser.add_argument("--host", default=u("HOST", "127.0.0.1"), help="Adresse (ab Werk nur dieser Rechner)")
    parser.add_argument("--port", type=int, default=u("PORT", str(port)))
    parser.add_argument("--daten", type=Path, default=u("DATEN", daten), help="Datenordner")
