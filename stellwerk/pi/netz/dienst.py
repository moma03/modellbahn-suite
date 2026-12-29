"""Verbindet Einstellungen, Entscheidungslogik und System; liefert dem Webserver Stand und Einstellungen."""
from __future__ import annotations

import ipaddress
import logging
import socket
import threading
import time
from pathlib import Path

from . import konfig as kf
from .system import linklocal_aus_mac
from .zustand import Beobachtung, Netzwaechter

log = logging.getLogger("netz.dienst")


class Dienst:
    def __init__(self, system, konfig_pfad: Path, ifaces_ordner: Path, uhr=time.monotonic):
        self.system = system
        self.konfig_pfad = Path(konfig_pfad)
        self.ifaces = Path(ifaces_ordner)
        self.uhr = uhr
        self.sperre = threading.RLock()
        self.konfig = kf.lade(self.konfig_pfad)
        self.waechter = Netzwaechter(self.konfig, uhr())
        self.beob = Beobachtung()
        self.freigegeben: set[str] = set()
        self._ifaces_bekannt: set[str] = set()
        self._anwenden_offen = 0
        self.hostname = socket.gethostname().split(".")[0].lower()

    # ------------------------------------------------------------ Schleife
    def tick(self) -> None:
        with self.sperre:
            b = self.system.beobachte()
            self.beob = b
            if b.lan_name and b.lan_name not in self._ifaces_bekannt:
                self._ifaces_bekannt.add(b.lan_name)
                self._interfaces_abgleichen(b.lan_name)
            aktionen = self.waechter.tick(self.uhr(), b)
            for a in aktionen:
                log.info("Aktion %s", a.art)
                self.system.ausfuehren(a)
            if self.waechter.hs_phase == "aus":
                self.freigegeben.clear()

    def _interfaces_abgleichen(self, name: str) -> None:
        """Hat jemand anderes (dietpi-network) die Datei geschrieben, gelten deren Werte; sonst schreiben wir sie."""
        pfad = self.ifaces / f"{name}.conf"
        try:
            text = pfad.read_text("utf-8")
        except OSError:
            text = ""
        if text and not kf.hat_marke(text):
            fremd = kf.lese_interfaces(text, name)
            if fremd is not None and fremd != self.konfig.lan:
                log.info("%s wurde von außen geändert – übernehme %s", pfad, fremd.art)
                self.konfig = kf.Konfig(fremd, self.konfig.wlan, self.konfig.hotspot, self.konfig.land)
                kf.speichere(self.konfig_pfad, self.konfig)
                self.waechter.konfig = self.konfig
        self._interfaces_schreiben(name)

    def _interfaces_schreiben(self, name: str) -> None:
        pfad = self.ifaces / f"{name}.conf"
        neu = kf.interfaces_text(name, self.konfig.lan)
        try:
            if pfad.exists() and pfad.read_text("utf-8") == neu:
                return
            kf.schreibe_atomar(pfad, neu.encode("utf-8"), 0o644)
        except OSError as e:
            log.warning("%s nicht schreibbar: %s", pfad, e)

    # ------------------------------------------------------------ Einstellungen
    def einstellungen(self) -> dict:
        with self.sperre:
            d = self.konfig.als_dict(wlan_passwort=False)
            d["wlan"]["passwortGesetzt"] = bool(self.konfig.wlan.passwort)
            return d

    def speichere(self, daten) -> None:
        """Prüft und speichert; angewendet wird erst gleich danach, damit die Antwort noch bei der Seite ankommt."""
        with self.sperre:
            neu = kf.pruefe(daten, self.konfig)
            kf.speichere(self.konfig_pfad, neu)
            self.konfig = neu
            if self.beob.lan_name:
                self._interfaces_schreiben(self.beob.lan_name)
            self._anwenden_offen += 1
        t = threading.Timer(1.0, self._anwenden, [neu])
        t.daemon = True
        t.start()

    def _anwenden(self, neu: kf.Konfig) -> None:
        with self.sperre:
            self._anwenden_offen -= 1
            self.waechter.konfig_geaendert(neu)

    # ------------------------------------------------------------ Anzeige
    def stand(self, client_ip: str = "") -> dict:
        with self.sperre:
            b, w, k = self.beob, self.waechter, self.konfig
            wlan_fehler = w.meldung.get("wlan", ("", ""))[1]
            namen = ["stellwerk.local"]
            if self.hostname and self.hostname != "stellwerk":
                namen.append(f"{self.hostname}.local")
            for adr in (b.adresse, b.wlan_adresse):
                if adr:
                    namen.append(adr.split("/")[0])
            if w.hs_phase == "an":
                namen.append(kf.HOTSPOT_ADRESSE)
            if b.linklocal and b.lan_mac:
                namen.append(linklocal_aus_mac(b.lan_mac).split("/")[0])
            ueber_hotspot = False
            try:
                ueber_hotspot = ipaddress.ip_address(client_ip) in kf.HOTSPOT_NETZ
            except ValueError:
                pass
            return {
                "lan": {"vorhanden": bool(b.lan_name), "name": b.lan_name, "kabel": b.kabel, "adresse": b.adresse,
                        "quelle": b.lan_quelle if b.adresse else None, "gateway": b.gateway or None, "ok": w.lan_ok,
                        "mac": b.lan_mac or None},
                "wlan": {"vorhanden": bool(b.wlan_name), "hotspotMoeglich": b.wlan_ap, "verbunden": w.wlan_ok,
                         "ssid": b.wlan_ssid or None, "signal": b.wlan_signal, "adresse": b.wlan_adresse,
                         "fehler": wlan_fehler or None},
                "hotspot": {"aktiv": w.hs_phase == "an", "ssid": k.hotspot.ssid,
                            "adresse": kf.HOTSPOT_ADRESSE if w.hs_phase == "an" else None, "geraete": len(b.geraete)},
                "namen": list(dict.fromkeys(namen)),
                "meldungen": w.meldungen(),
                "beschaeftigt": b.beschaeftigt or ("Neue Einstellungen werden angewendet …" if self._anwenden_offen else None),
                "ueberHotspot": ueber_hotspot,
                "hostname": self.hostname,
            }

    def suchen(self) -> list[dict]:
        return self.system.suchen(self.konfig.land)

    def bleiben(self, ip: str) -> None:
        with self.sperre:
            self.freigegeben.add(ip)
