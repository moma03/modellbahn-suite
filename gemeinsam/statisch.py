"""Dateien mit eigener Cache-Regel: gebaute Oberflächen mit lange haltbaren assets/ und `?v=`-Dateien.
Sonst reicht die Auslieferung von `gemeinsam.web` (ETag, gzip)."""
from __future__ import annotations

from pathlib import Path
from urllib.parse import unquote

from . import web

UNVERAENDERLICH = "public, max-age=31536000, immutable"
MIME = {".mjs": "text/javascript", ".map": "application/json", ".wasm": "application/wasm",
        ".md": "text/markdown", ".omrp": "application/zip", ".zip": "application/zip"}
PACKEN = {".html", ".js", ".mjs", ".css", ".json", ".svg", ".map", ".txt", ".webmanifest", ".md"}


def fest(app: web.App, anfrage, datei: Path, cache: str = "no-cache"):
    """Eine Datei mit eigener Cache-Regel: wie die gemeinsame Auslieferung (ETag, gzip), nur ohne „immer neu fragen“."""
    st = datei.stat()
    endung = datei.suffix.lower()
    typ = MIME.get(endung)
    gz = endung in PACKEN and st.st_size > 256 and "gzip" in (anfrage.kopf.get("Accept-Encoding") or "")
    marke = f"{st.st_mtime_ns:x}-{st.st_size:x}"
    kopf = {"Content-Type": typ or web.medientyp(datei), "Cache-Control": cache,
            "ETag": f'"{marke}{"-gz" if gz else ""}"'}
    if endung in PACKEN:
        kopf["Vary"] = "Accept-Encoding"
    if kopf["ETag"] in [m.strip().removeprefix("W/") for m in (anfrage.kopf.get("If-None-Match") or "").split(",")]:
        return web.Antwort(304, None, kopf)
    if gz:
        kopf["Content-Encoding"] = "gzip"
    return web.Antwort(200, app.gepackt(datei, marke) if gz else datei.read_bytes(), kopf)


def aufloesen(ordner: Path, pfad: str) -> Path | None:
    """Pfad unterhalb eines Ordners → Datei im Ordner; None, wenn ungültig, fremd oder nicht vorhanden."""
    try:
        wurzel = ordner.resolve(strict=True)
    except OSError:
        return None
    rest = unquote(pfad)
    if "\x00" in rest or "\\" in rest:
        return None
    teile = [t for t in rest.split("/") if t not in ("", ".")]
    if any(t == ".." or t.startswith(".") for t in teile):      # auch .gitkeep & Co. bleiben unsichtbar
        return None
    ziel = wurzel.joinpath(*teile) if teile else wurzel
    try:
        ziel = ziel.resolve(strict=True)                        # folgt Symlinks – danach muss es noch drin liegen
        ziel.relative_to(wurzel)
    except (OSError, ValueError):
        return None
    if ziel.is_dir():
        ziel = ziel / "index.html"
    return ziel if ziel.is_file() else None
