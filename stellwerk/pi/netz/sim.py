"""Erfundenes System für Tests und `python -m netz --simuliert`: dieselbe Schnittstelle wie system.System, aber ohne Befehle.

Die Welt lässt sich über Attribute steuern (Kabel stecken, DHCP-Server ausfallen lassen, WLAN-Netze erscheinen …);
Aktionen wirken sofort.
"""
from __future__ import annotations

import threading

from .system import linklocal_aus_mac
from .zustand import Aktion, Beobachtung


class SimSystem:
    def __init__(self):
        self.aktionen: list[Aktion] = []
        self._sperre = threading.RLock()
        # Kabel
        self.lan_name: str | None = "eth0"
        self.lan_mac = "b8:27:eb:12:34:56"
        self.kabel = True
        self.dhcp_antwortet = True
        self.dhcp_adresse = "10.0.20.60/24"
        self.gateway_antwortet = True
        self.doppelt_mac: str | None = None
        self.adresse: str | None = "10.0.20.60/24"
        self.gateway = "10.0.20.1"
        self.lan_modus: str | None = "dhcp"
        self.dhcp_laeuft = True
        self.linklocal = False
        self.pruefung: dict | None = None
        # WLAN
        self.wlan_name: str | None = "wlan0"
        self.wlan_ap = True
        self.netze = {"Heimnetz": "passwort123", "Nachbar": "geheim1234", "Gastnetz": None}
        self.wlan_ziel: tuple[str, str] | None = None
        self.wlan_signal = 70
        self.hotspot_soll = False
        self.hotspot_tot = False
        self.geraete: list[dict] = []
        self.im_scan_ssids = ["Heimnetz", "Nachbar", "Gastnetz"]

    # ------------------------------------------------------------ Welt
    def hotspot_stirbt(self):
        self.hotspot_tot = True

    def _wlan_zustand(self) -> str:
        if not self.wlan_ziel:
            return "aus"
        ssid, pw = self.wlan_ziel
        if ssid not in self.netze:
            return "verbindet"
        erwartet = self.netze[ssid]
        if (erwartet or "") != pw:
            return "falsch"
        return "verbunden"

    def beobachte(self) -> Beobachtung:
        with self._sperre:
            if self.dhcp_laeuft and self.dhcp_antwortet and not self.adresse and self.kabel:
                self.adresse = self.dhcp_adresse
            b = Beobachtung(lan_name=self.lan_name, wlan_name=self.wlan_name, wlan_ap=self.wlan_ap)
            if self.lan_name:
                b.lan_mac, b.kabel = self.lan_mac, self.kabel
                b.lan_rest = not self.kabel and bool(self.adresse or self.linklocal)
                if self.kabel:
                    b.adresse, b.gateway, b.linklocal = self.adresse, self.gateway if self.adresse else "", self.linklocal
                    b.lan_prozess = self.dhcp_laeuft
                    b.lease = bool(self.adresse and self.dhcp_laeuft and self.lan_modus != "fest")
                    b.lan_quelle = (self.lan_modus or "selbst") if self.adresse else None
                    b.pruefung = self.pruefung
            if self.wlan_name:
                if self.hotspot_soll:
                    b.hotspot_zustand = "tot" if self.hotspot_tot else "an"
                    b.geraete = list(self.geraete)
                else:
                    z = self._wlan_zustand()
                    b.wlan_zustand = z
                    if z == "verbunden":
                        b.wlan_ssid, b.wlan_signal, b.wlan_adresse = self.wlan_ziel[0], self.wlan_signal, "192.168.7.23/24"
            return b

    def ausfuehren(self, a: Aktion) -> None:
        with self._sperre:
            self.aktionen.append(a)
            d = a.daten
            if a.art == "lan_dhcp":
                if d.get("leeren", True):
                    self.adresse, self.linklocal = None, False
                self.lan_modus, self.dhcp_laeuft = d["modus"], True
            elif a.art == "lan_loesen":
                self.adresse, self.linklocal, self.dhcp_laeuft, self.lan_modus = None, False, False, None
            elif a.art == "lan_pruefen":
                self.adresse, self.linklocal, self.dhcp_laeuft = None, False, False
                if self.doppelt_mac:
                    self.pruefung = {"doppelt": self.doppelt_mac}
                elif d["gateway"] and not self.gateway_antwortet:
                    self.pruefung = {"gateway": True}
                else:
                    self.pruefung = {"ok": True}
            elif a.art == "lan_fest":
                self.adresse, self.gateway, self.lan_modus, self.dhcp_laeuft = d["adresse"], d["gateway"], "fest", False
            elif a.art == "linklocal_setzen":
                self.linklocal = True
            elif a.art == "linklocal_entfernen":
                self.linklocal = False
            elif a.art == "wlan_verbinden":
                self.wlan_ziel = (d["ssid"], d["passwort"])
            elif a.art == "wlan_trennen":
                self.wlan_ziel = None
            elif a.art == "hotspot_starten":
                self.hotspot_soll, self.hotspot_tot, self.wlan_ziel = True, False, None
            elif a.art == "hotspot_stoppen":
                self.hotspot_soll, self.hotspot_tot, self.geraete = False, False, []

    def suchen(self, land=None) -> list[dict]:
        if not self.wlan_name:
            return []
        netze = [{"ssid": s, "signal": 80 - 15 * i, "gesichert": self.netze.get(s) is not None}
                 for i, s in enumerate(self.im_scan_ssids)]
        return [dict(n, alt=True) for n in netze] if self.hotspot_soll else netze

    def aufraeumen(self):
        pass


def sim_linklocal(mac: str) -> str:                       # für Tests bequem erreichbar
    return linklocal_aus_mac(mac)
