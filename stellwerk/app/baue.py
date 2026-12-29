#!/usr/bin/env python3
"""Baut die Weboberflächen des Stellwerks.

1. erzeugt den Kachelsatz (../kacheln/erzeuge_kacheln.py)
2. setzt Seiten-CSS, Kachel-CSS, Skripte, Kacheln und Beispieldaten in die Vorlagen ein
   und schreibt Seiten, die auch ohne Server im Browser laufen (im selben Ordner wie kacheln.js):
     ../Stelltisch.html          Stelltisch (Demo-Spurplan oder gespeicherte Spurplan-Datei)
     ../Stelltisch-Editor.html   Stelltisch-Editor: Topologie importieren, Schnitte, Platzieren, Router
     ../index.html, ../Hilfe.html, ../Einstellungen.html   Start, Hilfe, Einstellungen
   Jede Seite bindet mit /*{{KOPF:Titel}}*/ die gemeinsame Kopfleiste (kopf.html) ein.

Aufruf: python3 baue.py   (nur Standardbibliothek)
"""
import hashlib
import importlib.util
import json
import re
from pathlib import Path

HIER = Path(__file__).resolve().parent
WURZEL = HIER.parent
KACHELN = WURZEL / "kacheln"


def _generator():
    spec = importlib.util.spec_from_file_location("erzeuge_kacheln", KACHELN / "erzeuge_kacheln.py")
    modul = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(modul)
    return modul


def js(obj):
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")


def setze_ein(vorlage, werte):
    def ersetze(treffer):
        schluessel = treffer.group(1)
        if schluessel.startswith("KOPF:"):
            return (HIER / "kopf.html").read_text(encoding="utf-8").replace("{{TITEL}}", schluessel[5:])
        if schluessel.startswith("JS:"):
            return (HIER / schluessel[3:]).read_text(encoding="utf-8").replace("</script", "<\\/script")
        return werte[schluessel]
    return re.sub(r"/\*\{\{([A-Z_]+|JS:[\w.-]+|KOPF:[\w -]+)\}\}\*/(?:null)?", ersetze, vorlage)


def bauen():
    generator = _generator()
    kacheln = generator.erzeugen()
    # Der Kachelsatz (über 800 KB) liegt einmal neben den Seiten statt in jeder; ?v= macht ihn dauerhaft cachebar
    kachel_js = "const KACHELN = " + js(kacheln) + ";\n"
    (WURZEL / "kacheln.js").write_text(kachel_js, encoding="utf-8")
    werte = {
        "SEITE_CSS": (HIER / "seite.css").read_text(encoding="utf-8"),
        "DECODER_CSS": (HIER / "decoder.css").read_text(encoding="utf-8"),
        "TISCH_CSS": (HIER / "tisch.css").read_text(encoding="utf-8"),
        "SZENEN_CSS": (HIER / "szenen.css").read_text(encoding="utf-8"),
        "KACHEL_CSS": generator.CSS,
        "KACHELN_SRC": "kacheln.js?v=" + hashlib.sha256(kachel_js.encode()).hexdigest()[:10],
        "HILFE": js([{"datei": d.name, "text": d.read_text(encoding="utf-8")} for d in sorted((WURZEL / "hilfe").glob("*.md"))]),
        "PLAN": js(json.loads((HIER / "demo-spurplan.json").read_text(encoding="utf-8"))),
        "BEISPIEL": js(json.loads((HIER / "beispiel-oval.topology.json").read_text(encoding="utf-8"))),
    }
    for vorlage, ziel in (("start.html", "index.html"), ("stelltisch.html", "Stelltisch.html"), ("editor.html", "Stelltisch-Editor.html"),
                          ("hilfe.html", "Hilfe.html"), ("einstellungen.html", "Einstellungen.html")):
        pfad = HIER / vorlage
        if not pfad.exists():
            continue
        (WURZEL / ziel).write_text(setze_ein(pfad.read_text(encoding="utf-8"), werte), encoding="utf-8")
        print(f"geschrieben: {WURZEL / ziel}")


if __name__ == "__main__":
    bauen()
