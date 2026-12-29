"""Der Zustand am Gleis, die Sendewarteschlangen und die Fristen.

Der Kern ist für jede Zentrale derselbe; Kodierung und Eigenheiten stecken im Treiber (treiber.py).

Die Logik ist ohne Threads: `schritt()` sendet höchstens einen Befehl, `empfangen()` verarbeitet eine Nachricht,
`takt()` prüft Fristen. `starten()` legt nur die Schleifen darum (Tests kommen ohne sie aus).

Ehrlichkeit: `ist` ist, was der Bus bestätigt oder gemeldet hat (None = unbekannt). Solange ein eigener
Lokbefehl auf seine Antwort wartet, wird sein Wert mit `bestaetigt: false` gezeigt; bleibt die Antwort aus,
gilt wieder `ist`. Zubehör wird wie beim Stellwerk beim Schalten gemeldet.

Reihenfolge beim Senden: STOPP/Nothalt, Strom-aus eines laufenden Schaltimpulses, Rohrahmen, Loks,
nächstes Zubehör, Abfragen. Ein Schaltimpuls blockiert nichts: er ist ein Zustand, kein Warten.
"""
from __future__ import annotations

import logging
import threading
import time
from collections import deque

from gemeinsam import lokformat

from . import bus as can
from . import protokoll
from .maerklin import Maerklin
from .treiber import Abgelehnt, Befehl, Treiber

log = logging.getLogger("hub.can.kern")

ZEITEN = {"antwort": 0.6, "antwort_stopp": None, "abstand": 0.015, "zubehoer_abstand": 0.03, "wiederholen": 2.0,
          "pruefen": 1.0,
          "nullen": 2.0, "nachholen": 5.0}             # Frist fürs Nullen vor „Fahrt frei“, dazu je Lok zwei Sendeabstände
SELBST_GESENDET = 2.0        # so lange gilt eine Meldung mit diesem Wert als Echo des eigenen Befehls
RAILCOM_NEU = 4.0            # so oft wird derselbe RailCom-Wert erneut gemeldet: sonst sähe er veraltet aus
NACHHOLEN_BIS = 60.0         # ein unbestätigtes Anhalten wird nach einem Verbindungsverlust so lange nachgeholt
OHNE_ANTWORT = "Keine Antwort vom Gleis."
NICHT_GENULLT = ("„Fahrt frei“ abgebrochen: Die Zentrale hat nicht bestätigt, dass alle Loks stehen. "
                 "Bitte noch einmal „Fahrt frei“.")
STOPP_OFFEN = "STOPP ist noch nicht bestätigt."
STOPP_DAZWISCHEN = "„Fahrt frei“ abgebrochen: STOPP."
NUR_LESEN = "Gateway liest nur mit – Stellbefehle gesperrt"
_NAMEN = {1: "vor", 2: "zurueck"}


class _Auftrag:
    def __init__(self, befehl, schluessel=None, lok=0, bedingungen=(), nochmal=False, offen=None):
        self.befehl, self.schluessel, self.lok, self.offen = befehl, schluessel, lok, offen
        self.bedingungen, self.gefragt, self.nochmal = bedingungen, False, nochmal


class Offen:
    """Ein eigener Befehl, der auf seine Antwort wartet."""

    def __init__(self, wert):
        self.wert, self.frist, self.wiederholt, self.gesendet = wert, None, 0, False
        self.quelle = "bus"
        self.fehler = self.bis = None               # eigener Fehlersatz; späteste Zeit zum Senden
        self.fertig, self.ok = threading.Event(), False
        self._danach = []

    def danach(self, funktion) -> None:
        """`funktion(ok)` nach der Antwort bzw. ihrem Ausbleiben. Nur unter der Kernsperre aufrufen."""
        if self.fertig.is_set():
            funktion(self.ok)
        else:
            self._danach.append(funktion)

    def ende(self, ok: bool) -> None:
        if self.fertig.is_set():
            return
        self.ok = ok
        self.fertig.set()
        for funktion in self._danach:
            funktion(ok)


class Kern:
    def __init__(self, treiber: Treiber | can.Bus, *, nur_lesen=False, gleisbox_starten=False, uhr=time.monotonic,
                 zeiten: dict | None = None, verteilen=None, mitlesen=None):
        if isinstance(treiber, can.Bus):
            treiber = Maerklin(treiber, nur_lesen=nur_lesen, gleisbox_starten=gleisbox_starten)
        self.treiber, self.nur_lesen, self.uhr = treiber, nur_lesen, uhr
        if isinstance(treiber, Maerklin):
            self.bus, self.waechter = treiber.bus, treiber.waechter
        self.zeiten = {**ZEITEN, **treiber.zeiten, **(zeiten or {})}
        self.sperre = threading.RLock()
        self._wecker = threading.Condition(self.sperre)
        self.verteilen = verteilen or (lambda m: None)        # darf nie blockieren
        self.mitlesen = mitlesen or (lambda r: None)
        self.gleisspannung: bool | None = None
        self.bus_ok, self.bus_text = False, "noch nicht geöffnet"
        self.zubehoer: dict[tuple[str, int], int] = {}
        self.loks: dict[int, dict] = {}
        self.bekannte: list[int] | None = None                # aus der Lokliste: vor „Fahrt frei“ zu nullen; None: noch nicht genannt
        self.exklusiv: dict | None = None
        self._dringend: deque[_Auftrag] = deque()
        self._normal: deque[_Auftrag] = deque()
        self._abfragen: deque[_Auftrag] = deque()
        self._roh: deque[can.Rahmen] = deque()
        self._stellen: deque[tuple[dict, str]] = deque()
        self._impuls: tuple[can.Rahmen, float] | None = None  # (Strom-aus-Rahmen, wann)
        self._stellen_ab = 0.0
        self.angehalten = False                               # nur, wenn „Halt“ bei der Zentrale ein Zustand ist
        self._gesendet_werte: dict[tuple, list] = {}          # eigene Werte, deren Echo noch kommen kann
        self.rueckmelder: dict[str, dict] = {}
        self.railcom: dict[int, dict] = {}
        self.bloecke: dict[str, dict] = {}
        self._tempo_wartet: dict[int, _Auftrag] = {}          # nur das neueste Tempo je Lok
        self._offen: dict[tuple, Offen] = {}
        self._hoechstens: dict[tuple[int, int], float] = {}   # Funktion → wann (wieder) „aus“ gesendet wird
        self._aus: set[tuple[int, int]] = set()               # fälliges „aus“, das noch nicht bestätigt ist
        self._gefragt: dict[int, float] = {}
        self._anhaltend: dict[tuple, float] = {}              # unbestätigtes Anhalten → wann angenommen
        self._halt = threading.Event()
        self._threads: list[threading.Thread] = []

    # ------------------------------------------------------------ Ansicht

    def _lok(self, nummer: int) -> dict:
        lok = self.loks.get(nummer)
        if lok is None:
            lok = self.loks[nummer] = {"tempo": None, "richtung": None, "funktionen": {}, "soll": None,
                                       "fehlt": False, "quelle": "bus", "gemeldet": None}
        return lok

    def lok_meldung(self, nummer: int) -> dict:
        with self.sperre:
            lok = self._lok(nummer)
            werte = {"tempo": lok["tempo"], "richtung": lok["richtung"]}
            funktionen = dict(lok["funktionen"])
            wartet = False
            for (art, n, was), offen in self._offen.items():
                if n != nummer:
                    continue
                wartet = True
                if art == "tempo":
                    werte["tempo"] = offen.wert
                elif art == "richtung":
                    werte["richtung"] = offen.wert
                elif art == "funktion":
                    funktionen[was] = offen.wert
            p, adresse = lokformat.aus_can_id(nummer)
            return {"typ": "lok", "protokoll": p, "adresse": adresse, "tempo": werte["tempo"],
                    "richtung": _NAMEN.get(werte["richtung"]),
                    "funktionen": {str(k): bool(v) for k, v in sorted(funktionen.items())},
                    "bestaetigt": not wartet and not lok["fehlt"], "quelle": lok["quelle"]}

    def exklusiv_stand(self, fuer=None) -> dict:
        e = self.exklusiv
        return {"aktiv": bool(e), "profil": e and e["profil"], "grund": e["grund"] if e else "",
                "meins": bool(e) and e["besitzer"] is fuer}

    def bus_stand(self) -> dict:
        return {"name": self.treiber.name, "ok": self.bus_ok, "text": self.bus_text, "nur_lesen": self.nur_lesen}

    def stand(self, fuer=None) -> dict:
        with self.sperre:
            loks = [self.lok_meldung(n) for n in sorted(self.loks)]
            return {"typ": "stand",
                    "zubehoer": [{"protokoll": p, "adresse": a, "stellung": s} for (p, a), s in sorted(self.zubehoer.items())],
                    "gleisspannung": self.gleisspannung, "bus": self.bus_stand(),
                    "loks": [l for l in loks if l["tempo"] is not None or l["richtung"] or l["funktionen"]],
                    "exklusiv": self.exklusiv_stand(fuer), "zentrale": self.treiber.zentrale(),
                    "angehalten": self.angehalten,
                    "melder": [{**n, "belegt": list(n["belegt"])} for _, n in sorted(self.rueckmelder.items())],
                    "railcom": [r for _, r in sorted(self.railcom.items())],
                    "bloecke": [b for _, b in sorted(self.bloecke.items())]}

    def _geaendert(self, nummer: int) -> None:
        meldung = self.lok_meldung(nummer)
        gleich = {k: v for k, v in meldung.items() if k != "quelle"}
        lok = self.loks[nummer]
        if gleich != lok["gemeldet"]:
            lok["gemeldet"] = gleich
            self.verteilen(meldung)

    def _spannung(self, ein: bool | None, quelle: str) -> None:
        if self.gleisspannung != ein:
            self.gleisspannung = ein
            self.verteilen({"typ": "gleisspannung", "ein": ein, "quelle": quelle,
                            **({"angehalten": self.angehalten} if self.treiber.halt_ist_zustand else {})})

    def _angehalten(self, ja: bool) -> None:
        if self.treiber.halt_ist_zustand and self.angehalten != ja:
            self.angehalten = ja
            self.verteilen({"typ": "gleisspannung", "ein": self.gleisspannung, "quelle": "bus", "angehalten": ja})

    def _stellung(self, protokoll_: str, adresse: int, stellung: int, quelle: str) -> None:
        if self.zubehoer.get((protokoll_, adresse)) != stellung:
            self.zubehoer[(protokoll_, adresse)] = stellung
            self.verteilen({"typ": "zubehoer", "protokoll": protokoll_, "adresse": adresse, "stellung": stellung,
                            "quelle": quelle})

    def tempo_bekannt(self, nummer: int) -> int:
        """Das höchste Tempo, das die Lok haben könnte: gemeldet, befohlen oder unterwegs."""
        lok = self.loks.get(nummer)
        if not lok:
            return 0
        offen = self._offen.get(("tempo", nummer, None))
        return max(lok["tempo"] or 0, lok["soll"] or 0, offen.wert if offen else 0)

    # ------------------------------------------------------------ Warteschlangen

    def _einreihen(self, befehl: Befehl, schluessel, wert, *, dringend=False, buendeln=False) -> Offen:
        nummer = schluessel[1]
        offen = self._offen.get(schluessel)
        if offen is None or offen.fertig.is_set() or offen.wert != wert:
            if offen:                                   # anderer Wert: wer darauf wartet, bekommt kein „ok“
                offen.ende(False)
            offen = self._offen[schluessel] = Offen(wert)
        offen.frist, offen.wiederholt, offen.bis = None, 0, None
        if not dringend:                                # ein zweiter STOPP darf die Antwort auf den ersten nehmen
            offen.gesendet = False
        if nummer:
            self._lok(nummer)["fehlt"] = False
        self._merken(schluessel, wert)
        if buendeln and nummer in self._tempo_wartet:
            auftrag = self._tempo_wartet[nummer]
            auftrag.befehl, auftrag.offen, auftrag.gefragt = befehl, offen, False
        else:
            auftrag = _Auftrag(befehl, schluessel, nummer, offen=offen)
            (self._dringend if dringend else self._normal).append(auftrag)
            if buendeln:
                self._tempo_wartet[nummer] = auftrag
        self._wecker.notify_all()
        return offen

    def _merken(self, schluessel, wert) -> None:
        """Anhalten bleibt gemerkt, bis es bestätigt ist; ein neueres Fahren ersetzt es."""
        art, nummer, _ = schluessel
        if wert == "go":
            self._anhaltend.pop(schluessel, None)
            self._anhaltend.pop(("system", 0, "halt"), None)
        elif art == "tempo" and wert:
            self._anhaltend.pop(schluessel, None)
            self._anhaltend.pop(("system", nummer, "nothalt"), None)
        elif art in ("system", "tempo"):
            self._anhaltend[schluessel] = self.uhr()

    def _erfuellt(self, schluessel) -> None:
        """Die Zentrale meldet den angehaltenen Zustand und unser Befehl wartet nicht mehr."""
        if schluessel not in self._offen:
            self._anhaltend.pop(schluessel, None)

    def _nachholen(self) -> None:
        """Nach einem Verbindungsverlust zuerst: was anhalten sollte und nicht bestätigt wurde."""
        rang = {"gleis": 0, "halt": 1, "nothalt": 2, None: 3}
        for schl, angenommen in sorted(self._anhaltend.items(), key=lambda e: rang[e[0][2]]):
            art, nummer, was = schl
            if self.uhr() - angenommen > NACHHOLEN_BIS:
                del self._anhaltend[schl]
                continue
            if art == "tempo" and self.exklusiv:
                continue
            wert = 0 if art == "tempo" else "stop" if was == "gleis" else was
            befehl = Befehl("tempo", nummer, 0) if art == "tempo" else Befehl(wert, nummer)
            self._einreihen(befehl, schl, wert, dringend=True)
            self._anhaltend[schl] = angenommen                  # die 60 s laufen ab der Annahme
            if nummer:
                self._lok(nummer)["soll"] = 0
                self._geaendert(nummer)

    def _verwerfen(self, passt) -> None:
        """Noch nicht gesendete Aufträge streichen, samt ihrem Warten auf Antwort."""
        for schlange in (self._dringend, self._normal):
            for a in [a for a in schlange if passt(a)]:
                if a not in schlange:
                    continue
                schlange.remove(a)
                if self._tempo_wartet.get(a.lok) is a:
                    del self._tempo_wartet[a.lok]
                if a.offen and self._offen.get(a.schluessel) is a.offen:     # ein neueres Warten bleibt
                    del self._offen[a.schluessel]
                    a.offen.ende(False)

    def _tempo_verwerfen(self, nummer: int | None = None, *, nur_fahrend: bool = False) -> None:
        self._verwerfen(lambda a: a.befehl.art == "tempo" and (nummer is None or a.lok == nummer)
                        and not (nur_fahrend and not a.befehl.wert))

    def _anhalten(self, nummer: int) -> Offen:
        self._tempo_verwerfen(nummer)
        self._lok(nummer)["soll"] = 0
        return self._einreihen(Befehl("tempo", nummer, 0), ("tempo", nummer, None), 0)

    def _gleicher_platz(self, nummer: int) -> None:
        """Ohne getrennte Protokolle ist mm 24 dieselbe Lok wie dcc 24: ihr Zustand wandert mit."""
        adresse = lokformat.aus_can_id(nummer)[1]
        for n in [n for n in self.loks if n != nummer and lokformat.aus_can_id(n)[1] == adresse]:
            alt = self.loks[n]
            neu = self._lok(nummer)
            for feld in ("tempo", "richtung", "funktionen", "soll"):
                neu[feld] = alt[feld] if not isinstance(alt[feld], dict) else dict(alt[feld])
            self._verwerfen(lambda a: a.lok == n)
            for schl in [s for s in self._anhaltend if s[1] == n]:
                self._anhaltend[(schl[0], nummer, schl[2])] = self._anhaltend.pop(schl)
            for schl in [s for s in self._offen if s[1] == n]:
                self._offen.pop(schl).ende(False)
            for schl in [s for s in self._hoechstens if s[0] == n]:
                self._hoechstens[(nummer, schl[1])] = self._hoechstens.pop(schl)
                if schl in self._aus:
                    self._aus.remove(schl)
                    self._aus.add((nummer, schl[1]))
            alt.update(tempo=None, richtung=None, funktionen={}, soll=None, fehlt=False)
            self._geaendert(n)
            del self.loks[n]

    # ------------------------------------------------------------ Befehle

    def befehl(self, m: dict, *, quelle: str = "hub", besitzer=None) -> Offen | None:
        """Einen Befehl annehmen. Wirft ValueError (deutscher Satz). Bei Gleisspannung und Halt kommt
        ein `Offen` zurück, weil erst die Antwort vom Gleis zählt. `abfrage` beantwortet der Aufrufer."""
        if isinstance(m, dict) and m.get("typ") == "sim_ms2":
            return self._sim(m)
        if isinstance(m, dict) and m.get("typ") == "mithoeren":
            b = {"typ": "mithoeren"}
            self.treiber.pruefen(b)
            return None
        b = protokoll.pruefe_befehl(m)
        typ = b["typ"]
        with self.sperre:
            if typ == "abfrage":
                return None
            if typ == "bekannte_loks":                  # nur merken, sendet nichts
                self.bekannte = b["loks"]
                return None
            if self.nur_lesen:
                raise Abgelehnt(NUR_LESEN)
            self.treiber.pruefen(b)
            if typ == "exklusiv":
                return self._exklusiv(b, besitzer)
            immer = typ in ("halt", "lok_nothalt") or (typ == "gleisspannung" and not b["ein"])
            if typ == "rahmen":
                e = self.exklusiv
                if not e or e["besitzer"] is not besitzer:
                    raise Abgelehnt("Rohe Rahmen gehen nur mit „exklusiv“.")
                if not can.erlaubt_roh(b["rahmen"], e["profil"]):
                    raise Abgelehnt(f"Dieser Rahmen ist im Profil {e['profil']} nicht erlaubt.")
            elif self.exklusiv and not immer:
                raise Abgelehnt(f"Der Bus ist gerade belegt: {self.exklusiv['grund'] or 'exklusiv'}")
            if not self.bus_ok:
                if typ == "gleisspannung" and not b["ein"]:
                    self.treiber.notstopp()             # vielleicht hört die Zentrale uns noch
                raise Abgelehnt(f"Bus nicht bereit: {self.bus_text}")
            if typ == "gleisspannung" and b["ein"] and self.treiber.go_nullt_alle and self.bekannte is None:
                raise Abgelehnt("Die Lokliste ist noch nicht da, darum könnte eine Lok losfahren. Gleich noch einmal versuchen.")
            frei = self._offen.get(("system", 0, "gleis"))
            if frei and frei.wert == "stop" and typ == "gleisspannung" and b["ein"]:
                raise Abgelehnt(STOPP_OFFEN)
            frei = frei if frei and frei.wert == "go" else None
            if self.treiber.go_erst_nach_halt and typ in ("lok_tempo", "lok_richtung") and frei and not frei.gesendet:
                raise Abgelehnt("„Fahrt frei“ läuft noch.")
            if self.angehalten and typ == "lok_tempo" and b["tempo"] and not frei:
                raise Abgelehnt("Die Zentrale steht im Nothalt – erst „Fahrt frei“.")
            return self._ausfuehren(typ, b, quelle)

    def _ausfuehren(self, typ: str, b: dict, quelle: str) -> Offen | None:
        if typ == "rahmen":
            if len(self._roh) > 5000:
                raise Abgelehnt("Zu viele Rahmen auf einmal.")
            self._roh.append(b["rahmen"])
            self._wecker.notify_all()
            return None
        if typ == "zubehoer":
            if len(self._stellen) > 2000:
                raise Abgelehnt("Zu viele Stellbefehle auf einmal.")
            self._stellen.append((b, quelle))
            self._wecker.notify_all()
            return None
        if typ == "gleisspannung":
            return self._gleis(b["ein"], quelle)
        if typ == "halt":
            self._tempo_verwerfen()
            if self.treiber.go_erst_nach_halt:          # ein wartendes „Fahrt frei“ höbe den Halt wieder auf
                self._verwerfen(lambda a: a.befehl.art == "go")
            return self._einreihen(Befehl("halt"), ("system", 0, "halt"), "halt", dringend=True)
        nummer = b["lok"]
        if self.treiber.eine_adresse:
            self._gleicher_platz(nummer)
        lok = self._lok(nummer)
        lok["quelle"] = quelle
        if typ == "lok_tempo":
            lok["soll"] = b["tempo"]
            self._einreihen(Befehl("tempo", nummer, b["tempo"]), ("tempo", nummer, None), b["tempo"], buendeln=True)
        elif typ == "lok_richtung":
            self._wenden(nummer, b["richtung"])
        elif typ == "lok_funktion":
            self._funktion(nummer, b["nr"], b["an"], b["hoechstens_s"])
        elif typ == "lok_nothalt":
            self._tempo_verwerfen(nummer)
            self._offen.pop(("tempo", nummer, None), None)
            lok["soll"] = 0
            self._einreihen(Befehl("nothalt", nummer), ("system", nummer, "nothalt"), "nothalt", dringend=True)
            if not self.exklusiv and self.treiber.nothalt_dann_null:     # damit auch die Box sich Tempo 0 merkt
                self._einreihen(Befehl("tempo", nummer, 0), ("tempo", nummer, None), 0)
        elif typ == "lok_abfrage":
            jetzt = self.uhr()
            if jetzt - self._gefragt.get(nummer, -99) < 2:
                return None
            self._gefragt[nummer] = jetzt
            fragen = [Befehl("frage", nummer)] if self.treiber.eine_abfrage else [
                Befehl("frage_tempo", nummer), Befehl("frage_richtung", nummer),
                *(Befehl("frage_funktion", nummer, nr=n) for n in b["funktionen"])]
            for r in fragen:
                self._abfragen.append(_Auftrag(r, lok=nummer))
            self._wecker.notify_all()
            return None
        self._geaendert(nummer)
        return None

    def _wenden(self, nummer: int, wert: int) -> None:
        lok = self.loks[nummer]
        offen = self._offen.get(("richtung", nummer, None))
        if (offen.wert if offen else lok["richtung"]) == wert:
            return                                      # schon so: nicht unnötig anhalten
        unbekannt = lok["tempo"] is None and ("tempo", nummer, None) not in self._offen
        if unbekannt or self.tempo_bekannt(nummer) > 0:
            self._anhalten(nummer)
        self._tempo_wartet.pop(nummer, None)            # ein späteres Tempo gehört hinter den Richtungswechsel
        self._einreihen(Befehl("richtung", nummer, wert), ("richtung", nummer, None), wert)

    def _funktion(self, nummer: int, nr: int, an: bool, hoechstens: float | None) -> None:
        schl = (nummer, nr)
        offen = self._offen.get(("funktion", nummer, nr))
        steht = offen.wert if offen else self.loks[nummer]["funktionen"].get(nr)
        verlaengern = (an and hoechstens is not None and schl in self._hoechstens and schl not in self._aus
                       and steht == 1)
        momentan = schl in self._hoechstens
        self._aus_vergessen(nummer, nr)
        if an and hoechstens is not None:
            self._hoechstens[schl] = self.uhr() + hoechstens
        elif not an and momentan:                       # losgelassen: merken, bis die Zentrale „aus“ bestätigt
            self._hoechstens[schl] = self.uhr() + self.zeiten["nachholen"]
            self._aus.add(schl)
        if not verlaengern:
            self._einreihen(Befehl("funktion", nummer, int(an), nr), ("funktion", nummer, nr), int(an))

    def _gleis(self, ein: bool, quelle: str) -> Offen:
        schl = ("system", 0, "gleis")
        t, bedingungen = self.treiber, []
        haelt = self.angehalten or t.go_erst_nach_halt and ("system", 0, "halt") in self._offen
        if ein and self.gleisspannung and not haelt:    # Strom ist schon an: fahrende Züge nicht anhalten
            self._verwerfen(lambda a: a.schluessel == schl)
        elif ein:                                       # nichts darf von selbst losfahren
            self._verwerfen(lambda a: a.schluessel == schl)
            if t.go_nullt_alle:
                self._bekannte_aufnehmen()
                fahrend = t.null_reihenfolge(list(self.loks))
            else:
                fahrend = [n for n in self.loks if self.tempo_bekannt(n) > 0]
            self._tempo_verwerfen()
            # Halt an alle zuerst: nach einem Neustart oder Busausfall kennen wir nicht jedes alte Tempo
            if t.go_erst_nach_halt:
                schluessel = ("system", 0, "halt")
                bedingungen.append((schluessel, self._einreihen(Befehl("halt"), schluessel, "halt")))
            elif t.halt_ist_zustand or t.eine_abfrage:  # die Antwort setzt die Anzeige auf 0
                self._einreihen(Befehl("halt"), ("system", 0, "halt"), "halt")
            else:
                self._merken(("system", 0, "halt"), "halt")
                self._normal.append(_Auftrag(Befehl("halt")))
            for n in fahrend:
                self.loks[n]["quelle"] = quelle
                offen = self._anhalten(n)
                if t.go_erst_nach_halt:
                    bedingungen.append((("tempo", n, None), offen))
                self._geaendert(n)
        else:
            self._tempo_verwerfen(nur_fahrend=True)
            go = self._offen.get(schl)
            if go and go.wert == "go":
                go.fehler = STOPP_DAZWISCHEN
                del self._offen[schl]
                go.ende(False)
            self._verwerfen(lambda a: a.befehl.art == "go")     # ein wartender STOPP bleibt
        sub = "go" if ein else "stop"
        offen = self._einreihen(Befehl(sub), schl, sub, dringend=not ein)
        offen.quelle = quelle
        if bedingungen:
            self._normal[-1].bedingungen = tuple(bedingungen)
            offen.bis = self.uhr() + self.zeiten["nullen"] + 2 * len(bedingungen) * self.zeiten["abstand"]
        return offen

    def _bekannte_aufnehmen(self) -> None:
        """Loks der Lokliste, von denen die Zentrale noch ein Tempo gemerkt haben könnte."""
        belegt = {lokformat.aus_can_id(n)[1] for n in self.loks} if self.treiber.eine_adresse else set()
        for nummer in self.bekannte or ():
            protokoll_, adresse = lokformat.aus_can_id(nummer)
            if protokoll_ in self.treiber.protokolle and adresse not in belegt:
                self._lok(nummer)
                if self.treiber.eine_adresse:
                    belegt.add(adresse)

    def _go_abbrechen(self, offen: Offen) -> None:
        offen.fehler = NICHT_GENULLT
        self._tempo_verwerfen()
        self._verwerfen(lambda a: a.befehl.art == "go")

    def _exklusiv(self, b: dict, besitzer) -> None:
        e = self.exklusiv
        if e and e["besitzer"] is not besitzer:
            raise Abgelehnt(f"Der Bus ist schon belegt: {e['grund'] or e['profil']}")
        if not b["sekunden"]:
            if e:
                self._freigeben()
            return
        if not e:                                       # Wartendes verfällt, außer Anhalten und Ausschalten
            self._verwerfen(lambda a: a.befehl.art in ("richtung", "go") or (
                a.befehl.art in ("tempo", "funktion") and a.befehl.wert))
            self._abfragen.clear()
            self._stellen.clear()
            for n in list(self.loks):
                self._geaendert(n)
        neu = {"besitzer": besitzer, "profil": b["profil"], "grund": b["grund"], "bis": self.uhr() + b["sekunden"]}
        geaendert = not e or (e["profil"], e["grund"]) != (neu["profil"], neu["grund"])
        self.exklusiv = neu
        if geaendert:
            self._exklusiv_melden()

    def _freigeben(self) -> None:
        self.exklusiv = None
        self._roh.clear()
        self._exklusiv_melden()

    def _exklusiv_melden(self) -> None:
        e = self.exklusiv
        self.verteilen({"typ": "exklusiv", **self.exklusiv_stand(), "_besitzer": e and e["besitzer"]})

    def getrennt(self, besitzer) -> None:
        with self.sperre:
            if self.exklusiv and self.exklusiv["besitzer"] is besitzer:
                self._freigeben()

    def _sim(self, m: dict) -> None:
        """Nur in der Simulation: eine MS2 spielen. {"typ":"sim_ms2","befehl":{…}} oder "stumm"/"getrennt"."""
        if not self.treiber.simulation:
            raise Abgelehnt("sim_ms2 gibt es nur mit der Simulation.")
        ziel = getattr(self.treiber, "attrappe", None) or self.bus
        for feld, name in (("stumm", "stumm"), ("getrennt", "weg")):
            if isinstance(m.get(feld), bool):
                setattr(ziel, name, m[feld])
        if "befehl" in m:
            self.treiber.sim(protokoll.pruefe_befehl(m["befehl"]))
        return None

    # ------------------------------------------------------------ Senden

    def _braucht_stand(self, b: Befehl) -> bool:
        return self.treiber.braucht_stand(b) and self._fahrtrichtung(b.lok) is None

    def _fahrtrichtung(self, nummer: int) -> int | None:
        """Was die Lok jetzt haben müsste: schon gesendet, sonst bekannt. Ein noch wartender Wechsel zählt nicht –
        das Anhalten davor darf die Richtung nicht vorwegnehmen."""
        offen = self._offen.get(("richtung", nummer, None))
        return offen.wert if offen and offen.gesendet else self._lok(nummer)["richtung"]

    def _naechster(self, jetzt: float) -> tuple[_Auftrag | None, Befehl | None]:
        """Der erste sendbare Auftrag der normalen Schlange, oder die Frage, auf die er wartet."""
        gesperrt: set[int] = set()
        for a in list(self._normal):
            if a.lok and a.lok in gesperrt:
                continue
            if a.bedingungen:
                if any(not o.ok if o.fertig.is_set() else self._offen.get(s) is not o for s, o in a.bedingungen):
                    self._go_abbrechen(a.offen)                     # Halt nicht sicher angekommen: kein „Fahrt frei“
                    continue
                if not all(o.fertig.is_set() for _, o in a.bedingungen):
                    break                               # nichts darf am „Fahrt frei“ vorbei
            if self._braucht_stand(a.befehl):
                gesperrt.add(a.lok)
                if not a.gefragt:
                    a.gefragt = True
                    offen = self._offen.get(a.schluessel)
                    if offen:
                        offen.frist = jetzt + self.zeiten["antwort"]
                    return None, Befehl("frage", a.lok)
                continue
            self._normal.remove(a)
            return a, a.befehl
        return None, None

    def schritt(self):
        """Den nächsten Befehl senden. Zurück kommt, was der Treiber gesendet hat, sonst None."""
        roh = profil = None
        with self.sperre:
            if not self.bus_ok:
                return None
            jetzt = self.uhr()
            a = befehl = None
            if self._dringend:
                a = self._dringend.popleft()
                befehl = a.befehl
            elif self._impuls and jetzt >= self._impuls[1]:
                befehl, self._impuls = self._impuls[0], None
                self._stellen_ab = jetzt + self.zeiten["zubehoer_abstand"]
            elif self._roh and self.exklusiv:
                roh, profil = self._roh.popleft(), self.exklusiv["profil"]
            else:
                if self._normal:
                    a, befehl = self._naechster(jetzt)
                if befehl is None and self._stellen and not self._impuls and jetzt >= self._stellen_ab:
                    b, quelle = self._stellen.popleft()
                    self._stellung(b["protokoll"], b["adresse"], b["stellung"], quelle)
                    befehl = Befehl("zubehoer", protokoll=b["protokoll"], adresse=b["adresse"], wert=b["stellung"],
                                    strom=True)
                    self._impuls = (befehl._replace(strom=False), jetzt + self.treiber.impuls_s(b["schaltzeit_ms"]))
                if befehl is None and self._abfragen:
                    a = self._abfragen.popleft()
                    befehl = a.befehl
                if befehl is None:
                    return None
            stand = None
            if befehl is not None and befehl.lok:
                stand = self._fuer_treiber(befehl.lok)
            if a:
                if self._tempo_wartet.get(a.lok) is a:
                    del self._tempo_wartet[a.lok]
                offen = a.offen
                if offen:
                    merken = self._gesendet_werte.setdefault(a.schluessel, [])
                    merken[:] = [(w, t) for w, t in merken if jetzt - t < SELBST_GESENDET] + [(offen.wert, jetzt)]
                if offen and self._offen.get(a.schluessel) is offen:
                    stopp = befehl.art in ("stop", "halt", "nothalt")
                    offen.gesendet = True
                    offen.frist = jetzt + (stopp and self.zeiten["antwort_stopp"] or self.zeiten["antwort"])
        try:
            if roh is not None:
                return self.treiber.senden_roh(roh, profil)
            return self.treiber.senden(befehl, stand)
        except can.Gesperrt as f:
            log.error("%s", f)
        except can.BusFehler as f:
            if befehl is not None and befehl.art == "zubehoer" and not befehl.strom:
                with self.sperre:                       # das „Strom aus“ nachholen, sobald der Bus wieder da ist
                    self._impuls = (befehl, 0.0)
            self.bus_status(False, str(f))
        return None

    def _fuer_treiber(self, nummer: int) -> dict:
        return {"richtung": self._fahrtrichtung(nummer), "tempo": self._lok(nummer)["tempo"]}

    # ------------------------------------------------------------ Empfangen

    def _antwort(self, schluessel, wert) -> bool:
        offen = self._offen.get(schluessel)
        if not offen or offen.wert != wert:             # nur die Bestätigung des eigenen Werts zählt
            return False
        del self._offen[schluessel]
        self._anhaltend.pop(schluessel, None)
        for schlange in (self._dringend, self._normal):     # eine noch wartende Wiederholung oder ein zweites „go“ entfällt
            for a in [a for a in schlange if a.offen is offen
                      and (a.befehl.art == "go" or a.nochmal and self.treiber.eine_abfrage)]:
                schlange.remove(a)
        offen.ende(True)
        return True

    def _uebernommen(self, schluessel) -> None:
        """Jemand anderes hat hier etwas befohlen: unser wartender Befehl ist überholt."""
        self._anhaltend.pop(schluessel, None)
        if schluessel in self._offen:
            self._verwerfen(lambda a: a.schluessel == schluessel)
            offen = self._offen.pop(schluessel, None)
            if offen:
                offen.ende(False)

    def empfangen(self, roh) -> None:
        self.treiber.auswerten(self, roh)

    def _bestaetigt(self, lok: dict, schl: tuple, wert, antwort: bool) -> None:
        eigen = antwort and self._antwort(schl, wert)
        if not eigen and schl not in self._offen:
            lok["quelle"] = "bus"
        lok["fehlt"] = False

    # Meldungen der Treiber. Alle unter der Kernsperre aufrufen.
    # `antwort` False heißt: der Befehl eines anderen.

    def e_zubehoer(self, protokoll_: str, adresse: int, stellung: int) -> None:
        self._stellung(protokoll_, adresse, stellung, "bus")

    def e_tempo(self, nummer: int, wert: int, antwort: bool) -> None:
        schl = ("tempo", nummer, None)
        lok = self._lok(nummer)
        if not antwort:
            self._uebernommen(schl)
        lok["tempo"] = wert
        self._bestaetigt(lok, schl, wert, antwort)
        nothalt = ("system", nummer, "nothalt")
        if not wert:
            self._erfuellt(schl)
            self._erfuellt(nothalt)
        elif not antwort:
            self._anhaltend.pop(nothalt, None)
        if schl not in self._offen:
            lok["soll"] = wert
        self._geaendert(nummer)

    def e_richtung(self, nummer: int, wert: int, antwort: bool) -> None:
        schl = ("richtung", nummer, None)
        lok = self._lok(nummer)
        if wert == 3 and not antwort and lok["richtung"]:
            wert = 3 - lok["richtung"]
        if wert not in (1, 2):
            return
        if not antwort:
            self._uebernommen(schl)
        if lok["richtung"] not in (None, wert):
            lok["tempo"] = lok["soll"] = 0
        lok["richtung"] = wert
        self._bestaetigt(lok, schl, wert, antwort)
        self._geaendert(nummer)

    def e_funktion(self, nummer: int, nr: int, wert: int, antwort: bool) -> None:
        schl = ("funktion", nummer, nr)
        lok = self._lok(nummer)
        if not antwort:
            self._uebernommen(schl)
            if not wert or (nummer, nr) in self._aus:   # ausgeschaltet oder von jemandem neu eingeschaltet
                self._aus_vergessen(nummer, nr)
        lok["funktionen"][nr] = wert
        self._bestaetigt(lok, schl, wert, antwort)
        if not wert:
            self._aus_bestaetigt(nummer, nr)
        self._geaendert(nummer)

    def e_nothalt(self, nummer: int, antwort: bool) -> None:
        self._tempo_verwerfen(nummer)
        lok = self._lok(nummer)
        lok["tempo"] = lok["soll"] = 0
        self._bestaetigt(lok, ("system", nummer, "nothalt"), "nothalt", antwort)
        self._erfuellt(("system", nummer, "nothalt"))
        self._erfuellt(("tempo", nummer, None))
        self._geaendert(nummer)

    def e_spannung(self, ein: bool, antwort: bool) -> None:
        schl = ("system", 0, "gleis")
        sub = "go" if ein else "stop"
        offen = self._offen.get(schl)
        if not antwort and offen and offen.wert == "go" and not ein:     # ein fremdes „go“ streicht keinen STOPP
            self._uebernommen(schl)
            offen = None
        if not ein:                                     # auch ein fremder STOPP: nichts Fahrendes nachschieben
            self._tempo_verwerfen(nur_fahrend=True)
        quelle = offen.quelle if offen and offen.wert == sub else "bus"
        self._spannung(ein, quelle)
        if antwort:
            self._antwort(schl, sub)
        if not ein or not antwort:                      # aus, oder ein anderer hat danach eingeschaltet
            self._erfuellt(schl)

    def e_halt(self, antwort: bool) -> None:
        self._tempo_verwerfen()
        for n, lok in list(self.loks.items()):
            self._offen.pop(("tempo", n, None), None)
            lok["tempo"] = lok["soll"] = 0
            self._geaendert(n)
        if antwort:
            self._antwort(("system", 0, "halt"), "halt")
        self._alles_angehalten()

    def _alles_angehalten(self) -> None:
        """„Halt“ an alle ist angekommen: damit sind auch die einzelnen Nullen erledigt."""
        for schl in [s for s in self._anhaltend if s[2] != "gleis"]:
            self._erfuellt(schl)

    # Zentralen, die ihren Zustand berichten statt Befehle zu spiegeln

    def e_strom(self, ein: bool, *, bestaetigt: bool = True, abbrechen: bool = False) -> None:
        """`bestaetigt`: zählt als Antwort auf unseren Befehl. `abbrechen`: jemand hat gerade ausgeschaltet.
        Ein Bericht hebt nie unseren eigenen STOPP auf."""
        schl = ("system", 0, "gleis")
        sub = "go" if ein else "stop"
        offen = self._offen.get(schl)
        if not ein:
            if abbrechen and offen and offen.wert == "go" and not offen.gesendet:
                self._uebernommen(schl)
                offen = None
            if abbrechen or self.gleisspannung:
                self._tempo_verwerfen(nur_fahrend=True)
        quelle = offen.quelle if offen and offen.wert == sub else "bus"
        self._spannung(ein, quelle)
        if bestaetigt and offen and offen.wert == sub and offen.gesendet:
            self._antwort(schl, sub)
        if not ein:
            self._erfuellt(schl)

    def e_angehalten(self, ja: bool) -> None:
        if ja and not self.angehalten:
            self._alle_stehen()
        self._angehalten(ja)

    def _alle_stehen(self) -> None:
        self._tempo_verwerfen(nur_fahrend=True)
        for n, lok in list(self.loks.items()):
            if lok["tempo"] is not None or lok["soll"]:
                lok["tempo"] = lok["soll"] = 0
                self._geaendert(n)

    def e_alle_halt(self) -> None:
        """Die Zentrale hat alle Loks angehalten (unser Halt oder der eines anderen)."""
        self._alle_stehen()
        self._angehalten(True)
        offen = self._offen.get(("system", 0, "halt"))
        if offen and offen.gesendet:
            self._antwort(("system", 0, "halt"), "halt")
        self._alles_angehalten()

    def e_lok(self, nummer: int, tempo: int | None, richtung: int | None, funktionen: dict[int, int]) -> None:
        """Ein Lokzustand, wie ihn die Zentrale berichtet."""
        jetzt, lok = self.uhr(), self._lok(nummer)

        def neu(schl, wert, alt) -> None:
            offen = self._offen.get(schl)
            if offen and offen.wert == wert and offen.gesendet:
                self._antwort(schl, wert)
                return
            eigenes = any(w == wert and jetzt - t < SELBST_GESENDET for w, t in self._gesendet_werte.get(schl, ()))
            if wert != alt and not eigenes:
                if offen and alt is not None:
                    self._uebernommen(schl)
                if schl not in self._offen:
                    lok["quelle"] = "bus"
                    if schl[0] == "tempo" and wert and alt is not None:     # ein anderer fährt die Lok
                        self._anhaltend.pop(schl, None)
                        self._anhaltend.pop(("system", nummer, "nothalt"), None)
                    if schl[0] == "funktion" and (not wert or alt == 0 and (nummer, schl[2]) in self._aus):
                        self._aus_vergessen(nummer, schl[2])

        nothalt = self._offen.get(("system", nummer, "nothalt"))
        if tempo == 0 and nothalt and nothalt.gesendet:
            self._antwort(("system", nummer, "nothalt"), "nothalt")
        if richtung is not None:
            neu(("richtung", nummer, None), richtung, lok["richtung"])
            lok["richtung"] = richtung
        if tempo is not None:
            schl = ("tempo", nummer, None)
            neu(schl, tempo, lok["tempo"])
            lok["tempo"] = tempo
            if schl not in self._offen:
                lok["soll"] = tempo
            if not tempo:
                self._erfuellt(schl)
                self._erfuellt(("system", nummer, "nothalt"))
        for nr, wert in funktionen.items():
            neu(("funktion", nummer, nr), wert, lok["funktionen"].get(nr))
            lok["funktionen"][nr] = wert
            if not wert:
                self._aus_bestaetigt(nummer, nr)
        lok["fehlt"] = False
        self._geaendert(nummer)

    def _aus_vergessen(self, nummer: int, nr: int) -> None:
        self._hoechstens.pop((nummer, nr), None)
        self._aus.discard((nummer, nr))

    def _aus_bestaetigt(self, nummer: int, nr: int) -> None:
        """Die Zentrale meldet „aus“ und unser „aus“ wartet nicht mehr: erledigt."""
        if (nummer, nr) in self._aus and ("funktion", nummer, nr) not in self._offen:
            self._aus_vergessen(nummer, nr)

    def e_vergessen(self, nummer: int) -> None:
        """Von dieser Lok erfahren wir nichts mehr. `soll` bleibt: vor „Fahrt frei“ wird sie genullt."""
        if nummer in self.loks:
            self.loks[nummer].update(tempo=None, richtung=None, funktionen={})
            self._geaendert(nummer)

    def e_melder(self, adresse: str, kanal: int, belegt: bool) -> None:
        """Rückmelder der Zentrale, als Melder `adresse` mit Kanälen."""
        n = self.rueckmelder.get(adresse)
        neu = n is None
        if neu:
            n = self.rueckmelder[adresse] = {"adresse": adresse, "online": True, "kanaele": 0, "belegt": []}
        da = len(n["belegt"]) >= kanal
        n["belegt"].extend([None] * (kanal - len(n["belegt"])))
        n["kanaele"] = max(n["kanaele"], kanal)
        geaendert = not da or n["belegt"][kanal - 1] is not belegt
        n["belegt"][kanal - 1] = belegt
        if neu or not n["online"]:
            n["online"] = True
            self.verteilen({"typ": "melderstatus", **n, "belegt": list(n["belegt"])})
        if geaendert:
            self.verteilen({"typ": "melder", "adresse": adresse, "kanal": kanal, "belegt": belegt})

    def e_railcom(self, nummer: int, kmh: int | None, guete: int | None) -> None:
        p, adresse = lokformat.aus_can_id(nummer)
        neu = {"protokoll": p, "adresse": adresse, **({"kmh": kmh} if kmh is not None else {}),
               **({"guete": guete} if guete is not None else {})}
        alt = self.railcom.get(nummer)
        if alt and {k: v for k, v in alt.items() if k != "zeit"} == neu and time.time() - alt["zeit"] < RAILCOM_NEU:
            return
        self.railcom[nummer] = {**neu, "zeit": round(time.time(), 1)}
        self.verteilen({"typ": "railcom", **self.railcom[nummer]})

    def e_block(self, melder: str, loks: list[tuple[int, str | None]]) -> None:
        liste = []
        for nummer, richtung in loks:
            p, adresse = lokformat.aus_can_id(nummer)
            liste.append({"protokoll": p, "adresse": adresse, "richtung": richtung})
        if self.bloecke.get(melder, {}).get("loks") != liste:
            self.bloecke[melder] = {"melder": melder, "loks": liste}
            self.verteilen({"typ": "block", **self.bloecke[melder]})

    def _melder_unbekannt(self) -> None:
        for n in self.rueckmelder.values():
            for i, belegt in enumerate(n["belegt"]):
                if belegt is not None:
                    n["belegt"][i] = None
                    self.verteilen({"typ": "melder", "adresse": n["adresse"], "kanal": i + 1, "belegt": None})
            if n["online"]:
                n["online"] = False
                self.verteilen({"typ": "melderstatus", **n, "belegt": list(n["belegt"])})
        for melder in self.bloecke:
            self.verteilen({"typ": "block", "melder": melder, "loks": None})     # unbekannt, nicht „leer“
        self.bloecke.clear()
        self.railcom.clear()

    # ------------------------------------------------------------ Bus und Zeit

    def bus_status(self, ok: bool, text: str) -> None:
        with self.sperre:
            if (self.bus_ok, self.bus_text) == (ok, text):
                return
            verloren, wieder = self.bus_ok and not ok, ok and not self.bus_ok
            self.bus_ok, self.bus_text = ok, text
            (log.info if ok else log.warning)("Bus %s: %s", self.treiber.name, text)
            self.verteilen({"typ": "status", "bus": self.treiber.name, "ok": ok, "text": text,
                            "nur_lesen": self.nur_lesen})
            if ok:                                      # unbestätigtes „aus“ sofort nachholen
                self._hoechstens.update(dict.fromkeys(self._aus, 0.0))
            if verloren:                                # ab jetzt wissen wir nichts mehr
                self._verwerfen(lambda a: True)
                self._abfragen.clear()
                self._roh.clear()
                self._stellen.clear()                   # ein laufender Impuls bekommt sein „aus“ später
                offene, self._offen = list(self._offen.values()), {}
                for offen in offene:
                    offen.ende(False)
                self._gefragt.clear()
                self._gesendet_werte.clear()
                self.angehalten = False
                self._melder_unbekannt()
                self._spannung(None, "bus")
                for n, lok in list(self.loks.items()):
                    lok.update(tempo=None, richtung=None, funktionen={}, fehlt=False, quelle="bus")
                    self._geaendert(n)
            if wieder:
                self._nachholen()
            self._wecker.notify_all()

    def takt(self) -> None:
        """Antwortfristen, „hoechstens_s“ und das Ende von „exklusiv“."""
        with self.sperre:
            jetzt = self.uhr()
            if self.exklusiv and jetzt >= self.exklusiv["bis"]:
                self._freigeben()
            go = self._offen.get(("system", 0, "gleis"))
            if go and go.bis is not None and not go.gesendet and jetzt >= go.bis:
                self._go_abbrechen(go)
            for schl, offen in list(self._offen.items()):
                if offen.frist is not None and jetzt >= offen.frist and self._offen.get(schl) is offen:
                    self._ohne_antwort(schl, offen)
            if self.bus_ok and not self.exklusiv:
                for (nummer, nr), frist in list(self._hoechstens.items()):
                    offen = self._offen.get(("funktion", nummer, nr))
                    if jetzt >= frist and not (offen and offen.wert == 0):
                        self._aus.add((nummer, nr))         # bleibt, bis die Zentrale es bestätigt
                        self._hoechstens[(nummer, nr)] = jetzt + self.zeiten["nachholen"]
                        self._einreihen(Befehl("funktion", nummer, 0, nr), ("funktion", nummer, nr), 0)
                        self._geaendert(nummer)

    def _ohne_antwort(self, schl: tuple, offen: Offen) -> None:
        art, nummer, was = schl
        stopp = art == "system" and offen.wert != "go"
        ruhig = art in ("tempo", "funktion") and offen.wert == 0 and not self.exklusiv
        versuche = self.treiber.versuche_stopp if stopp else self.treiber.versuche_ruhig
        if (stopp or ruhig) and offen.gesendet and offen.wiederholt < versuche:    # Anhalten und Ausschalten
            offen.wiederholt, offen.frist = offen.wiederholt + 1, None
            if art == "system":
                befehl = Befehl(offen.wert, nummer, wiederholt=True)
            else:
                befehl = Befehl(art, nummer, 0, was, wiederholt=True)
            auftrag = _Auftrag(befehl, schl, nummer, nochmal=True, offen=offen)
            if stopp:
                self._dringend.append(auftrag)
            elif self.treiber.go_erst_nach_halt:        # nicht hinter ein „Fahrt frei“, das darauf wartet
                self._normal.appendleft(auftrag)
            else:
                self._normal.append(auftrag)
            self._wecker.notify_all()
            return
        self._verwerfen(lambda a: a.gefragt and a.schluessel == schl)   # wartet vergeblich auf die Richtung
        if self._offen.get(schl) is offen:
            del self._offen[schl]
        offen.ende(False)
        if nummer:
            self._lok(nummer)["fehlt"] = True
            self._geaendert(nummer)

    # ------------------------------------------------------------ Schleifen

    def starten(self) -> None:
        for name, ziel in (("lesen", self._lesen), ("senden", self._senden), ("takt", self._takten)):
            t = threading.Thread(target=ziel, name=f"can-{name}", daemon=True)
            t.start()
            self._threads.append(t)

    def stoppen(self) -> None:
        """Beendet die Schleifen. Gesendet wird nur noch das „Strom aus“ eines laufenden Schaltimpulses."""
        self._halt.set()
        with self.sperre:
            self._wecker.notify_all()
        for t in self._threads:
            t.join(2)
        self._threads.clear()
        with self.sperre:
            impuls, self._impuls = self._impuls, None
        if impuls and self.bus_ok:
            try:
                self.treiber.senden(impuls[0])
            except (can.BusFehler, can.Gesperrt) as f:
                log.warning("%s", f)
        self.treiber.schliessen()
        self.treiber.beenden()

    def _oeffnen(self) -> bool:
        try:
            self.treiber.oeffnen()
            self.treiber.nach_oeffnen()
        except can.BusFehler as f:
            self.bus_status(False, str(f))
            return False
        self.bus_status(True, f"{self.treiber.name} aktiv" + (" · nur lesen" if self.nur_lesen else ""))
        return True

    def _lesen(self) -> None:
        offen, geprueft, t = False, 0.0, self.treiber
        while not self._halt.is_set():
            if offen and not self.bus_ok:               # der Sender hat einen Fehler gemeldet
                offen = False
                t.schliessen()
                self._halt.wait(self.zeiten["wiederholen"])
                continue
            if not offen:
                offen = self._oeffnen()
                if not offen:
                    self._halt.wait(self.zeiten["wiederholen"])
                    continue
            try:
                t.takt()
                if time.monotonic() - geprueft > self.zeiten["pruefen"]:
                    geprueft = time.monotonic()
                    if grund := t.stoerung():
                        raise can.BusFehler(grund)
                r = t.empfangen(min(0.2, self.zeiten["pruefen"]))
                if r:
                    self.empfangen(r)
            except can.BusFehler as f:
                offen = False
                t.schliessen()
                self.bus_status(False, str(f))
                self._halt.wait(self.zeiten["wiederholen"])
            except Exception:                           # noqa: BLE001 – das Mitlesen darf nie sterben
                log.exception("Fehler beim Lesen vom Bus")

    def _senden(self) -> None:
        while not self._halt.is_set():
            r = self.schritt()
            if r is None:
                with self.sperre:
                    if not (self.bus_ok and (self._dringend or self._normal or self._abfragen or self._roh)):
                        self._wecker.wait(0.01 if self._impuls or self._stellen else 0.2)
                        continue
                time.sleep(0.005)
            elif pause := self.treiber.pause(r, self.zeiten["abstand"]):
                time.sleep(pause)

    def _takten(self) -> None:
        while not self._halt.wait(0.05):
            self.takt()
