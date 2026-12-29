"""Ablage der Sicherungen: je Sicherung ein Ordner mit den Originalantworten der MS2, nie überschrieben.

    <zeit>_<uid>/sicherung.json   Angaben und SHA-256 jeder Datei
                 lokliste.txt     Antwort auf `lokliste`, Byte für Byte
                 loks/01.txt …    Antwort auf `lokinfo`, Byte für Byte
                 mitschnitt.log   alle CAN-Rahmen (candump -L)
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import tempfile
import time
import zipfile
from pathlib import Path

from . import lokdaten
from .sicherung import Ergebnis

KENNUNG = re.compile(r"\d{8}-\d{6}_[0-9A-F]{8}(?:-\d+)?")


class Archiv:
    def __init__(self, ordner: Path):
        self.ordner = Path(ordner) / "sicherungen"

    def ablegen(self, e: Ergebnis, mitschnitt: list[str]) -> str:
        self.ordner.mkdir(parents=True, exist_ok=True)
        dateien = {"lokliste.txt": e.liste, "mitschnitt.log": ("\n".join(mitschnitt) + "\n").encode()}
        loks = []
        for i, l in enumerate(e.loks, 1):
            datei = f"loks/{i:02d}.txt"
            dateien[datei] = l.info
            loks.append({"name": lokdaten.als_text(l.name), "datei": datei})
        angaben = {"format": 1, "zeit": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "uid": f"{e.ms2.uid:08X}",
                   "software": "%d.%d" % e.ms2.version, "typ": f"0x{e.ms2.typ:04X}", "geprueft": e.geprueft,
                   "namen": [lokdaten.als_text(n) for n in lokdaten.namen(e.liste)], "loks": loks,
                   "hinweise": e.hinweise, "sha256": {n: hashlib.sha256(b).hexdigest() for n, b in dateien.items()}}
        dateien["sicherung.json"] = json.dumps(angaben, ensure_ascii=False, indent=1).encode()
        # erst vollständig daneben schreiben, dann umbenennen: eine halbe Sicherung erscheint nie im Archiv
        neben = Path(tempfile.mkdtemp(prefix=".neu-", dir=self.ordner))
        try:
            (neben / "loks").mkdir()
            for n, b in dateien.items():
                with open(neben / n, "wb") as f:
                    f.write(b)
                    f.flush()
                    os.fsync(f.fileno())
            os.chmod(neben, 0o755)
            stamm = f"{time.strftime('%Y%m%d-%H%M%S')}_{e.ms2.uid:08X}"
            kennung, nr = stamm, 1
            while (self.ordner / kennung).exists():
                nr += 1
                kennung = f"{stamm}-{nr}"
            os.rename(neben, self.ordner / kennung)
        except BaseException:
            shutil.rmtree(neben, ignore_errors=True)
            raise
        return kennung

    def pfad(self, kennung: str) -> Path:
        p = self.ordner / kennung
        if not KENNUNG.fullmatch(kennung) or not (p / "sicherung.json").is_file():
            raise KeyError(kennung)
        return p

    def angaben(self, kennung: str) -> dict:
        p = self.pfad(kennung)
        a = json.loads((p / "sicherung.json").read_text("utf-8"))
        a["kennung"] = kennung
        a["unversehrt"] = all((p / n).is_file() and hashlib.sha256((p / n).read_bytes()).hexdigest() == h
                              for n, h in a["sha256"].items())
        return a

    def alle(self) -> list[dict]:
        if not self.ordner.is_dir():
            return []
        raus = []
        for p in sorted(self.ordner.iterdir(), reverse=True):
            if KENNUNG.fullmatch(p.name) and (p / "sicherung.json").is_file():
                a = self.angaben(p.name)
                raus.append({k: a[k] for k in ("kennung", "zeit", "uid", "software", "geprueft", "unversehrt")}
                            | {"anzahl": len(a["namen"]), "vollstaendig": bool(a["loks"]) or not a["namen"]})
        return raus

    def lok_infos(self, kennung: str) -> dict[str, bytes]:
        p = self.pfad(kennung)
        return {l["name"]: (p / l["datei"]).read_bytes() for l in self.angaben(kennung)["loks"]}

    def ansehen(self, kennung: str) -> dict:
        a = self.angaben(kennung)
        a["loks"] = [{"name": n, "felder": lokdaten.einstellungen(b), "funktionen": lokdaten.funktionen(b),
                      "original": lokdaten.als_text(b)} for n, b in self.lok_infos(kennung).items()]
        del a["sha256"]
        return a

    def vergleichen(self, alt: str, neu: str) -> dict:
        a, b = self.lok_infos(alt), self.lok_infos(neu)
        geaendert = [{"name": n, "felder": u} for n in b if n in a and (u := lokdaten.unterschiede(a[n], b[n]))]
        return {"alt": alt, "neu": neu, "weg": [n for n in a if n not in b], "dazu": [n for n in b if n not in a],
                "geaendert": geaendert}

    def als_zip(self, kennung: str) -> bytes:
        p, puffer = self.pfad(kennung), io.BytesIO()
        with zipfile.ZipFile(puffer, "w", zipfile.ZIP_DEFLATED) as z:
            for d in sorted(p.rglob("*")):
                if d.is_file():
                    z.write(d, f"{kennung}/{d.relative_to(p)}")
        return puffer.getvalue()

    def hat_geprueft(self, uid: int) -> bool:
        return any(s["uid"] == f"{uid:08X}" and s["geprueft"] and s["unversehrt"] for s in self.alle())
