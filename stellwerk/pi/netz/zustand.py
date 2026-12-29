"""Entscheidungslogik: was soll das Netz tun? Keine Ein-/Ausgabe, keine Uhr – alles kommt über tick().

    wächter.tick(jetzt, beobachtung) -> Liste von Aktionen

`system.py` führt die Aktionen aus und liefert beim nächsten Durchlauf eine neue Beobachtung. Dadurch lässt sich der ganze
Ablauf (Kabel umstecken, kein DHCP, Hotspot …) mit einer erfundenen Uhr durchspielen.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .konfig import Konfig

KEIN_NETZ_BIS_HOTSPOT = 60       # s ohne funktionierendes Netz
NACH_START_FRUEHESTENS = 90      # s nach dem Start startet der Notfall-Hotspot nicht früher
NACH_FEHLVERSUCH = 5             # s bis zum Hotspot nach gescheitertem WLAN-Versuch
LEASE_FRIST = 30                 # s nach Kabel ohne Lease → Link-Local-Adresse zusätzlich
PRUEF_FRIST = 45                 # s, dann gilt die Prüfung der festen Adresse als gescheitert
WLAN_FRIST = 45
LAN_OK_BIS_STOPP = 30
KEIN_GERAET_LAN = 120
KEIN_GERAET_WLAN = 180
HOTSPOT_START_FRIST = 75         # Suche + bis zu drei hostapd-Stufen
LAN_WEG_FRIST = 20                # s ohne Adresse bzw. ohne dhclient, dann neu einrichten
LOESEN_ABSTAND = 5                # s zwischen zwei Versuchen, die Adresse eines gezogenen Kabels zu entfernen
WLAN_WIEDERHOLUNG = {"fehler": 60, "falsch": 300}   # s bis zum nächsten Versuch, solange kein Hotspot läuft


@dataclass
class Beobachtung:
    """Was `system.beobachte()` am Pi gesehen hat."""
    lan_name: str | None = None
    kabel: bool = False
    lan_mac: str = ""
    adresse: str | None = None        # IPv4/Präfix, ohne Link-Local
    gateway: str = ""
    lease: bool = False               # Adresse stammt von einem laufenden dhclient
    lan_prozess: bool = False         # dhclient läuft
    linklocal: bool = False
    lan_rest: bool = False            # kein Kabel, aber die Schnittstelle hat noch eine IPv4-Adresse
    lan_quelle: str | None = None     # dhcp | fest | notfall-dhcp | selbst
    pruefung: dict | None = None      # Ergebnis von lan_pruefen: {"ok":True} | {"doppelt":mac} | {"gateway":True}
    wlan_name: str | None = None
    wlan_ap: bool = False
    wlan_zustand: str = "aus"         # aus | verbindet | verbunden | falsch | fehler
    wlan_ssid: str = ""
    wlan_signal: int | None = None
    wlan_adresse: str | None = None
    hotspot_zustand: str = "aus"      # aus | startet | an | tot
    geraete: list = field(default_factory=list)   # am Hotspot angemeldete Geräte [{"mac","ip","name"}]
    beschaeftigt: str | None = None


@dataclass(frozen=True)
class Aktion:
    art: str
    daten: dict = field(default_factory=dict)

    def __repr__(self):
        return f"Aktion({self.art})"


class Netzwaechter:
    def __init__(self, konfig: Konfig, jetzt: float):
        self.konfig = konfig
        self.start = jetzt
        self.meldung: dict[str, tuple[str, str]] = {}
        # Kabel
        self.kabel_vorher: bool | None = None
        self.lan_phase = "keine"          # keine | pruefen | dhcp | fest | notfall | vorhanden
        self.lan_seit = jetzt
        self.lan_ok = False
        self.lan_weg_seit: float | None = None
        self._ll_zeit = -1e9
        self._ll_weg_zeit = -1e9
        self._loesen_zeit = -1e9
        self._lan_neu = False
        # WLAN-Client
        self.wlan_phase = "frei"          # frei | verbinden | verbunden | falsch | fehler
        self.wlan_seit = jetzt
        self.wlan_weg_seit: float | None = None
        self.wlan_ok = False
        # Hotspot
        self.hs_phase = "aus"             # aus | startet | an
        self.hs_seit = jetzt
        self.hs_naechster = 0.0
        self.hs_frueh: float | None = None
        self.hs_backoff = 3.0
        self.letzte_geraet = jetzt
        # gemeinsam
        self.kein_netz_seit: float | None = jetzt
        self.lan_ok_seit: float | None = None
        self._geaendert: Konfig | None = None
        self._hs_neu = False

    # ------------------------------------------------------------ Eingriffe von außen
    def konfig_geaendert(self, neu: Konfig) -> None:
        self._geaendert = neu

    def meldungen(self) -> list[dict]:
        return [{"art": a, "text": t} for a, t in self.meldung.values()]

    # ------------------------------------------------------------ Hauptschritt
    def tick(self, jetzt: float, b: Beobachtung) -> list[Aktion]:
        akt: list[Aktion] = []
        self._aenderung(jetzt, b, akt)
        self._lan(jetzt, b, akt)
        self._wlan(jetzt, b, akt)
        ok = self.lan_ok or self.wlan_ok
        if ok:
            self.kein_netz_seit = None
            self.hs_frueh = None            # ein alter Fehlversuch soll später nicht den Hotspot sofort auslösen
        elif self.kein_netz_seit is None:
            self.kein_netz_seit = jetzt
        if self.lan_ok:
            if self.lan_ok_seit is None:
                self.lan_ok_seit = jetzt
        else:
            self.lan_ok_seit = None
        self._hotspot(jetzt, b, akt)
        return akt

    # ------------------------------------------------------------ geänderte Einstellungen
    def _aenderung(self, jetzt, b, akt):
        neu = self._geaendert
        if neu is None:
            return
        self._geaendert = None
        alt, self.konfig = self.konfig, neu
        if alt.lan != neu.lan:
            self._lan_neu = True
        if alt.wlan != neu.wlan:
            if self.wlan_phase in ("verbinden", "verbunden"):
                akt.append(Aktion("wlan_trennen"))
            self.wlan_phase = "frei"
            self.wlan_ok = False
            self.meldung.pop("wlan", None)
            self.hs_frueh = None
            if self.hs_phase != "aus" and neu.wlan.an and neu.wlan.ssid and neu.hotspot.art != "immer":
                self._hotspot_stopp(akt)          # der Adapter wird für das WLAN gebraucht
        if alt.hotspot != neu.hotspot and self.hs_phase != "aus":
            self._hotspot_stopp(akt)
            self.hs_naechster = jetzt + 1
        if alt.land != neu.land and self.hs_phase != "aus":
            self._hotspot_stopp(akt)
            self.hs_naechster = jetzt + 1

    # ------------------------------------------------------------ Kabel
    def _lan(self, jetzt, b, akt):
        if not b.lan_name:
            self.lan_ok = False
            self.kabel_vorher = None
            self.lan_phase = "keine"
            self.meldung.pop("lan", None)
            return
        if not b.kabel:
            if self.kabel_vorher is not False:
                self.lan_phase = "keine"
                self.meldung.pop("lan", None)
            self.kabel_vorher = False
            self.lan_ok = False
            self._lan_neu = False
            if b.lan_rest and jetzt - self._loesen_zeit >= LOESEN_ABSTAND:
                # Sonst gehen Antworten weiter über die alte Route ins leere Kabel, und der Pi ist per WLAN unerreichbar.
                # Nach dem Einstecken richtet _lan_anwenden alles neu ein.
                self._loesen_zeit = jetzt
                akt.append(Aktion("lan_loesen"))
            return
        neu = self.kabel_vorher is False or self._lan_neu
        erster = self.kabel_vorher is None
        self.kabel_vorher = True
        self._lan_neu = False
        if neu:
            self._lan_anwenden(jetzt, akt)
        elif erster:
            if self.konfig.lan.art != "dhcp":
                self._lan_anwenden(jetzt, akt)    # ifupdown setzt die feste Adresse ungeprüft – passt sie noch zum Netz?
            elif b.adresse and b.lan_prozess:
                self.lan_phase = "vorhanden"      # läuft schon (z. B. von ifupdown) – nicht anfassen
            elif b.adresse:
                # nach einem Neustart des Dienstes: Adresse da, aber niemand verlängert sie mehr
                self.lan_phase = "vorhanden"
                akt.append(Aktion("lan_dhcp", {"modus": "dhcp", "leeren": False}))
            elif b.lan_prozess:
                self.lan_phase = "dhcp"
                self.lan_seit = jetzt
            else:
                self._lan_anwenden(jetzt, akt)
        self._lan_phasen(jetzt, b, akt)

    def _lan_anwenden(self, jetzt, akt):
        self.lan_seit = jetzt
        self.lan_weg_seit = None
        self._ll_zeit = -1e9
        self._ll_weg_zeit = -1e9
        self.meldung.pop("lan", None)
        lan = self.konfig.lan
        if lan.art == "dhcp":
            self.lan_phase = "dhcp"
            akt.append(Aktion("lan_dhcp", {"modus": "dhcp"}))
        else:
            self.lan_phase = "pruefen"
            akt.append(Aktion("lan_pruefen", {"adresse": lan.adresse, "gateway": lan.gateway}))

    def _lan_phasen(self, jetzt, b, akt):
        lan = self.konfig.lan
        p = self.lan_phase
        if p == "pruefen":
            self.lan_ok = False
            if jetzt == self.lan_seit:
                return                        # die Beobachtung stammt noch von vor der Aktion
            r = b.pruefung
            if r is None and jetzt - self.lan_seit > PRUEF_FRIST:
                r = {"gateway": True}
            if r is None:
                return
            if r.get("ok"):
                akt.append(Aktion("lan_fest", {"adresse": lan.adresse, "gateway": lan.gateway, "dns": list(lan.dns)}))
                self.lan_phase = "fest"
                return
            ip = lan.adresse.split("/")[0]
            if r.get("doppelt"):
                text = f"Adresse {ip} ist schon vergeben (MAC {r['doppelt']}). Sie wird nicht gesetzt, stattdessen jetzt DHCP."
            else:
                text = (f"Feste Adresse {lan.adresse} passt nicht zu diesem Netz – Router {lan.gateway} antwortet nicht. "
                        "Adresse jetzt per DHCP.")
            self.meldung["lan"] = ("fehler", text)
            self.lan_phase = "notfall"
            self.lan_seit = jetzt
            akt.append(Aktion("lan_dhcp", {"modus": "notfall-dhcp"}))
        elif p == "fest":
            self.lan_ok = b.adresse is not None
        elif p == "vorhanden":
            self.lan_ok = b.adresse is not None
            self._lan_weg(jetzt, akt, b.adresse is None)
        elif p in ("dhcp", "notfall"):
            self.lan_ok = bool(b.adresse and b.lease)
            if self._lan_weg(jetzt, akt, not b.lan_prozess):
                return
            if self.lan_ok:
                if b.linklocal and jetzt - self._ll_weg_zeit >= 10:
                    self._ll_weg_zeit = jetzt
                    akt.append(Aktion("linklocal_entfernen"))
            elif jetzt - self.lan_seit >= LEASE_FRIST and not b.linklocal and jetzt - self._ll_zeit >= 10:
                self._ll_zeit = jetzt
                akt.append(Aktion("linklocal_setzen"))
        else:
            self.lan_ok = False

    def _lan_weg(self, jetzt, akt, weg: bool) -> bool:
        """Adresse abgelaufen oder dhclient gestorben: nach kurzer Frist von vorn."""
        if not weg:
            self.lan_weg_seit = None
        elif self.lan_weg_seit is None:
            self.lan_weg_seit = jetzt
        elif jetzt - self.lan_weg_seit >= LAN_WEG_FRIST:
            self._lan_anwenden(jetzt, akt)
            return True
        return False

    # ------------------------------------------------------------ WLAN als Client
    def _wlan(self, jetzt, b, akt):
        k = self.konfig
        if not b.wlan_name:
            if self.hs_phase != "aus":
                self.hs_phase = "aus"
                akt.append(Aktion("hotspot_stoppen"))
            self.wlan_phase = "frei"
            self.wlan_ok = False
            return
        soll = k.wlan.an and bool(k.wlan.ssid) and k.hotspot.art != "immer"
        p = self.wlan_phase
        if p == "frei":
            if soll and self.hs_phase == "aus":
                self.wlan_phase = "verbinden"
                self.wlan_seit = jetzt
                akt.append(Aktion("wlan_verbinden", {"ssid": k.wlan.ssid, "passwort": k.wlan.passwort, "land": k.land}))
            self.wlan_ok = False
        elif p == "verbinden":
            self.wlan_ok = False
            z = b.wlan_zustand
            if z == "verbunden":
                self.wlan_phase = "verbunden"
                self.wlan_weg_seit = None
                self.meldung.pop("wlan", None)
                self.wlan_ok = True
            elif z == "falsch":
                self._wlan_gescheitert(jetzt, akt, "falsch",
                                       f"Das Passwort für das WLAN „{k.wlan.ssid}“ stimmt nicht.")
            elif z == "fehler" or jetzt - self.wlan_seit > WLAN_FRIST:
                self._wlan_gescheitert(jetzt, akt, "fehler",
                                       f"Keine Verbindung zum WLAN „{k.wlan.ssid}“ möglich – nicht gefunden oder zu schwach.")
        elif p == "verbunden":
            if not soll:
                self.wlan_phase = "frei"
                self.wlan_ok = False
                akt.append(Aktion("wlan_trennen"))
            elif b.wlan_zustand == "verbunden":
                self.wlan_weg_seit = None
                self.wlan_ok = True
            else:
                self.wlan_ok = False
                if self.wlan_weg_seit is None:
                    self.wlan_weg_seit = jetzt
                elif jetzt - self.wlan_weg_seit > WLAN_FRIST:
                    self.wlan_phase = "frei"      # neuer Versuch ab dem nächsten Durchlauf
                    akt.append(Aktion("wlan_trennen"))
        else:                                     # falsch | fehler: wartet auf Einstellungen oder Hotspot-Wiederholung
            self.wlan_ok = False
            if not soll:
                self.wlan_phase = "frei"
                self.meldung.pop("wlan", None)
            elif self.hs_phase == "aus" and jetzt - self.wlan_seit >= WLAN_WIEDERHOLUNG[p]:
                self.wlan_phase = "frei"          # z. B. Router erst später an; gilt auch bei Hotspot „aus“

    def _wlan_gescheitert(self, jetzt, akt, phase, text):
        self.wlan_phase = phase
        self.wlan_seit = jetzt
        self.wlan_ok = False
        self.meldung["wlan"] = ("fehler", text)
        akt.append(Aktion("wlan_trennen"))
        self.hs_frueh = jetzt + NACH_FEHLVERSUCH

    # ------------------------------------------------------------ Hotspot
    def _hotspot_stopp(self, akt):
        akt.append(Aktion("hotspot_stoppen"))
        self.hs_phase = "aus"

    def _hotspot(self, jetzt, b, akt):
        k = self.konfig
        h = k.hotspot
        moeglich = bool(b.wlan_name and b.wlan_ap)
        if b.wlan_name and not b.wlan_ap and h.art != "aus":
            self.meldung["hotspot"] = ("hinweis", "Dieser WLAN-Adapter kann keinen Hotspot aufbauen.")
        elif not b.wlan_name and h.art != "aus":
            self.meldung["hotspot"] = ("hinweis", "Ohne WLAN-Adapter gibt es keinen Hotspot.")
        else:
            self.meldung.pop("hotspot", None)
        if b.geraete:
            self.letzte_geraet = jetzt
        if not moeglich:
            return

        if self.hs_phase in ("startet", "an"):
            z = b.hotspot_zustand
            if self.hs_phase == "startet":
                if z == "an":
                    self.hs_phase = "an"
                    self.hs_seit = jetzt
                elif z == "tot" or jetzt - self.hs_seit > HOTSPOT_START_FRIST:
                    self._hotspot_tot(jetzt, akt)
                    return
            elif z != "an":
                self._hotspot_tot(jetzt, akt)
                return
            elif jetzt - self.hs_seit > 60:
                self.hs_backoff = 3.0
                self.meldung.pop("hotspot", None)

        wunsch = False
        retry_client = False
        if h.art == "immer":
            wunsch = True
        elif h.art == "notfall":
            if self.hs_phase == "aus":
                nicht_ok = self.kein_netz_seit is not None
                spaet = (self.hs_frueh is None and self.kein_netz_seit is not None and jetzt - self.kein_netz_seit >= KEIN_NETZ_BIS_HOTSPOT
                         and jetzt - self.start >= NACH_START_FRUEHESTENS)
                frueh = self.hs_frueh is not None and jetzt >= self.hs_frueh
                wunsch = nicht_ok and self.wlan_phase != "verbinden" and (spaet or frueh)
            else:
                wunsch = True
                leer = jetzt - self.letzte_geraet
                if self.lan_ok_seit is not None and jetzt - self.lan_ok_seit >= LAN_OK_BIS_STOPP and leer >= KEIN_GERAET_LAN:
                    wunsch = False
                elif k.wlan.an and k.wlan.ssid and leer >= KEIN_GERAET_WLAN:
                    wunsch = False
                    retry_client = True
        if wunsch and self.hs_phase == "aus" and jetzt >= self.hs_naechster:
            if self.wlan_phase in ("verbinden", "verbunden"):
                akt.append(Aktion("wlan_trennen"))
                self.wlan_phase = "frei"
                self.wlan_ok = False
            self.hs_phase = "startet"
            self.hs_seit = jetzt
            self.hs_frueh = None
            self.letzte_geraet = jetzt
            akt.append(Aktion("hotspot_starten", {"ssid": h.ssid, "passwort": h.passwort, "land": k.land}))
        elif not wunsch and self.hs_phase != "aus":
            self._hotspot_stopp(akt)
            if retry_client:
                self.wlan_phase = "frei"
                self.meldung.pop("wlan", None)

    def _hotspot_tot(self, jetzt, akt):
        self._hotspot_stopp(akt)
        self.hs_naechster = jetzt + self.hs_backoff
        self.hs_backoff = min(60.0, self.hs_backoff * 2)
        self.meldung["hotspot"] = ("fehler", "Der Hotspot ist ausgefallen und wird neu gestartet.")
