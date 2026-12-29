"""Was das Fahrpult über die Anlage weiß (aus den Meldungen des Bahn-Dienstes) und was es selbst bewacht:
Moment- und Zeitfunktionen, Fahrzeit, unbekannte Loks, verlorene Geräte."""
from __future__ import annotations

import logging
import threading
import time

from gemeinsam import lokformat

log = logging.getLogger("fahrpult.fahren")

ZEITEN = {"moment": 10.0, "lebt": 4.0, "gnade": 5.0, "speichern": 30.0, "antwort": 3.0, "los": 20.0}
NAMEN = {1: "vor", 2: "zurueck"}
_RICHTUNG = {v: k for k, v in NAMEN.items()}


class Abgelehnt(Exception):
    def __init__(self, text: str, status: int = 409):
        super().__init__(text)
        self.status, self.text = status, text


def _anlage_leer() -> dict:
    return {"bahn": False, "gleisspannung": None, "bus": {"name": None, "ok": False, "text": ""},
            "simulation": False, "nur_lesen": False, "exklusiv": None,
            "zentrale": None, "angehalten": False}


def _ziel(nummer: int) -> dict:
    protokoll, adresse = lokformat.aus_can_id(nummer)
    return {"protokoll": protokoll, "adresse": adresse}


class Fahren:
    """Der Zustand steht unter `strom.sperre`."""

    def __init__(self, loks, bahn, eigen, strom, *, uhr=time.monotonic, zeiten: dict | None = None):
        self.loks, self.bahn, self.eigen, self.strom, self.uhr = loks, bahn, eigen, strom, uhr
        self.zeiten = {**ZEITEN, **(zeiten or {})}
        self.anlage = _anlage_leer()
        self.zustaende: dict[int, dict] = {}
        self.railcom: dict[int, tuple[float, dict]] = {}      # Kennung → (wann empfangen, was der Decoder meldet)
        self.gesehen: dict[int, tuple[float, int]] = {}       # fahrende Loks: Kennung → (wann, Tempo)
        self.gehalten: dict[tuple[int, int], float] = {}      # Momentfunktion → Frist
        self.zeitgeber: dict[tuple[int, int], float] = {}
        self.nachholen: set[tuple[int, int]] = set()          # nach dem Wiederverbinden auszuschalten
        self._geraete: dict[str, float] = {}
        self._allein_seit: float | None = None
        self._letzter_takt = None
        self._fahrzeit: dict[int, float] = {}                 # noch nicht gespeichert, je CAN-Kennung
        self._gespeichert = uhr()
        self._speichern_sperre = threading.Lock()
        self._folgen: dict[tuple[str, int | None], dict[str, int]] = {}   # (Gerät, Lok) → zuletzt geschickte Nummern

    def _schicke(self, m: dict) -> None:
        try:
            self.bahn.befehl(m)
        except ConnectionError:
            pass

    def _gilt(self, art: str, folge: tuple[str, int] | None, nummer: int | None = None):
        """Prüfung für `Bahn.befehl(gilt=…)`: Anfragen eines Geräts können sich auf dem Weg überholen. Läuft
        unter der Schreibsperre der Verbindung, also in genau der Reihenfolge, in der gesendet wird.
        Ein altes Tempo kommt nie nach neuerem Tempo, HALT oder Richtungswechsel; HALT gilt immer."""
        if folge is None:
            return None

        def pruefen() -> bool:
            geraet, n = folge
            with self.strom.sperre:
                if len(self._folgen) > 500:
                    self._folgen.clear()
                eigen = self._folgen.setdefault((geraet, nummer), {})
                alle = self._folgen.get((geraet, None), {})          # HALT für alle Loks
                schranke = {"tempo": ("tempo", "halt", "richtung"), "richtung": ("richtung",), "halt": ()}[art]
                if any(n < max(eigen.get(k, 0), alle.get(k, 0)) for k in schranke):
                    return False
                eigen[art] = max(eigen.get(art, 0), n)
                return True
        return pruefen

    def _befehl(self, m: dict, gilt=None, zeit: str = "antwort") -> None:
        """Schicken und auf die Antwort warten."""
        try:
            self.bahn.befehl(m, warten=self.zeiten[zeit], **({"gilt": gilt} if gilt else {}))
        except ConnectionError as f:
            raise Abgelehnt(str(f), 503) from None
        except ValueError as f:
            text = str(f)
            raise Abgelehnt(text, 504 if text.startswith("Keine Antwort") else
                            503 if text.startswith("Bus nicht bereit") else 409) from None

    # ------------------------------------------------------------ Meldungen des Bahn-Dienstes

    def meldung(self, m: dict) -> None:
        typ = m.get("typ")
        with self.strom.sperre:
            if typ == "verbindung":
                if not m["ok"]:
                    self.nachholen |= set(self.gehalten)
                    self.gehalten.clear()
                    self.anlage = _anlage_leer()
                    self.zustaende.clear()
                    self.railcom.clear()
                    self.strom.senden("anlage", self.anlage)
                    self.strom.senden("zustaende", {})
                return
            if typ == "stand":
                self.anlage["bahn"] = True
                self.zustaende = {}
                for lok in m.get("loks", []):
                    self._lok(lok)
                self.anlage["gleisspannung"] = m.get("gleisspannung")
                self.anlage["zentrale"] = m.get("zentrale")              # None: alter Dienst, gilt als Märklin
                self.anlage["angehalten"] = bool(m.get("angehalten"))
                self.railcom.clear()
                for r in m.get("railcom", []):
                    self._railcom(r)
                self._bus(m.get("bus") or {})
                self._exklusiv(m.get("exklusiv") or {})
                self.strom.senden("anlage", self.anlage)
                self.strom.senden("zustaende", self.alle_zustaende())
                for nummer, nr in self.nachholen:
                    self._schicke({"typ": "lok_funktion", **_ziel(nummer), "nr": nr, "an": False})
                self.nachholen.clear()
                return
            if typ == "lok":
                nummer = self._lok(m)
                if nummer is not None:
                    self.strom.senden("zustand", self.zustaende[nummer])
                return
            if typ == "railcom":
                if (nummer := self._railcom(m)) is not None:
                    self.strom.senden("railcom", self.alle_railcom()[str(nummer)])
                return
            if typ == "gleisspannung":
                self.anlage["gleisspannung"] = m.get("ein")
                self.anlage["angehalten"] = bool(m.get("angehalten", self.anlage["angehalten"]))
            elif typ == "status":
                self._bus({**m, "name": m.get("bus")})
            elif typ == "exklusiv":
                self._exklusiv(m)
            else:
                return
            self.strom.senden("anlage", self.anlage)

    def _bus(self, b: dict) -> None:
        self.anlage["bus"] = {"name": b.get("name"), "ok": bool(b.get("ok")), "text": str(b.get("text") or "")}
        self.anlage["nur_lesen"] = bool(b.get("nur_lesen"))
        zentrale = self.anlage["zentrale"] or {}
        self.anlage["simulation"] = b.get("name") == "simulation" or str(zentrale.get("name")).endswith("(nachgebaut)")
        if not b.get("ok"):
            self.anlage["gleisspannung"] = None
            self.anlage["angehalten"] = False
            self.railcom.clear()

    def _exklusiv(self, e: dict) -> None:
        self.anlage["exklusiv"] = {"grund": str(e.get("grund") or "")} if e.get("aktiv") else None

    def _lok(self, m: dict) -> int | None:
        nummer = lokformat.can_id(m) if m.get("protokoll") in lokformat.PROTOKOLLE else None
        if nummer is None or lokformat.aus_can_id(nummer) is None:
            return None
        funktionen = {str(k): int(bool(v)) for k, v in (m.get("funktionen") or {}).items()}
        self.zustaende[nummer] = {"can": nummer, "tempo": m.get("tempo"), "richtung": _RICHTUNG.get(m.get("richtung")),
                                  "funktionen": funktionen, "bestaetigt": bool(m.get("bestaetigt"))}
        if m.get("tempo"):
            self.gesehen[nummer] = (self.uhr(), m["tempo"])
        for nr, an in funktionen.items():                     # ausgeschaltet, egal von wem: nichts mehr bewachen
            if not an and m.get("bestaetigt"):
                self.gehalten.pop((nummer, int(nr)), None)
                self.zeitgeber.pop((nummer, int(nr)), None)
        return nummer

    def _railcom(self, m: dict) -> int | None:
        nummer = lokformat.can_id(m) if m.get("protokoll") in lokformat.PROTOKOLLE else None
        if nummer is not None:
            self.railcom[nummer] = (self.uhr(), {k: m[k] for k in ("kmh", "guete") if k in m})
        return nummer

    def alle_railcom(self) -> dict:
        """Mit dem Alter in Sekunden: die Uhr des Browsers muss dazu nicht stimmen."""
        jetzt = self.uhr()
        return {str(n): {"can": n, **werte, "alter": round(jetzt - wann, 1)}
                for n, (wann, werte) in self.railcom.items()}

    def alle_zustaende(self) -> dict:
        return {str(n): z for n, z in self.zustaende.items()}

    # ------------------------------------------------------------ Befehle (aus den HTTP-Threads)

    def _nummer(self, kennung: str) -> tuple[int, dict]:
        eintrag = self.loks.lies(kennung)
        if not eintrag or eintrag["geloescht"]:
            raise Abgelehnt("Diese Lok gibt es nicht.", 404)
        nummer = lokformat.can_id(eintrag["konfig"])
        if nummer is None:
            raise Abgelehnt("Für diese Lok ist noch keine Adresse bekannt. Bitte anlernen.")
        return nummer, eintrag["konfig"]

    def tempo(self, kennung: str, wert: int, folge=None) -> None:
        nummer, _ = self._nummer(kennung)
        self._befehl({"typ": "lok_tempo", **_ziel(nummer), "tempo": wert}, self._gilt("tempo", folge, nummer))

    def richtung(self, kennung: str, wert: int, folge=None) -> None:
        nummer, _ = self._nummer(kennung)
        self._befehl({"typ": "lok_richtung", **_ziel(nummer), "richtung": NAMEN[wert]},
                     self._gilt("richtung", folge, nummer))

    def nothalt(self, kennung: str, folge=None) -> None:
        nummer, _ = self._nummer(kennung)
        self._befehl({"typ": "lok_nothalt", **_ziel(nummer)}, self._gilt("halt", folge, nummer))

    def funktion(self, kennung: str, nr: int, an: bool, erneuern: bool = False) -> None:
        nummer, konfig = self._nummer(kennung)
        f = next((f for f in konfig["funktionen"] if f["nr"] == nr), None)
        art = f["art"] if f else "dauer"
        schl = (nummer, nr)
        m = {"typ": "lok_funktion", **_ziel(nummer), "nr": nr, "an": an}
        # der Bahn-Dienst schaltet selbst aus, auch wenn der Hub inzwischen neu startet
        if art == "moment" and an:
            m["hoechstens_s"] = max(1, min(15, self.zeiten["moment"]))
        elif art == "zeit" and an:
            m["hoechstens_s"] = f["dauer_s"]
        with self.strom.sperre:
            if erneuern:                                      # verlängert nur, schaltet nie wieder ein
                if schl in self.gehalten:
                    self.gehalten[schl] = self.uhr() + self.zeiten["moment"]
                    self._schicke(m)
                return
            self.gehalten.pop(schl, None)
            self.zeitgeber.pop(schl, None)
            if an and art == "moment":
                self.gehalten[schl] = self.uhr() + self.zeiten["moment"]
            elif an and art == "zeit":
                self.zeitgeber[schl] = self.uhr() + f["dauer_s"]
        try:
            self._befehl(m)
        except Abgelehnt as fehler:
            with self.strom.sperre:
                if fehler.status == 409:                      # abgelehnt: es ist nichts an
                    self.gehalten.pop(schl, None)
                    self.zeitgeber.pop(schl, None)
                elif not an:
                    self.nachholen.add(schl)
            raise

    def abfragen(self, kennung: str) -> None:
        nummer, konfig = self._nummer(kennung)
        self._schicke({"typ": "lok_abfrage", **_ziel(nummer),
                       "funktionen": [f["nr"] for f in konfig["funktionen"] if f["sichtbar"]]})

    def gleis(self, ein: bool) -> None:
        self._befehl({"typ": "gleisspannung", "ein": ein}, zeit="los" if ein else "antwort")

    def halt(self, folge=None) -> None:
        self._befehl({"typ": "halt"}, self._gilt("halt", folge))

    def unbekannt(self) -> list[dict]:
        bekannt = {lokformat.can_id(e["konfig"]) for e in self.loks.alle()}
        with self.strom.sperre:
            jetzt = self.uhr()
            return [{"can_id": n, **_ziel(n), "tempo": t, "vor_s": round(jetzt - wann)}
                    for n, (wann, t) in sorted(self.gesehen.items(), key=lambda e: -e[1][0]) if n not in bekannt]

    # ------------------------------------------------------------ Zeit

    def lebt(self, geraet: str) -> None:
        with self.strom.sperre:
            if len(self._geraete) < 100 or geraet in self._geraete:
                self._geraete[geraet] = self.uhr()
                self._allein_seit = None

    def takt(self) -> None:
        with self.strom.sperre:
            jetzt = self.uhr()
            dt = 0 if self._letzter_takt is None else min(jetzt - self._letzter_takt, 5)
            self._letzter_takt = jetzt
            if self.bahn.verbunden:
                for fristen in (self.gehalten, self.zeitgeber):
                    for (nummer, nr), frist in list(fristen.items()):
                        if jetzt >= frist:
                            del fristen[(nummer, nr)]
                            self._schicke({"typ": "lok_funktion", **_ziel(nummer), "nr": nr, "an": False})
            self._trennung(jetzt)
            if dt and self.anlage["bus"]["ok"] and self.anlage["gleisspannung"] is not False:
                for n, z in self.zustaende.items():
                    if z["tempo"]:
                        self._fahrzeit[n] = self._fahrzeit.get(n, 0) + dt
        if jetzt - self._gespeichert >= self.zeiten["speichern"]:
            self.speichern()

    def speichern(self) -> None:
        """Fahrzeit und „zuletzt gefahren“ festschreiben (höchstens alle 30 s: die SD-Karte dankt es)."""
        with self._speichern_sperre:
            self._gespeichert = self.uhr()
            with self.strom.sperre:
                offen, self._fahrzeit = self._fahrzeit, {}
            if not offen:
                return
            gefahren = {}
            for e in self.loks.alle():
                sekunden = offen.get(lokformat.can_id(e["konfig"]))
                if sekunden:
                    gefahren[e["konfig"]["id"]] = time.time()
                    try:
                        self.loks.laufzeit_dazu(e["konfig"]["id"], sekunden)
                    except KeyError:
                        pass
            self.eigen.aendern(lambda d: d["zuletzt"].update(gefahren))

    def _trennung(self, jetzt: float) -> None:
        """„Loks anhalten, wenn das letzte Gerät die Verbindung verliert“, mit Gnadenfrist."""
        war = bool(self._geraete)
        self._geraete = {g: t for g, t in self._geraete.items() if jetzt - t <= self.zeiten["lebt"]}
        if self._geraete:
            return
        if war:
            self._allein_seit = jetzt
        if self._allein_seit is None or jetzt - self._allein_seit < self.zeiten["gnade"]:
            return
        self._allein_seit = None
        if self.eigen.lesen()["stopp_bei_trennung"]:
            for nummer, z in self.zustaende.items():
                if z["tempo"]:
                    self._schicke({"typ": "lok_tempo", **_ziel(nummer), "tempo": 0})
            log.warning("Kein Gerät mehr verbunden: Loks angehalten.")
