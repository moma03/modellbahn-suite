"""Ablage auf dem Pi: mehrere Anlagen (je Spurplan und Gleisplan), ihre Versionen und Sicherungen, Einstellungen
und die Komplettsicherung.

Im Datenordner:
  einstellungen.json                         für alle Anlagen gleich
  aktiv.txt                                  die Kennung der Anlage, die Stelltisch, Editor und Planer gerade benutzen
  anlagen/<id>/anlage.json                   {name, erstellt}
  anlagen/<id>/spurplan.json                 Editor-Datei oder reiner Spurplan
  anlagen/<id>/gleisplan.omrp + .json        der Gleisplan (Zip mit layout.json) und seine Kennwerte {name, stand, zeit}
  anlagen/<id>/sicherungen/<sid>.json|.omrp (+ .name)   automatische frühere Stände, sid = <art>-<Sekunden>-<n>
  anlagen/<id>/versionen/<nr>.json           von Hand angelegte Version: {nr, zeit, kommentar, spurplan, gleisplan, …}
  anlagen/<id>/dateien/<sha256>.json|.omrp   der Inhalt der Versionen; gleiche Dateien liegen nur einmal da

Ältere Datenordner (spurplan.json usw. direkt im Ordner) werden beim Start zur ersten Anlage.

Gesichert wird, bevor ein Stand überschrieben wird. Weil der Gleisplaner selbst oft speichert, wird nicht
bei jedem Mal gesichert: Ist die neueste Sicherung der Art jünger als SICHERUNG_ABSTAND, entfällt sie;
je Art bleiben die neuesten SICHERUNG_ANZAHL. Das Wiederherstellen sichert den aktuellen Stand immer zuerst.
"""
from __future__ import annotations

import contextlib
import hashlib
import io
import json
import logging
import os
import re
import shutil
import threading
import time
import zipfile
from pathlib import Path

from gemeinsam.omrp import (MAX_GLEISPLAN, Konflikt, bereinige_name, lies_eintrag, oeffne_zip, pruefe_omrp)

log = logging.getLogger("stellwerk.ablage")

MAX_EINSTELLUNGEN = 16 * 1024
MAX_KOMPLETT = 64 * 1024 * 1024
SICHERUNG_ABSTAND = 600                  # Sekunden
SICHERUNG_ANZAHL = 20
ARTEN = ("spurplan", "gleisplan")
ENDUNG = {"spurplan": ".json", "gleisplan": ".omrp"}
ID_MUSTER = re.compile(r"^(spurplan|gleisplan)-(\d{1,12})-(\d{1,4})$")
ANLAGE_MUSTER = re.compile(r"^a\d{1,6}$")
MAX_KOMMENTAR = 500


def schreibe_atomar(pfad: Path, daten: bytes) -> None:
    """Erst eine neue Datei, dann umbenennen – beide bis auf die Karte durchgeschrieben, damit
    Stecker-Ziehen nie eine halbe oder verlorene Datei hinterlässt."""
    neu = pfad.with_suffix(pfad.suffix + ".neu")
    with open(neu, "wb") as f:
        f.write(daten)
        f.flush()
        os.fsync(f.fileno())
    os.replace(neu, pfad)
    try:
        ordner = os.open(pfad.parent, os.O_RDONLY)
    except OSError:
        return                                # Windows: Ordner lassen sich nicht öffnen
    try:
        os.fsync(ordner)
    finally:
        os.close(ordner)


def lies_json(pfad: Path):
    """JSON aus einer Datei; None, wenn sie fehlt. ValueError, wenn sie beschädigt ist (Speicherkarte!)."""
    if not pfad.exists():
        return None
    roh = pfad.read_bytes()
    try:
        return json.loads(roh)
    except (UnicodeDecodeError, ValueError) as fehler:
        raise ValueError(f"{pfad.name} ist beschädigt ({len(roh)} Bytes): {fehler}") from None


# ---------------------------------------------------------------- Prüfungen
def spurplan_aus(daten) -> dict:
    """Der reine Spurplan aus einer Editor-Datei oder einem Spurplan; ValueError, wenn es keiner ist."""
    plan = daten.get("spurplan", daten) if isinstance(daten, dict) else None
    if not isinstance(plan, dict) or "raster" not in plan or "felder" not in plan:
        raise ValueError("kein Spurplan (raster/felder fehlen)")
    return plan


def pruefe_einstellungen(werte) -> None:
    """Die Seite prüft die Werte; hier nur: ein flaches Objekt aus Zahlen, Wahrheitswerten und kurzen Texten."""
    if not isinstance(werte, dict) or not all(isinstance(k, str) and isinstance(v, (bool, int, float, str)) and
                                              len(str(v)) <= 200 for k, v in werte.items()):
        raise ValueError("Einstellungen: ein Objekt mit Zahlen, Wahrheitswerten oder kurzen Texten erwartet")


# ---------------------------------------------------------------- Ablage
class Ablage:
    def __init__(self, daten: Path, uhr=time.time):
        self.daten = daten
        self.uhr = uhr
        self.sperre = threading.RLock()
        self.einstellungen_datei = daten / "einstellungen.json"
        self.anlagen_ordner = daten / "anlagen"
        self.aktiv_datei = daten / "aktiv.txt"
        daten.mkdir(parents=True, exist_ok=True)
        self.aktiv = self._einrichten()

    # ------------------------------------------------------------ Pfade der aktiven Anlage
    def ordner(self, anlage: str | None = None) -> Path:
        return self.anlagen_ordner / (anlage or self.aktiv)

    @property
    def spurplan_datei(self) -> Path:
        return self.ordner() / "spurplan.json"

    @property
    def gleisplan_datei(self) -> Path:
        return self.ordner() / "gleisplan.omrp"

    @property
    def gleisplan_kennwerte(self) -> Path:
        return self.ordner() / "gleisplan.json"

    @property
    def sicherungen_ordner(self) -> Path:
        return self.ordner() / "sicherungen"

    def _einrichten(self) -> str:
        """Die aktive Anlage finden; einen alten Datenordner ohne Anlagen zur ersten Anlage machen."""
        with self.sperre:
            alt = self.daten / "anlagen.alt"
            if not self._kennungen() and alt.is_dir():     # beim Tauschen der Ordner unterbrochen
                shutil.rmtree(self.anlagen_ordner, ignore_errors=True)
                os.replace(alt, self.anlagen_ordner)
            vorhanden = self._kennungen()
            if not vorhanden:
                ziel = self.anlagen_ordner / "a1"
                ziel.mkdir(parents=True, exist_ok=True)
                for name in ("spurplan.json", "gleisplan.omrp", "gleisplan.json", "sicherungen"):
                    if (self.daten / name).exists():
                        os.replace(self.daten / name, ziel / name)
                name = ""
                try:
                    name = (lies_json(ziel / "gleisplan.json") or {}).get("name") or ""
                    if not name:
                        name = str(spurplan_aus(lies_json(ziel / "spurplan.json")).get("name") or "")
                except (OSError, ValueError, AttributeError):
                    pass
                self._schreibe_anlage("a1", {"name": bereinige_name(name, "Meine Anlage"), "erstellt": int(self.uhr())})
                vorhanden = ["a1"]
                log.info("Datenordner auf Anlagen umgestellt: a1 „%s“", name)
            try:
                aktiv = self.aktiv_datei.read_text(encoding="utf-8").strip()
            except OSError:
                aktiv = ""
            if aktiv not in vorhanden:
                aktiv = vorhanden[0]
                schreibe_atomar(self.aktiv_datei, aktiv.encode())
            return aktiv

    # ------------------------------------------------------------ Anlagen
    def _kennungen(self) -> list[str]:
        try:
            namen = [p.name for p in self.anlagen_ordner.iterdir() if p.is_dir() and ANLAGE_MUSTER.match(p.name)]
        except OSError:
            return []
        return sorted(namen, key=lambda n: int(n[1:]))

    def _pruefe_kennung(self, anlage: str) -> str:
        if not ANLAGE_MUSTER.match(anlage or "") or not self.ordner(anlage).is_dir():
            raise KeyError(anlage)
        return anlage

    def _schreibe_anlage(self, anlage: str, werte: dict) -> None:
        schreibe_atomar(self.ordner(anlage) / "anlage.json", json.dumps(werte, ensure_ascii=False).encode())

    def _anlage_werte(self, anlage: str) -> dict:
        try:
            w = lies_json(self.ordner(anlage) / "anlage.json")
        except (OSError, ValueError):
            w = None
        return w if isinstance(w, dict) else {}

    def anlagen(self) -> dict:
        """Alle Anlagen mit Namen, Stand und Zahl der Versionen; die aktive ist markiert."""
        with self.sperre:
            liste = []
            for a in self._kennungen():
                o, w = self.ordner(a), self._anlage_werte(a)
                zeiten = [p.stat().st_mtime for p in (o / "spurplan.json", o / "gleisplan.omrp") if p.exists()]
                spur_name = ""
                if (o / "spurplan.json").exists():
                    try:
                        spur_name = str(spurplan_aus(lies_json(o / "spurplan.json")).get("name") or "")[:200]
                    except (OSError, ValueError):
                        spur_name = "(nicht lesbar)"
                try:
                    gleis = lies_json(o / "gleisplan.json") if (o / "gleisplan.omrp").exists() else None
                except (OSError, ValueError):
                    gleis = {}
                liste.append({"id": a, "name": bereinige_name(w.get("name"), a), "aktiv": a == self.aktiv,
                              "erstellt": w.get("erstellt"), "geaendert": int(max(zeiten)) if zeiten else None,
                              "spurplan": spur_name if (o / "spurplan.json").exists() else None,
                              "gleisplan": bereinige_name((gleis or {}).get("name")) if gleis is not None else None,
                              "versionen": len(self._versionen(a))})
            return {"aktiv": self.aktiv, "anlagen": liste}

    def neue_anlage(self, name: str | None, vorlage: str | None = None) -> str:
        """Eine neue Anlage, leer oder als Kopie der jetzigen Dateien einer anderen. Zurück: ihre Kennung."""
        with self.sperre:
            if vorlage:
                self._pruefe_kennung(vorlage)
            vorhanden = self._kennungen()
            neu = f"a{max([int(a[1:]) for a in vorhanden] + [0]) + 1}"
            self.ordner(neu).mkdir(parents=True)
            if vorlage:
                for datei in ("spurplan.json", "gleisplan.omrp", "gleisplan.json"):
                    q = self.ordner(vorlage) / datei
                    if q.exists():
                        schreibe_atomar(self.ordner(neu) / datei, q.read_bytes())
            standard = f"Kopie von {self._anlage_werte(vorlage).get('name') or vorlage}" if vorlage else "Neue Anlage"
            self._schreibe_anlage(neu, {"name": bereinige_name(name, standard), "erstellt": int(self.uhr())})
        log.info("Anlage %s angelegt%s", neu, f" aus {vorlage}" if vorlage else "")
        return neu

    def benenne_anlage(self, anlage: str, name: str) -> None:
        with self.sperre:
            self._pruefe_kennung(anlage)
            name = bereinige_name(name, "")
            if not name:
                raise ValueError("Der Name darf nicht leer sein.")
            self._schreibe_anlage(anlage, {**self._anlage_werte(anlage), "name": name})

    def loesche_anlage(self, anlage: str) -> None:
        with self.sperre:
            self._pruefe_kennung(anlage)
            if anlage == self.aktiv:
                raise ValueError("Die aktive Anlage lässt sich nicht löschen – erst eine andere laden.")
            shutil.rmtree(self.ordner(anlage))
        log.info("Anlage %s gelöscht", anlage)

    def aktiviere(self, anlage: str) -> list[dict]:
        """Eine andere Anlage laden. Zurück: die Ereignisse für die Browser."""
        with self.sperre:
            self._pruefe_kennung(anlage)
            schreibe_atomar(self.aktiv_datei, anlage.encode())
            self.aktiv = anlage
            self._stand_anheben()
            info = self.gleisplan_info()
            name = self._name_aktuell("spurplan")
        log.info("Anlage %s geladen", anlage)
        return [{"typ": "anlage", "id": anlage},
                {"typ": "spurplan", "name": name or None},
                {"typ": "gleisplan", "stand": info["stand"] if info else 0, "name": info["name"] if info else None}]

    # ------------------------------------------------------------ Versionen
    def _versionen(self, anlage: str) -> list[dict]:
        ordner = self.ordner(anlage) / "versionen"
        liste = []
        try:
            dateien = list(ordner.glob("*.json"))
        except OSError:
            return []
        for pfad in dateien:
            if not pfad.stem.isdigit():
                continue
            try:
                v = lies_json(pfad)
            except (OSError, ValueError):
                continue
            if isinstance(v, dict) and v.get("nr") == int(pfad.stem):
                liste.append(v)
        liste.sort(key=lambda v: v["nr"], reverse=True)
        return liste

    def versionen(self, anlage: str) -> list[dict]:
        with self.sperre:
            self._pruefe_kennung(anlage)
            return self._versionen(anlage)

    def _ablegen(self, anlage: str, roh: bytes, endung: str) -> str:
        sha = hashlib.sha256(roh).hexdigest()
        ziel = self.ordner(anlage) / "dateien" / (sha + endung)
        if not ziel.exists():
            ziel.parent.mkdir(exist_ok=True)
            schreibe_atomar(ziel, roh)
        return sha

    def lege_version_an(self, anlage: str | None, kommentar: str | None) -> dict:
        """Den jetzigen Spurplan und Gleisplan der Anlage als Version festhalten. Zurück: die Version."""
        kommentar = "".join(c for c in (kommentar or "") if c.isprintable() or c == "\n").strip()[:MAX_KOMMENTAR]
        with self.sperre:
            anlage = self._pruefe_kennung(anlage or self.aktiv)
            o = self.ordner(anlage)
            v = {"zeit": int(self.uhr()), "kommentar": kommentar, "spurplan": None, "gleisplan": None}
            if (o / "spurplan.json").exists():
                roh = (o / "spurplan.json").read_bytes()
                v["spurplan"] = self._ablegen(anlage, roh, ".json")
                try:
                    v["spurplan_name"] = str(spurplan_aus(json.loads(roh)).get("name") or "")[:200]
                except ValueError:
                    v["spurplan_name"] = ""
            if (o / "gleisplan.omrp").exists():
                v["gleisplan"] = self._ablegen(anlage, (o / "gleisplan.omrp").read_bytes(), ".omrp")
                try:
                    k = lies_json(o / "gleisplan.json") or {}
                except (OSError, ValueError):
                    k = {}
                v["gleisplan_name"], v["gleisplan_stand"] = bereinige_name(k.get("name")), k.get("stand")
            if not v["spurplan"] and not v["gleisplan"]:
                raise ValueError("Diese Anlage ist noch leer – es gibt nichts festzuhalten.")
            alle = self._versionen(anlage)
            v["nr"] = (alle[0]["nr"] if alle else 0) + 1
            (o / "versionen").mkdir(exist_ok=True)
            schreibe_atomar(o / "versionen" / f"{v['nr']}.json", json.dumps(v, ensure_ascii=False).encode())
        log.info("Anlage %s: Version %d „%s“", anlage, v["nr"], kommentar)
        return v

    def _version(self, anlage: str, nr: int) -> dict:
        self._pruefe_kennung(anlage)
        v = next((v for v in self._versionen(anlage) if v["nr"] == nr), None)
        if not v:
            raise KeyError(nr)
        return v

    def version_datei(self, anlage: str, nr: int, art: str) -> bytes | None:
        """Spurplan (JSON) oder Gleisplan (.omrp) einer Version; None, wenn sie keinen hat."""
        with self.sperre:
            v = self._version(anlage, nr)
            sha = v.get(art)
            if not sha:
                return None
            return (self.ordner(anlage) / "dateien" / (sha + ENDUNG[art])).read_bytes()

    def version_wiederherstellen(self, anlage: str, nr: int) -> list[dict]:
        """Eine Version wird wieder der jetzige Stand der Anlage (der bisherige landet in den Sicherungen).
        Zurück: die Ereignisse für die Browser (nur, wenn es die aktive Anlage ist)."""
        with self.sperre:
            v = self._version(anlage, nr)
            o = self.ordner(anlage)
            spur = self.version_datei(anlage, nr, "spurplan")
            gleis = self.version_datei(anlage, nr, "gleisplan")
            if gleis is not None:
                pruefe_omrp(gleis)
            if spur is not None:
                spurplan_aus(json.loads(spur))
            aktiv, self.aktiv = self.aktiv, anlage           # Sicherungen und Schreiben in diese Anlage
            try:
                ereignisse = []
                if spur is not None:
                    self.sichere("spurplan", erzwingen=True)
                    schreibe_atomar(o / "spurplan.json", spur)
                    ereignisse.append({"typ": "spurplan", "name": v.get("spurplan_name") or None})
                if gleis is not None:
                    self.sichere("gleisplan", erzwingen=True)
                    ereignisse.append(self._schreibe_gleisplan(gleis, bereinige_name(v.get("gleisplan_name"))))
            finally:
                self.aktiv = aktiv
        log.info("Anlage %s: Version %d wiederhergestellt", anlage, nr)
        return ereignisse if anlage == self.aktiv else [{"typ": "anlagen"}]

    # ------------------------------------------------------------ Gleisplan
    def gleisplan_info(self) -> dict | None:
        try:
            groesse = self.gleisplan_datei.stat().st_size
        except OSError:
            return None
        try:
            k = lies_json(self.gleisplan_kennwerte)
        except (OSError, ValueError):
            k = None
        k = k if isinstance(k, dict) else {}
        stand, zeit = k.get("stand"), k.get("zeit")
        return {"name": bereinige_name(k.get("name")),
                "stand": stand if isinstance(stand, int) and stand >= 1 else 1,
                "groesse": groesse,
                "zeit": zeit if isinstance(zeit, (int, float)) else int(self.gleisplan_datei.stat().st_mtime)}

    def lies_gleisplan(self) -> tuple[bytes, dict] | None:
        with self.sperre:
            info = self.gleisplan_info()
            return (self.gleisplan_datei.read_bytes(), info) if info else None

    def _hoechster_stand(self) -> int:
        """Der Stand zählt über alle Anlagen hoch: ein Planer, der noch einen Gleisplan einer anderen Anlage offen hat,
        bekommt beim Speichern einen Konflikt, statt die geladene Anlage zu überschreiben."""
        hoechster = 0
        for a in self._kennungen():
            try:
                k = lies_json(self.ordner(a) / "gleisplan.json")
                hoechster = max(hoechster, int(k.get("stand") or 0)) if isinstance(k, dict) else hoechster
            except (OSError, ValueError, TypeError):
                pass
        return hoechster

    def _stand_anheben(self) -> None:
        """Nach dem Laden einer Anlage: ihr Gleisplan bekommt den neuesten Stand."""
        info = self.gleisplan_info()
        if info:
            schreibe_atomar(self.gleisplan_kennwerte, json.dumps(
                {"name": info["name"], "zeit": info.get("zeit"), "stand": self._hoechster_stand() + 1}, ensure_ascii=False).encode())

    def _schreibe_gleisplan(self, roh: bytes, name: str) -> dict:
        stand = self._hoechster_stand() + 1
        schreibe_atomar(self.gleisplan_datei, roh)
        schreibe_atomar(self.gleisplan_kennwerte, json.dumps(
            {"name": name, "stand": stand, "zeit": int(self.uhr())}, ensure_ascii=False).encode())
        return {"typ": "gleisplan", "stand": stand, "name": name}

    def speichere_gleisplan(self, roh: bytes, name: str | None, basis: int | None = None) -> dict:
        """Neuer Gleisplan; Konflikt, wenn der Sender auf einem älteren Stand aufbaut. Zurück: das Ereignis."""
        pruefe_omrp(roh)
        with self.sperre:
            alt = self.gleisplan_info()
            if basis is not None and alt and basis < alt["stand"]:
                raise Konflikt(alt["stand"])
            self.sichere("gleisplan")
            ereignis = self._schreibe_gleisplan(roh, bereinige_name(name))
        log.info("Gleisplan gespeichert: %s (Stand %d)", ereignis["name"], ereignis["stand"])
        return ereignis

    # ------------------------------------------------------------ Spurplan / Einstellungen
    def speichere_spurplan(self, daten) -> dict:
        plan = spurplan_aus(daten)
        with self.sperre:
            self.sichere("spurplan")
            schreibe_atomar(self.spurplan_datei, json.dumps(daten, ensure_ascii=False).encode())
        log.info("Spurplan gespeichert: %s", plan.get("name", "ohne Namen"))
        return {"typ": "spurplan", "name": plan.get("name")}

    def speichere_einstellungen(self, werte) -> dict:
        pruefe_einstellungen(werte)
        with self.sperre:
            schreibe_atomar(self.einstellungen_datei, json.dumps(werte, ensure_ascii=False).encode())
        log.info("Einstellungen gespeichert: %s", werte)
        return {"typ": "einstellungen", "werte": werte}

    # ------------------------------------------------------------ Sicherungen
    def _aktuell(self, art: str) -> Path:
        return self.spurplan_datei if art == "spurplan" else self.gleisplan_datei

    def _name_aktuell(self, art: str) -> str:
        if art == "gleisplan":
            info = self.gleisplan_info()
            return info["name"] if info else ""
        try:
            plan = spurplan_aus(lies_json(self.spurplan_datei))
            return str(plan.get("name") or "")[:200]
        except (OSError, ValueError):
            return ""

    def _liste(self, art: str) -> list[dict]:
        """Sicherungen einer Art, die neueste zuerst."""
        eintraege = []
        try:
            dateien = list(self.sicherungen_ordner.iterdir())
        except OSError:
            return []
        for pfad in dateien:
            if pfad.suffix != ENDUNG[art]:
                continue
            m = ID_MUSTER.match(pfad.stem)
            if not m or m.group(1) != art:
                continue
            try:
                groesse = pfad.stat().st_size
            except OSError:
                continue
            try:
                name = pfad.with_suffix(".name").read_text(encoding="utf-8")[:200]
            except OSError:
                name = ""
            eintraege.append({"id": pfad.stem, "art": art, "zeit": int(m.group(2)), "groesse": groesse, "name": name,
                              "_n": int(m.group(3)), "_pfad": pfad})
        eintraege.sort(key=lambda e: (e["zeit"], e["_n"]), reverse=True)
        return eintraege

    def sichere(self, art: str, erzwingen: bool = False) -> str | None:
        """Den aktuellen Stand der Art in sicherungen/ kopieren (falls es ihn gibt). Zurück: die id oder None."""
        quelle = self._aktuell(art)
        if not quelle.exists():
            return None
        with self.sperre:
            jetzt = int(self.uhr())
            vorhanden = self._liste(art)
            if not erzwingen and vorhanden and jetzt - vorhanden[0]["zeit"] < SICHERUNG_ABSTAND:
                return None
            try:
                return self._sichere_roh(art, quelle.read_bytes(), self._name_aktuell(art))
            except OSError as fehler:                # eine Sicherung darf das Speichern nie verhindern
                log.warning("Sicherung von %s nicht angelegt: %s", art, fehler)
                return None

    def _sichere_roh(self, art: str, roh: bytes, name: str) -> str | None:
        with self.sperre:
            jetzt = int(self.uhr())
            try:
                self.sicherungen_ordner.mkdir(exist_ok=True)
                n = 0
                while (self.sicherungen_ordner / f"{art}-{jetzt}-{n}{ENDUNG[art]}").exists():
                    n += 1
                kennung = f"{art}-{jetzt}-{n}"
                schreibe_atomar(self.sicherungen_ordner / (kennung + ENDUNG[art]), roh)
                schreibe_atomar(self.sicherungen_ordner / (kennung + ".name"), name.encode())
            except OSError as fehler:                # eine Sicherung darf das Speichern nie verhindern
                log.warning("Sicherung von %s nicht angelegt: %s", art, fehler)
                return None
            for alt in self._liste(art)[SICHERUNG_ANZAHL:]:
                for pfad in (alt["_pfad"], alt["_pfad"].with_suffix(".name")):
                    try:
                        pfad.unlink()
                    except OSError:
                        pass
            return kennung

    def sicherungen(self) -> list[dict]:
        with self.sperre:
            alle = [e for art in ARTEN for e in self._liste(art)]
        alle.sort(key=lambda e: (e["zeit"], e["_n"]), reverse=True)
        return [{k: e[k] for k in ("id", "art", "zeit", "groesse", "name")} for e in alle]

    def stelle_wieder_her(self, kennung: str) -> dict:
        """Eine Sicherung zum aktuellen Stand machen; KeyError, wenn es sie nicht gibt, ValueError, wenn sie unbrauchbar ist.
        Zurück: das Ereignis für die Browser."""
        m = ID_MUSTER.match(kennung or "")
        if not m:
            raise KeyError(kennung)
        art = m.group(1)
        with self.sperre:
            pfad = self.sicherungen_ordner / (kennung + ENDUNG[art])
            if not pfad.is_file():
                raise KeyError(kennung)
            roh = pfad.read_bytes()
            try:
                name = pfad.with_suffix(".name").read_text(encoding="utf-8")
            except OSError:
                name = ""
            if art == "gleisplan":
                pruefe_omrp(roh)
            else:
                try:
                    plan = spurplan_aus(json.loads(roh))
                except ValueError:
                    raise ValueError("Die Sicherung ist beschädigt.") from None
            self.sichere(art, erzwingen=True)
            if art == "gleisplan":
                ereignis = self._schreibe_gleisplan(roh, bereinige_name(name))
            else:
                schreibe_atomar(self.spurplan_datei, roh)
                ereignis = {"typ": "spurplan", "name": plan.get("name")}
        log.info("Sicherung %s wiederhergestellt", kennung)
        return ereignis

    # ------------------------------------------------------------ Ordner tauschen (Sicherung des Hubs, ohne Größengrenze)
    @contextlib.contextmanager
    def _daneben(self):
        """Ein leerer Ordner im Datenordner (gleiches Dateisystem, damit Umbenennen genügt); danach wieder weg."""
        neu = self.daten / "einspielen.neu"
        shutil.rmtree(neu, ignore_errors=True)
        neu.mkdir()
        try:
            yield neu
        finally:
            shutil.rmtree(neu, ignore_errors=True)

    def ordner_einspielen(self, quelle: Path) -> list[dict]:
        """Aus einem Datenordner (auch einem alten ohne Anlagen): kopieren, prüfen, dann tauschen. ValueError, wenn er nicht
        passt; bei jedem Fehler bleibt alles, wie es war. Zurück: die Ereignisse für die Browser."""
        with self.sperre, self._daneben() as neu:
            for name in ("anlagen", "aktiv.txt", "einstellungen.json", "spurplan.json", "gleisplan.omrp", "gleisplan.json",
                         "sicherungen"):
                if (quelle / name).is_dir():
                    shutil.copytree(quelle / name, neu / name)
                elif (quelle / name).exists():
                    shutil.copyfile(quelle / name, neu / name)
            kopie = Ablage(neu, self.uhr)                  # baut einen alten Ordner um
            einst = None
            for datei, pruefe in ((kopie.spurplan_datei, lambda p: spurplan_aus(lies_json(p))),
                                  (kopie.gleisplan_datei, lambda p: pruefe_omrp(p.read_bytes())),
                                  (kopie.einstellungen_datei, lambda p: pruefe_einstellungen(lies_json(p)))):
                if datei.exists():
                    try:
                        pruefe(datei)
                    except ValueError as fehler:
                        raise ValueError(f"{datei.name}: {fehler}") from None
            if kopie.einstellungen_datei.exists():
                einst = lies_json(kopie.einstellungen_datei)
            return self._tausche(kopie, einst)

    def _tausche(self, kopie: "Ablage", einst: dict | None) -> list[dict]:
        """Die Anlagen aus `kopie` an die Stelle der jetzigen setzen (Sperre ist gehalten)."""
        # der überschriebene Stand landet in den Sicherungen, und der Gleisplan gilt als neuer als der jetzige
        for art in ARTEN:
            if self._aktuell(art).exists():
                kopie._sichere_roh(art, self._aktuell(art).read_bytes(), self._name_aktuell(art))
        hoechster = max(self._hoechster_stand(), kopie._hoechster_stand())
        info = kopie.gleisplan_info()
        if info:
            schreibe_atomar(kopie.gleisplan_kennwerte, json.dumps(
                {"name": info["name"], "zeit": info.get("zeit"), "stand": hoechster + 1}, ensure_ascii=False).encode())
        dateien = {self.aktiv_datei: kopie.aktiv.encode()}
        if einst is not None:
            dateien[self.einstellungen_datei] = json.dumps(einst, ensure_ascii=False).encode()
        vorher = {p: p.read_bytes() if p.exists() else None for p in dateien}
        alt = self.daten / "anlagen.alt"
        shutil.rmtree(alt, ignore_errors=True)
        os.replace(self.anlagen_ordner, alt)
        try:
            os.replace(kopie.anlagen_ordner, self.anlagen_ordner)
            for pfad, inhalt in dateien.items():
                schreibe_atomar(pfad, inhalt)
        except BaseException:
            shutil.rmtree(self.anlagen_ordner, ignore_errors=True)
            os.replace(alt, self.anlagen_ordner)
            for pfad, inhalt in vorher.items():
                if inhalt is None:
                    pfad.unlink(missing_ok=True)
                elif not pfad.exists() or pfad.read_bytes() != inhalt:
                    schreibe_atomar(pfad, inhalt)
            raise
        shutil.rmtree(alt, ignore_errors=True)
        self.aktiv = kopie.aktiv
        info = self.gleisplan_info()
        ereignisse = [{"typ": "anlage", "id": self.aktiv}, {"typ": "spurplan", "name": self._name_aktuell("spurplan") or None},
                      {"typ": "gleisplan", "stand": info["stand"] if info else 0, "name": info["name"] if info else None}]
        if einst is not None:
            ereignisse.append({"typ": "einstellungen", "werte": einst})
        return ereignisse

    # ------------------------------------------------------------ Komplettsicherung
    def komplett(self) -> bytes:
        """Alles in einem Zip: oben die aktive Anlage (spurplan.json, gleisplan.omrp + gleisplan.json mit dem Namen) und
        einstellungen.json wie früher, dazu unter anlagen/ alle Anlagen mit Versionen und aktiv.txt."""
        puffer = io.BytesIO()
        with self.sperre, zipfile.ZipFile(puffer, "w", zipfile.ZIP_DEFLATED) as z:
            for pfad in sorted(self.anlagen_ordner.rglob("*")):
                if pfad.is_file() and not pfad.name.endswith(".neu"):
                    z.write(pfad, pfad.relative_to(self.daten).as_posix())
            z.writestr("aktiv.txt", self.aktiv)
            for datei in (self.spurplan_datei, self.einstellungen_datei):
                if datei.exists():
                    z.writestr(datei.name, datei.read_bytes())
            info = self.gleisplan_info()
            if info:
                z.writestr("gleisplan.omrp", self.gleisplan_datei.read_bytes())
                z.writestr("gleisplan.json", json.dumps({"name": info["name"]}, ensure_ascii=False))
        return puffer.getvalue()

    def pruefe_komplett(self, roh: bytes) -> tuple:
        """Eine Komplettsicherung lesen und prüfen, ohne etwas zu schreiben; ValueError, wenn sie sich nicht einspielen ließe.
        → (spurplan, einstellungen, gleisplan, gleisplan_name, dateien unter anlagen/, aktive Anlage)"""
        with oeffne_zip(roh, MAX_KOMPLETT) as z:
            namen = set(z.namelist())
            spur = einst = gleis = None
            gleis_name = None
            if "spurplan.json" in namen:
                try:
                    spur = json.loads(lies_eintrag(z, "spurplan.json", MAX_GLEISPLAN))
                    spurplan_aus(spur)
                except ValueError as fehler:
                    raise ValueError(f"spurplan.json: {fehler}") from None
            if "einstellungen.json" in namen:
                try:
                    einst = json.loads(lies_eintrag(z, "einstellungen.json", MAX_EINSTELLUNGEN))
                    pruefe_einstellungen(einst)
                except ValueError as fehler:
                    raise ValueError(f"einstellungen.json: {fehler}") from None
            if "gleisplan.omrp" in namen:
                gleis = lies_eintrag(z, "gleisplan.omrp", MAX_GLEISPLAN)
                try:
                    pruefe_omrp(gleis)
                except ValueError as fehler:
                    raise ValueError(f"gleisplan.omrp: {fehler}") from None
                if "gleisplan.json" in namen:
                    try:
                        k = json.loads(lies_eintrag(z, "gleisplan.json", MAX_EINSTELLUNGEN))
                        gleis_name = k.get("name") if isinstance(k, dict) else None
                    except ValueError:
                        gleis_name = None
            baum = {}
            for info in z.infolist():
                teile = info.filename.split("/")
                if teile[0] != "anlagen" or info.is_dir():
                    continue
                if len(teile) < 3 or not ANLAGE_MUSTER.match(teile[1]) or any(t in ("", ".", "..") for t in teile):
                    raise ValueError(f"unerwarteter Eintrag {info.filename}")
                baum[info.filename] = lies_eintrag(z, info.filename, MAX_GLEISPLAN)
            aktiv_neu = None
            if baum:
                if "aktiv.txt" in namen:
                    aktiv_neu = lies_eintrag(z, "aktiv.txt", 64).decode("utf-8", "replace").strip()
                kennungen = {n.split("/")[1] for n in baum}
                if aktiv_neu not in kennungen:
                    aktiv_neu = sorted(kennungen, key=lambda n: int(n[1:]))[0]
            if spur is None and einst is None and gleis is None and not baum:
                raise ValueError("Die Datei enthält nichts, was das Stellwerk kennt (spurplan.json, gleisplan.omrp, einstellungen.json).")
        return spur, einst, gleis, gleis_name, baum, aktiv_neu

    def komplett_einspielen(self, roh: bytes) -> list[dict]:
        """Alles aus einer Komplettsicherung zurückspielen. Erst wird alles geprüft, dann geschrieben.
        ValueError (mit verständlichem Text), wenn etwas nicht stimmt. Zurück: die Ereignisse für die Browser."""
        spur, einst, gleis, gleis_name, baum, aktiv_neu = self.pruefe_komplett(roh)
        ereignisse = []
        if baum:                       # ganze Anlagen: erst daneben aufbauen, dann die Ordner tauschen
            with self.sperre, self._daneben() as neu:
                for name, inhalt in baum.items():
                    ziel = neu / name
                    ziel.parent.mkdir(parents=True, exist_ok=True)
                    ziel.write_bytes(inhalt)
                (neu / "aktiv.txt").write_text(aktiv_neu, encoding="utf-8")
                ereignisse = self._tausche(Ablage(neu, self.uhr), einst)
            log.info("Komplettsicherung mit %d Dateien aus anlagen/ zurückgespielt", len(baum))
            return ereignisse
        with self.sperre:
            if spur is not None:
                self.sichere("spurplan", erzwingen=True)
                schreibe_atomar(self.spurplan_datei, json.dumps(spur, ensure_ascii=False).encode())
                ereignisse.append({"typ": "spurplan", "name": spurplan_aus(spur).get("name")})
            if gleis is not None:
                self.sichere("gleisplan", erzwingen=True)
                ereignisse.append(self._schreibe_gleisplan(gleis, bereinige_name(gleis_name)))
            if einst is not None:
                schreibe_atomar(self.einstellungen_datei, json.dumps(einst, ensure_ascii=False).encode())
                ereignisse.append({"typ": "einstellungen", "werte": einst})
        log.info("Komplettsicherung zurückgespielt (%d Teile)", len(ereignisse))
        return ereignisse
