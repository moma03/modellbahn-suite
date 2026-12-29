"""Die Aufträge am Bus (sichern, proben, schreiben). Es läuft immer höchstens einer; dazwischen ist der Bus frei."""
from __future__ import annotations

import threading
import traceback
from pathlib import Path
from typing import Callable

from . import aktualisierung, flashen, sicherung
from .archiv import Archiv
from .bus import Verloren
from .can import Gesperrt, Waechter, nur_bootloader, nur_lesen

ABGEBROCHEN = "Der Auftrag ist abgebrochen; an der MS2 wurde nichts verändert und nichts abgelegt."
BEIM_SCHREIBEN = ("Das Schreiben ist abgebrochen: Wurde schon ein Block geschrieben, ist das Programm der MS2 jetzt "
                  "unvollständig und sie bleibt im Bootloader. Sie ist damit nicht verloren – im Bootloader lassen "
                  "(oder mit gedrücktem Drehgeber neu einstecken), dann noch einmal Probe und Schreiben.")


class Ablehnung(Exception):
    def __init__(self, text: str, status: int = 409):
        super().__init__(text)
        self.status = status


class Auftraege:
    def __init__(self, bus_oeffnen: Callable[[str], object], daten: Path, firmware: Path, *, update_erlaubt=False,
                 simulation=False, zeiten: dict | None = None, flash_zeiten: dict | None = None):
        self.bus_oeffnen, self.archiv, self.firmware = bus_oeffnen, Archiv(daten), Path(firmware)
        self.update_erlaubt, self.simulation = update_erlaubt, simulation
        self.zeiten, self.flash_zeiten = zeiten or {}, flash_zeiten or {}
        self.auftrag: dict | None = None
        self.probe: dict | None = None    # MS2 und Datei der letzten geglückten Probe
        self._schloss = threading.Lock()

    def stand(self) -> dict:
        a = self.auftrag
        return {"simulation": self.simulation, "update_erlaubt": self.update_erlaubt, "probe": self.probe,
                "auftrag": a and {**a, "log": list(a["log"])}, "sicherungen": self.archiv.alle()}

    def starten(self, art: str, erlaubt, arbeit: Callable[[object, list, Callable], dict]) -> None:
        with self._schloss:
            if self.auftrag and self.auftrag["laeuft"]:
                raise Ablehnung("Es läuft schon ein Auftrag.")
            a = self.auftrag = {"art": art, "laeuft": True, "ok": None, "fehler": None, "ergebnis": None, "log": []}

        def lauf() -> None:
            bus = None
            try:
                bus, rahmen = self.bus_oeffnen(art), []
                a["ergebnis"] = arbeit(Waechter(bus, erlaubt, rahmen), rahmen, a["log"].append)
                a["ok"] = True
            except Verloren as fehler:
                a["ok"], a["fehler"] = False, f"{fehler} {BEIM_SCHREIBEN if art == 'schreiben' else ABGEBROCHEN}"
            except (sicherung.Abbruch, flashen.Abbruch, Gesperrt, OSError) as fehler:
                a["ok"], a["fehler"] = False, str(fehler)
            except Exception as fehler:
                traceback.print_exc()
                a["ok"], a["fehler"] = False, f"Unerwarteter Fehler: {fehler}"
            finally:
                if bus:
                    bus.schliessen()
                a["laeuft"] = False
        threading.Thread(target=lauf, daemon=False).start()

    def sichern(self, d: dict) -> None:
        if d.get("gleis_an") is not True:
            raise Ablehnung("Bitte zuerst bestätigen, dass die Anlage eingeschaltet ist.", 400)
        nur_liste = d.get("nur_liste") is True

        def arbeit(bus, rahmen, melden):
            e = sicherung.sichern(bus, nur_liste=nur_liste, melden=melden, **self.zeiten)
            return {"kennung": self.archiv.ablegen(e, rahmen)}
        self.starten("liste" if nur_liste else "sichern", nur_lesen, arbeit)

    def _abbild(self, datei) -> aktualisierung.Abbild:
        for a in aktualisierung.abbilder(self.firmware):
            if a.datei == datei:
                return a
        raise Ablehnung("Diese Firmware-Datei gibt es nicht.", 404)

    def _update_pruefen(self) -> None:
        if not self.update_erlaubt:
            raise Ablehnung("Aktualisieren ist ausgeschaltet. Dafür die Option update_erlauben setzen (HUB_MS2_UPDATE_ERLAUBEN=1).", 403)

    def update_probe(self, d: dict) -> None:
        self._update_pruefen()
        abbild = self._abbild(d.get("datei"))

        def arbeit(bus, rahmen, melden):
            self.probe = None
            uid = aktualisierung.probe(bus, abbild, melden, **self.flash_zeiten)
            self.probe = {"uid": f"{uid:08X}", "datei": abbild.datei, "sha256": abbild.sha256, "version": abbild.version,
                          "gesichert": self.archiv.hat_geprueft(uid), "erprobt": abbild.typ in aktualisierung.ERPROBT}
            return dict(self.probe)
        self.starten("probe", nur_bootloader, arbeit)

    def update_schreiben(self, d: dict) -> None:
        self._update_pruefen()
        p = self.probe
        if not p:
            raise Ablehnung("Zuerst muss die Probe klappen.")
        abbild = self._abbild(p["datei"])
        if abbild.sha256 != p["sha256"]:
            raise Ablehnung("Die Firmware-Datei hat sich seit der Probe geändert. Bitte die Probe wiederholen.")
        if d.get("uid") != p["uid"]:
            raise Ablehnung("Die eingegebene Seriennummer passt nicht zur MS2 aus der Probe.", 400)
        if not self.archiv.hat_geprueft(int(p["uid"], 16)) and d.get("ohne_sicherung") is not True:
            raise Ablehnung("Von dieser MS2 gibt es keine geprüfte Sicherung.")

        def arbeit(bus, rahmen, melden):
            self.probe = None
            aktualisierung.schreiben(bus, int(p["uid"], 16), abbild, melden, **self.flash_zeiten)
            return {"uid": p["uid"], "version": abbild.version}
        self.starten("schreiben", nur_bootloader, arbeit)

    def firmware_liste(self) -> list[dict]:
        return [{"datei": a.datei, "version": a.version, "typ": f"0x{a.typ:04X}", "groesse": a.groesse,
                 "erprobt": a.typ in aktualisierung.ERPROBT} for a in aktualisierung.abbilder(self.firmware)]
