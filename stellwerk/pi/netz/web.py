"""HTTP-Seite: Einstellungsseite, Programmierschnittstelle und Captive-Portal-Antworten.

  GET  /netz                      die Einstellungsseite          GET /   → Stelltisch (Port 8080), sonst /netz
  GET  /api/netz/stand            Zustand in Klartext-Feldern
  GET  /api/netz/einstellungen    gespeicherte Einstellungen (WLAN-Passwort nie, Hotspot-Passwort ja)
  PUT  /api/netz/einstellungen    prüfen, speichern, 202 – angewendet wird eine Sekunde später
  POST /api/netz/suchen           WLAN-Netze suchen
  POST /api/netz/bleiben          dieses Gerät aus dem Captive-Portal entlassen

Schutz gegen fremde Webseiten (kein Login, wie am Stelltisch): Host muss eine IP oder ein eigener Name sein, Origin muss
zum Host passen, Schreibzugriffe brauchen Content-Type application/json.
"""
from __future__ import annotations

import ipaddress
import json
import logging
import re
import socket
import threading
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from .konfig import HOTSPOT_ADRESSE, KonfigFehler

log = logging.getLogger("netz.web")

MAX_KOERPER = 16 * 1024
APPLE_ERFOLG = b"<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>"
PROBE_PFADE = {"/hotspot-detect.html", "/library/test/success.html", "/generate_204", "/gen_204", "/connecttest.txt",
               "/ncsi.txt", "/success.txt", "/canonical.html", "/redirect"}


def host_name(host_kopf: str | None) -> str | None:
    """Host-Kopfzeile → Name oder IP ohne Port (kleingeschrieben)."""
    if not host_kopf:
        return None
    h = host_kopf.strip().lower()
    if h.startswith("["):
        ende = h.find("]")
        return h[1:ende] if ende > 0 else None
    return h.rsplit(":", 1)[0] if h.count(":") == 1 else h


def host_erlaubt(name: str | None, hostname: str) -> bool:
    if not name:
        return False
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        pass
    if name == "stellwerk.local" or name == hostname or name.startswith(hostname + "."):
        return True
    return bool(re.fullmatch(r"[a-z0-9]([a-z0-9-]*[a-z0-9])?", name))      # ein einzelner Name ohne Punkt


class Netzserver(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def baue_server(dienst, port: int, html: Path, panel: str = "http://127.0.0.1:8080", hotspot_adresse: str = HOTSPOT_ADRESSE,
                bind: str = "") -> Netzserver:
    panel_port = urlsplit(panel).port or 8080

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version = "stellwerk-netz"

        def log_message(self, fmt, *a):
            log.debug("%s %s", self.address_string(), fmt % a)

        # ------------------------------------------------ Antworten
        def _senden(self, code: int, koerper: bytes = b"", typ: str = "text/plain; charset=utf-8", kopf: dict | None = None):
            self.send_response(code)
            if code != 204:
                self.send_header("Content-Type", typ)
            self.send_header("Content-Length", str(len(koerper)))
            self.send_header("Cache-Control", "no-store")
            for k, v in (kopf or {}).items():
                self.send_header(k, v)
            if self.command in ("PUT", "POST"):          # ein ungelesener Körper dürfte sonst die nächste Anfrage verderben
                self.close_connection = True
                self.send_header("Connection", "close")
            self.end_headers()
            if koerper and self.command != "HEAD":
                self.wfile.write(koerper)

        def _json(self, code: int, daten):
            self._senden(code, json.dumps(daten, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

        def _fehler(self, code: int, text: str, feld: str = ""):
            self._json(code, {"fehler": text, "feld": feld})

        def _weiter(self, ziel: str):
            self._senden(302, b"", kopf={"Location": ziel})

        # ------------------------------------------------ Hilfen
        def _host(self) -> str | None:
            return host_name(self.headers.get("Host"))

        def _client(self) -> str:
            ip = self.client_address[0]
            if ip in ("127.0.0.1", "::1"):                     # hinter dem Stelltisch-Server (Port 8080)
                x = self.headers.get("X-Forwarded-For", "").split(",")[0].strip()
                if x:
                    return x
            return ip

        def _am_hotspot(self) -> bool:
            return self.connection.getsockname()[0] == hotspot_adresse

        def _captive(self, host: str | None, pfad: str) -> bool:
            """Antwortet auf Verbindungsprüfungen von Handys; True, wenn die Anfrage damit erledigt ist."""
            if not self._am_hotspot():
                return False
            fremd = not host_erlaubt(host, dienst.hostname)
            if not fremd and pfad not in PROBE_PFADE:
                return False
            frei = self._client() in dienst.freigegeben
            if frei:
                h = host or ""
                if pfad in ("/hotspot-detect.html", "/library/test/success.html") or "apple" in h:
                    return self._senden(200, APPLE_ERFOLG, "text/html") or True
                if pfad in ("/generate_204", "/gen_204"):
                    return self._senden(204) or True
                if pfad == "/connecttest.txt":
                    return self._senden(200, b"Microsoft Connect Test") or True
                if pfad == "/ncsi.txt":
                    return self._senden(200, b"Microsoft NCSI") or True
                if pfad == "/success.txt":
                    return self._senden(200, b"success\n") or True
            self._weiter(f"http://{hotspot_adresse}/netz")
            return True

        def _pruefe_schreiben(self, host: str) -> bool:
            if not (self.headers.get("Content-Type", "").split(";")[0].strip().lower() == "application/json"):
                self._fehler(415, "Content-Type application/json erforderlich.")
                return False
            origin = self.headers.get("Origin")
            if origin is not None:
                if (urlsplit(origin).hostname or "").lower() != host:
                    self._fehler(403, "Anfrage von einer fremden Seite abgelehnt.")
                    return False
            return True

        def _koerper(self):
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = -1
            if n < 0:
                self._fehler(400, "Ungültige Länge.")
                return None
            if n > MAX_KOERPER:
                self._fehler(413, "Anfrage zu groß.")
                return None
            roh = self.rfile.read(n) if n else b""
            if not roh.strip():
                return {}
            try:
                return json.loads(roh.decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                self._fehler(400, "Kein gültiges JSON.")
                return None

        # ------------------------------------------------ Verteiler
        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            pfad = urlsplit(self.path).path
            host = self._host()
            if self._captive(host, pfad):
                return
            if not host_erlaubt(host, dienst.hostname):
                return self._fehler(421, "Unbekannter Host.")
            if pfad == "/netz":
                try:
                    return self._senden(200, html.read_bytes(), "text/html; charset=utf-8")
                except OSError:
                    return self._fehler(500, "netz.html fehlt.")
            if pfad == "/":
                return self._wurzel(host)
            if pfad == "/api/netz/stand":
                return self._json(200, dienst.stand(self._client()))
            if pfad == "/api/netz/einstellungen":
                return self._json(200, dienst.einstellungen())
            self._fehler(404, "Nicht gefunden.")

        def _wurzel(self, host: str):
            try:
                with urllib.request.urlopen(f"{panel}/api/info", timeout=0.6):
                    pass
                ziel = f"http://[{host}]:{panel_port}/" if ":" in host else f"http://{host}:{panel_port}/"
            except (OSError, ValueError):
                ziel = "/netz"
            self._weiter(ziel)

        def do_PUT(self):
            self._schreiben()

        def do_POST(self):
            self._schreiben()

        def _schreiben(self):
            pfad = urlsplit(self.path).path
            host = self._host()
            if not host_erlaubt(host, dienst.hostname):
                return self._fehler(421, "Unbekannter Host.")
            if not pfad.startswith("/api/netz/"):
                return self._fehler(404, "Nicht gefunden.")
            if not self._pruefe_schreiben(host):
                return
            daten = self._koerper()
            if daten is None:
                return
            m = self.command
            if pfad == "/api/netz/einstellungen" and m == "PUT":
                try:
                    dienst.speichere(daten)
                except KonfigFehler as e:
                    return self._fehler(400, e.text, e.feld)
                return self._json(202, {"ok": True})
            if pfad == "/api/netz/suchen" and m == "POST":
                return self._json(200, dienst.suchen())
            if pfad == "/api/netz/bleiben" and m == "POST":
                dienst.bleiben(self._client())
                return self._json(200, {"ok": True})
            self._fehler(404 if m in ("PUT", "POST") else 405, "Nicht gefunden.")

    server = Netzserver((bind, port), Handler)
    return server


def starte(server: Netzserver) -> threading.Thread:
    t = threading.Thread(target=lambda: server.serve_forever(0.1), daemon=True, name="netz-web")
    t.start()
    return t
