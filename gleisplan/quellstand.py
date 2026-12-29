#!/usr/bin/env python3
"""Fingerabdruck der Planer-Quellen. bauen.sh schreibt ihn nach web/version.json, ein Test vergleicht ihn.

    python3 gleisplan/quellstand.py            ausgeben
    python3 gleisplan/quellstand.py --merken   nach web/version.json schreiben
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

HIER = Path(__file__).resolve().parent
# was in den Build eingeht
QUELLEN = ("src", "library", "public", "index.html", "package.json", "package-lock.json", "tsconfig.json",
           "vite.config.ts")


def quellstand(planer: Path = HIER / "planer") -> str:
    summe = hashlib.sha256()
    for name in QUELLEN:
        wurzel = planer / name
        dateien = [wurzel] if wurzel.is_file() else sorted(p for p in wurzel.rglob("*") if p.is_file())
        for p in dateien:
            if p.name.startswith("."):
                continue
            summe.update(p.relative_to(planer).as_posix().encode() + b"\0")
            summe.update(hashlib.sha256(p.read_bytes()).digest())
    return summe.hexdigest()


if __name__ == "__main__":
    if "--merken" in sys.argv:
        (HIER / "web" / "version.json").write_text(json.dumps({"quelle": quellstand()}) + "\n", encoding="utf-8")
    else:
        print(quellstand())
