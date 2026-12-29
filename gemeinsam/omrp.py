"""Gleisplan-Dateien (.omrp: Zip mit layout.json), geteilt von Stellwerk und Modul Gleisplan: prüfen und der
Konflikt des X-Stand-Verfahrens. Fremde Dateien sind misstrauisch zu behandeln (VERTRAG.md)."""
from __future__ import annotations

import io
import json
import zipfile

MAX_GLEISPLAN = 20 * 1024 * 1024         # .omrp-Datei und layout.json darin
MAX_ZIP_ENTPACKT = 200 * 1024 * 1024     # Summe aller Einträge laut Zip-Verzeichnis (Zip-Bomben)
MAX_ZIP_EINTRAEGE = 10000


class Konflikt(Exception):
    """Der Server hat einen neueren Gleisplan, als der Sender kennt."""

    def __init__(self, stand: int):
        super().__init__("neuerer Stand auf dem Pi")
        self.stand = stand


def lies_eintrag(z: zipfile.ZipFile, name: str, grenze: int) -> bytes:
    """Ein Zip-Eintrag, höchstens `grenze` Bytes – gemessen am Entpackten, nicht an den Angaben im Kopf."""
    try:
        info = z.getinfo(name)
    except KeyError:
        raise ValueError(f"{name} fehlt") from None
    if info.flag_bits & 0x1:
        raise ValueError(f"{name} ist verschlüsselt")
    if info.file_size > grenze:
        raise ValueError(f"{name} ist zu groß")
    with z.open(info) as f:
        roh = f.read(grenze + 1)
    if len(roh) > grenze:
        raise ValueError(f"{name} ist zu groß")
    return roh


def oeffne_zip(roh: bytes, grenze: int = MAX_GLEISPLAN) -> zipfile.ZipFile:
    if len(roh) > grenze:
        raise ValueError(f"zu groß (höchstens {grenze // (1024 * 1024)} MB)")
    try:
        z = zipfile.ZipFile(io.BytesIO(roh))
    except (zipfile.BadZipFile, OSError, ValueError, NotImplementedError):
        raise ValueError("kein gültiges Zip") from None
    infos = z.infolist()
    if len(infos) > MAX_ZIP_EINTRAEGE or sum(i.file_size for i in infos) > MAX_ZIP_ENTPACKT:
        raise ValueError("Zip ist zu umfangreich")
    return z


def pruefe_omrp(roh: bytes) -> None:
    """Ein Gleisplan ist ein Zip mit layout.json (gültiges JSON); sonst ValueError."""
    with oeffne_zip(roh) as z:
        try:
            json.loads(lies_eintrag(z, "layout.json", MAX_GLEISPLAN))
        except ValueError as fehler:
            if "layout.json" in str(fehler):
                raise ValueError(f"kein Gleisplan: {fehler}") from None
            raise ValueError("kein Gleisplan: layout.json ist kein gültiges JSON") from None


def bereinige_name(name: str | None, standard: str = "Gleisplan") -> str:
    name = "".join(c for c in (name or "") if c.isprintable()).strip()[:200]
    return name or standard
