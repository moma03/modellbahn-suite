#!/usr/bin/env python3
"""SpDrS60-Kachelsatz für den Stelltisch erzeugen.

Ein Tischfeld ist wie im Original 54 x 34 mm groß, die SVG-Koordinaten sind Millimeter
(viewBox 0 0 54 34). Gleise schließen an den Kantenmitten (W, O) und an den Ecken
(NW, NO, SW, SO) an – Diagonalen laufen also von Ecke zu Ecke (ca. 32°).

Der Bahnsteig ist keine eigene Kachel, sondern die dunkle obere oder untere Hälfte
eines beliebigen Feldes (so wie bei den Erbert-/SMF-Feldern „… Bahnsteig oben/unten“).
Die Darstellung überlagert ihn; hier entstehen nur Beispiele für den Katalog.

Erzeugt neben diesem Skript:
  svg/<name>.svg            Einzelkacheln, eigenständig (mit Feld und CSS)
  svg/beispiel_*.svg        Beispiele mit Bahnsteighälften
  stelltisch.css            gemeinsame Gestaltung, Zustände über Klassen
  kacheln.json              Metadaten (Verbindungen, Lagen, Signalrichtung) + SVG-Inhalt
  Kachelkatalog.md          Übersicht (Markdown)

Aufruf: python3 erzeuge_kacheln.py   (nur Standardbibliothek)
Die Weboberflächen baut ../app/baue.py (ruft dieses Skript mit auf).
"""
import contextlib
import html
import json
import math
from pathlib import Path

HIER = Path(__file__).resolve().parent
B, H = 54.0, 34.0            # Tischfeld in mm
MX, MY = B / 2, H / 2
MELDER = 1.8                 # Stärke der Leuchtmelder im Band
PX_PRO_MM = 4                # Anzeigegröße der Einzeldateien (216 x 136 px)

SPIEGEL_X = {"W": "O", "O": "W", "NW": "NO", "NO": "NW", "SW": "SO", "SO": "SW", "N": "N", "S": "S"}
SPIEGEL_Y = {"W": "W", "O": "O", "NW": "SW", "SW": "NW", "NO": "SO", "SO": "NO", "N": "S", "S": "N"}
PUNKT = {"W": (0, MY), "O": (B, MY), "NW": (0, 0), "NO": (B, 0),
         "SW": (0, H), "SO": (B, H), "N": (MX, 0), "S": (MX, H), "M": (MX, MY)}

# Gruppentastenfelder: Farben nach „Anordnung von Gruppentasten, Meldern und Zählwerken
# in den Gruppentastenblöcken – Bauform Siemens“ (research/TastenMelderZaehlwerke.pdf)
GT_FARBEN = {
    "blau": "#2f4fae", "rot": "#df3a2c", "gruen": "#5aa843", "dunkelgruen": "#33833c",
    "dunkelgrau": "#4d4e4c", "grau": "#9b9c97", "gelb": "#dcbd36", "braun": "#5b2320",
    "hellgrau": "#c4c5c0", "beige": "#d6d6c2",
}

CSS = """\
.kachel,.stelltisch{--feld:#9d9e99;--bahnsteig:#7c7d77;--bue:#5a5b55;--band:#131313;\
--aus:#3d3e3b;--aus-rand:#242422;--gelb:#f7d94c;--weiss:#f6f4ea;--rot:#ec4230;--gruen:#45d860;\
--taste:#171717;--taste-rand:#62635e;--grau-taste:#a6a7a2;--grau-taste-rand:#3f403c;\
--punkt-rot:#cc2c21;--punkt-gelb:#e6bc2c;--schild:#f3f2eb;--schild-rand:#6a6b66;--schrift:#151515;\
--gtm-aus:#a9aaa5;--zaehler:#f4f3ec;--blau:#4f8cff;--strasse:#7b7c76;""" + "".join(f"--gtf-{n}:{c};" for n, c in GT_FARBEN.items()) + """}
.feld{fill:var(--feld)}
""" + "".join(f".feld.gtf-{n}{{fill:var(--gtf-{n})}}\n" for n in GT_FARBEN) + """\
.bahnsteig{fill:var(--bahnsteig)}
.kette{fill:var(--schild)}
.pfeil-marke{fill:var(--schild);stroke:#2a2a28;stroke-width:.3;stroke-linejoin:round}
.kante-licht{fill:none;stroke:#fff;stroke-opacity:.3;stroke-width:.5}
.kante-schatten{fill:none;stroke:#000;stroke-opacity:.22;stroke-width:.5}
.band{fill:none;stroke:var(--band);stroke-width:5;stroke-linejoin:round}
.band-duenn{fill:none;stroke:var(--band);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.mast{fill:none;stroke:var(--band);stroke-width:1.3}
.voll{fill:var(--band)}
.bue-streifen{fill:var(--bue)}
.m{fill:var(--aus);stroke:var(--aus-rand);stroke-width:.25}
.ms{fill:none;stroke:var(--aus);stroke-width:.6;stroke-linecap:round;stroke-linejoin:round}
.m.gelb{fill:var(--gelb);stroke:var(--gelb)}
.m.weiss{fill:var(--weiss);stroke:var(--weiss)}
.m.rot{fill:var(--rot);stroke:var(--rot)}
.m.gruen{fill:var(--gruen);stroke:var(--gruen)}
.m.blau{fill:var(--blau);stroke:var(--blau)}
.m.gelb,.m.weiss,.m.rot,.m.gruen,.m.blau{stroke-opacity:.45;stroke-width:.9}
.ms.gelb{stroke:var(--gelb)}.ms.weiss{stroke:var(--weiss)}.ms.rot{stroke:var(--rot)}
.m.gtm{fill:var(--gtm-aus);stroke:#2c2c2a;stroke-width:.25;stroke-opacity:1}
.m.gtm.gelb{fill:var(--gelb)}.m.gtm.rot{fill:var(--rot)}.m.gtm.weiss{fill:var(--weiss)}
.blink{animation:blinken 1s steps(1,end) infinite}
.ms.blink{animation-name:blinken-strich}
@keyframes blinken{50%{fill:var(--aus);stroke:var(--aus-rand);stroke-opacity:1;stroke-width:.25}}
@keyframes blinken-strich{50%{stroke:var(--aus)}}
.taste{cursor:pointer}
.wt{fill:var(--taste);stroke:var(--taste-rand);stroke-width:.5}
.gtaste{fill:var(--grau-taste);stroke:var(--grau-taste-rand);stroke-width:.45}
.punkt-rot{fill:var(--punkt-rot)}.punkt-gelb{fill:var(--punkt-gelb)}
.glanz{fill:#fff;opacity:.2;pointer-events:none}
.taste.zu .ring{stroke:var(--rot);stroke-width:1.1}
.taste.selbst .ring{stroke:var(--gruen);stroke-width:1.1}
.taste.gewaehlt .ring{stroke:var(--weiss);stroke-width:1;animation:blinken-ring .5s steps(1,end) infinite}
@keyframes blinken-ring{50%{stroke:var(--aus-rand)}}
.schild{fill:var(--schild);stroke:var(--schild-rand);stroke-width:.3}
.schrift,.schrift-gross,.schrift-gt,.schrift-gtm,.zw-ziffer{font-family:"Arial Narrow","Roboto Condensed",\
"Helvetica Neue",Arial,sans-serif;font-weight:700;text-anchor:middle;dominant-baseline:central;pointer-events:none}
.schrift{font-size:3.6px;fill:var(--schrift)}
.schrift-gross{font-size:5.2px;fill:var(--schrift)}
.schrift-gt{font-size:2.9px;fill:var(--schrift)}
.schrift-gtm{font-size:2.6px;fill:var(--schrift)}
.zw-gehaeuse{fill:var(--zaehler);stroke:#2a2a28;stroke-width:.35}
.zw-strich{stroke:#2a2a28;stroke-width:.3}
.zw-ziffer{font-family:"Courier New",Courier,monospace;font-size:4.6px;fill:#141414}
.strasse{fill:var(--strasse)}
.zn-feld{fill:#fbfaf5;stroke:#2a2a28;stroke-width:.35}
.zn-ziffer{font-family:"Arial Narrow","Roboto Condensed",Arial,sans-serif;font-weight:700;font-size:6.4px;fill:#d8261b;
  fill-opacity:.35;text-anchor:middle;dominant-baseline:central;pointer-events:none}
.schraffur{fill:none;stroke:#3a3b38;stroke-width:.45}
.rahmen-dunkel{fill:#6a6b66;stroke:#1d1d1c;stroke-width:.8}
.drehknopf{fill:#e9e8e1;stroke:#1d1d1c;stroke-width:.7}
.gelaender{fill:none;stroke:var(--band);stroke-width:1.1;stroke-linecap:round;stroke-linejoin:round}
.tunnelwand{fill:none;stroke:var(--band);stroke-width:1;stroke-dasharray:2.2 1.4}
"""


def zahl(v):
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


class Kachel:
    """Sammelt die SVG-Teile einer Kachel. Spiegelt die Geometrie, aber nie die Schrift."""

    def __init__(self, sx=False, sy=False):
        self.sx, self.sy = sx, sy
        self.teile = []
        self.ausfuehrung, self.kette, self.awanst_ort = None, False, None      # Weichen-Ausführung, siehe weiche_als()
        self._rahmen = []                     # lokale Rahmen (ox, oy, s, dreh), der innerste zuletzt

    @contextlib.contextmanager
    def rahmen(self, ox=0.0, oy=0.0, s=1.0, dreh=0, wende_y=None):
        """Die folgenden Teile verschoben, skaliert und (dreh=90) im Uhrzeigersinn gedreht zeichnen –
        so passt ein waagerecht entworfenes Signalsymbol an ein schräges oder senkrechtes Gleis.
        wende_y: vorher an der Waagerechten y = wende_y spiegeln (hebt eine einzelne Spiegelung auf)."""
        self._rahmen.append((ox, oy, s, dreh, wende_y))
        try:
            yield self
        finally:
            self._rahmen.pop()

    def massstab(self):
        m = 1.0
        for _, _, s_, _, _ in self._rahmen:
            m *= s_
        return m

    def p(self, x, y):
        for ox, oy, s_, dreh, wende_y in reversed(self._rahmen):
            if wende_y is not None:
                y = 2 * wende_y - y
            x, y = x * s_, y * s_
            if dreh == 90:
                x, y = -y, x
            x, y = x + ox, y + oy
        return (B - x if self.sx else x, H - y if self.sy else y)

    def anschluss(self, name):
        if name is None:
            return None
        if self.sx:
            name = SPIEGEL_X[name]
        if self.sy:
            name = SPIEGEL_Y[name]
        return name

    @staticmethod
    def _attr(attrs):
        return "".join(f' {k.replace("_", "-")}="{html.escape(str(v), quote=True)}"'
                       for k, v in attrs.items() if v is not None)

    def _punkte(self, punkte):
        return " ".join(f"{zahl(x)},{zahl(y)}" for x, y in (self.p(*q) for q in punkte))

    # --- Grundformen ---
    def linie(self, punkte, klasse, **a):
        self.teile.append(f'<polyline class="{klasse}" points="{self._punkte(punkte)}"{self._attr(a)}/>')

    def vieleck(self, punkte, klasse, **a):
        self.teile.append(f'<polygon class="{klasse}" points="{self._punkte(punkte)}"{self._attr(a)}/>')

    def rechteck(self, x, y, b, h, klasse, rx=0, **a):
        if self.kette and a.get("data_rolle") in ("spm", "stuem"):
            quer = b > h
            von, bis = ((x, y + h / 2), (x + b, y + h / 2)) if quer else ((x + b / 2, y), (x + b / 2, y + h))
            return self._als_kette(von, bis, a)
        (x1, y1), (x2, y2) = self.p(x, y), self.p(x + b, y + h)
        ecke = f' rx="{zahl(rx * self.massstab())}"' if rx else ""
        self.teile.append(
            f'<rect class="{klasse}" x="{zahl(min(x1, x2))}" y="{zahl(min(y1, y2))}" '
            f'width="{zahl(abs(x2 - x1))}" height="{zahl(abs(y2 - y1))}"{ecke}{self._attr(a)}/>')

    def kreis(self, x, y, r, klasse, roh=False, **a):
        cx, cy = (x, y) if roh else self.p(x, y)
        r = r if roh else r * self.massstab()
        self.teile.append(f'<circle class="{klasse}" cx="{zahl(cx)}" cy="{zahl(cy)}" r="{zahl(r)}"{self._attr(a)}/>')

    def text(self, x, y, inhalt, klasse, **a):
        tx, ty = self.p(x, y)
        self.teile.append(f'<text class="{klasse}" x="{zahl(tx)}" y="{zahl(ty)}"{self._attr(a)}>'
                          f'{html.escape(inhalt)}</text>')

    def gruppe(self, klasse=None, **a):
        k = f' class="{klasse}"' if klasse else ""
        self.teile.append(f'<g{k}{self._attr(a)}>')

    def ende(self):
        self.teile.append("</g>")

    # --- Stelltisch-Elemente ---
    def band(self, *punkte):
        self.linie(punkte, "band")

    def balken(self, a, b, t0, t1, dicke, klasse, **attrs):
        """Rechteck entlang der Strecke a→b zwischen den Anteilen t0..t1."""
        if self.kette and attrs.get("data_rolle") in ("spm", "stuem"):
            ort = lambda t: (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            return self._als_kette(ort(t0), ort(t1), attrs)
        (ax, ay), (bx, by) = a, b
        dx, dy = bx - ax, by - ay
        laenge = math.hypot(dx, dy)
        nx, ny = -dy / laenge * dicke / 2, dx / laenge * dicke / 2
        x0, y0 = ax + dx * t0, ay + dy * t0
        x1, y1 = ax + dx * t1, ay + dy * t1
        self.vieleck([(x0 + nx, y0 + ny), (x1 + nx, y1 + ny), (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)],
                     klasse, **attrs)

    def _als_kette(self, von, bis, a):
        """Weiche ohne Gleismelder: Quadrate statt Leuchtstreifen; in den Strängen zeigen sie die Lage."""
        self.kette = False
        lage = a["data_rolle"] == "stuem"
        _kette(self, von, bis, rolle="stuem" if lage else None, v=a["data_v"] if lage else None, lage=a.get("data_lage"))
        self.kette = True

    def gm(self, x0, x1, v, rolle="gm", **a):
        """Waagerechter Leuchtmelder im Band; v = Indizes der Verbindungen, zu denen er gehört."""
        self.rechteck(x0, MY - MELDER / 2, x1 - x0, MELDER, "m", rx=0.35, data_rolle=rolle, data_v=v, **a)

    def gm_schraeg(self, a, b, t0, t1, v, rolle="gm", **attrs):
        self.balken(a, b, t0, t1, MELDER, "m", data_rolle=rolle, data_v=v, **attrs)

    def lampe(self, x, y, r, rolle, farbe):
        self.kreis(x, y, r, "m", data_rolle=rolle, data_farbe=farbe)

    def schild(self, x, y, b, h, inhalt, klasse="schrift"):
        self.rechteck(x, y, b, h, "schild", rx=0.5)
        self.text(x + b / 2, y + h / 2, inhalt, klasse, data_rolle="name")

    def glanz(self, x, y, r):
        cx, cy = self.p(x, y)          # Licht fällt immer von links oben
        r *= self.massstab()
        self.kreis(cx - r * 0.32, cy - r * 0.36, r * 0.42, "glanz", roh=True)

    def weichenmelder(self, x1, x2, y, r):
        """Sperrmelder (rot) und Verschlussmelder (gelb) einer Weiche. Das Paar wandert mit der
        Spiegelung, die Reihenfolge nicht: rot links, gelb rechts, wie bei den Siemens-Feldern
        (SMF-Preisliste: Weiche waagerecht rechts und links haben dieselbe Folge).
        Je nach Ausführung der Weiche steht dort etwas anderes."""
        mitte = (x1 + x2) / 2
        if self.ausfuehrung == "schluessel":
            mitte = 5.7 if mitte < 7.5 else min(mitte, 48)
            _schluessel(self, mitte - 3.4, y, "slm", "rot")
            if not self.kette:
                self.kreis(mitte + 3.8, y, 1.5, "m", data_rolle="vm", data_farbe="gelb")
            return
        if self.ausfuehrung == "awanst":
            mx, my, sx, sy = self.awanst_ort
            self.kreis(mx + 2, my - 1.6, 2.9, "voll")
            self.kreis(mx + 2, my - 1.6, 1.6, "m", data_rolle="awm", data_farbe="rot")
            self.rechteck(mx - 7.5, my - 3.2, 6.4, 3.4, "m gtm", rx=0.3, data_rolle="ak")
            self.text(mx - 4.3, my - 1.5, "AK", "schrift-gtm")
            return _schluessel(self, sx, sy, None, None, klasse="kette")
        if self.ausfuehrung == "schutz":
            return
        if self.kette:
            return self.kreis(mitte, y, r, "m", data_rolle="sperrm", data_farbe="rot")
        (a, ya), (b, _) = self.p(x1, y), self.p(x2, y)
        links, rechts = min(a, b), max(a, b)
        self.kreis(links, ya, r, "m", roh=True, data_rolle="sperrm", data_farbe="rot")
        self.kreis(rechts, ya, r, "m", roh=True, data_rolle="vm", data_farbe="gelb")

    def weichentaste(self, x=MX, y=MY, r=3.0):
        if self.ausfuehrung == "awanst":        # nur über Fahrstraßen, am Tisch keine Taste
            return
        self.gruppe("taste", data_rolle="wt")
        self.kreis(x, y, r, "wt ring")
        self.glanz(x, y, r)
        self.ende()

    def graue_taste(self, x, y, rolle, punkt=None, r=3.2, **a):
        self.gruppe("taste", data_rolle=rolle, **a)
        self.kreis(x, y, r, "gtaste ring")
        if punkt:
            self.kreis(x, y, r * 0.36, f"punkt-{punkt}")
        self.glanz(x, y, r)
        self.ende()

    def mast(self, x_schirm, x_fuss):
        self.linie([(x_schirm, 7.75), (x_fuss, 7.75)], "mast")
        self.linie([(x_fuss, 4.3), (x_fuss, 11.2)], "mast")

    # --- Gruppentastenfelder ---
    def gt_taste(self, x, y, kuerzel, beschriftung=None, lampe=False):
        if lampe:
            self.kreis(x, y - 6.6, 1.15, "m", data_rolle="gtl", data_farbe=lampe if isinstance(lampe, str) else "weiss")
        self.graue_taste(x, y, "gt", r=3.3, data_gt=kuerzel)
        text = beschriftung if beschriftung is not None else kuerzel
        if text:
            breite = max(9.5, 1.55 * len(text) + 2.5)
            self.rechteck(x - breite / 2, y + 5.2, breite, 4.6, "schild", rx=0.4)
            self.text(x, y + 7.5, text, "schrift-gt")

    def gt_zaehler(self, x0, y0, kuerzel, beschriftung=None, breite=26.0):
        self.gruppe(data_zaehlt=kuerzel)
        self.rechteck(x0, y0, breite, 8.6, "zw-gehaeuse", rx=0.4)
        for i in range(4):
            if i:
                xs = x0 + breite * i / 4
                self.linie([(xs, y0 + 1.2), (xs, y0 + 7.4)], "zw-strich")
            self.text(x0 + breite * (i + 0.5) / 4, y0 + 4.4, "0", "zw-ziffer",
                      data_rolle="zaehler", data_stelle=i)
        self.ende()
        if beschriftung:
            b = max(10, 1.55 * len(beschriftung) + 2.5)
            self.rechteck(x0 + breite / 2 - b / 2, y0 + 10.2, b, 4.6, "schild", rx=0.4)
            self.text(x0 + breite / 2, y0 + 12.5, beschriftung, "schrift-gt")

    def gt_melder(self, x, y, breite, text, melder=None):
        self.rechteck(x, y, breite, 4.6, "m gtm", rx=0.3, data_rolle="gtm", data_melder=melder)
        self.text(x + breite / 2, y + 2.3, text, "schrift-gtm")


# ---------------------------------------------------------------- Kacheltypen
# Jede Funktion zeichnet die Kachel in Grundlage und gibt die Metadaten zurück.
# Verbindungen: [Anschluss a, Anschluss b (None = Gleisende), Lage, die dafür nötig ist]

def t_gleis(k):
    k.band(PUNKT["W"], PUNKT["O"])
    k.gm(19, 35, "0")
    return {"art": "gleis", "verbindungen": [["W", "O"]]}


def t_gleis_ohne_freimeldung(k):
    _kettenband(k, PUNKT["W"], PUNKT["O"])
    return {"art": "gleis", "freimeldung": False, "verbindungen": [["W", "O"]]}


def t_diagonale(k):
    k.band(PUNKT["NW"], PUNKT["SO"])
    k.gm_schraeg(PUNKT["NW"], PUNKT["SO"], 0.375, 0.625, "0")
    return {"art": "gleis", "verbindungen": [["NW", "SO"]]}


def t_knick(k):
    k.band(PUNKT["W"], PUNKT["M"], PUNKT["SO"])
    k.gm(5, 20, "0")
    return {"art": "gleis", "verbindungen": [["W", "SO"]]}


def t_senkrecht(k):
    """Senkrechtes Gleis – für Schleifen und U-Formen, wie SMF „Gleis senkrecht“."""
    k.band(PUNKT["N"], PUNKT["S"])
    k.rechteck(MX - MELDER / 2, 9, MELDER, 16, "m", rx=0.35, data_rolle="gm", data_v="0")
    return {"art": "gleis", "verbindungen": [["N", "S"]]}


def t_bogen(k):
    """Übergang waagerecht → senkrecht (90°), mit abgeschrägter Ecke."""
    k.band(PUNKT["W"], (MX - 6, MY), (MX, MY + 6), PUNKT["S"])
    k.gm(4, 16, "0")
    return {"art": "gleis", "verbindungen": [["W", "S"]]}


def t_prellbock(k):
    k.linie([(0, MY), (41, MY)], "band")
    k.rechteck(40.6, 10.4, 2.8, 13.2, "voll")
    k.gm(10, 30, "0")
    return {"art": "prellbock", "verbindungen": [["W", None]]}


def t_prellbock_ziel(k):
    """Stumpfgleis mit Zieltaste, damit eine Fahrstraße am Prellbock enden kann."""
    k.linie([(0, MY), (41, MY)], "band")
    k.rechteck(40.6, 10.4, 2.8, 13.2, "voll")
    k.gm(3, 15.5, "0")
    k.gm(28.5, 37, "0")
    k.graue_taste(22, MY, "zt", punkt="rot")
    k.schild(13.5, 22.2, 17, 6.2, "Z")
    return {"art": "prellbock", "ziel": True, "verbindungen": [["W", None]]}


def _pfeil(k, x):
    k.vieleck([(x, 12.2), (x + 8.5, MY), (x, 21.8)], "voll")


# Streckenanschluss: Ende eines Schnitts, das Gleis geht logisch beim Partner weiter. Wie die
# SMF-Richtungspfeile zeigt ein großer Pfeil, wie die Züge fahren: ab = sie verlassen den Tisch
# (Spitze am Ende), zu = sie kommen herein (Spitze im Feld, nach innen), beide = eingleisig (zwei
# Spitzen, gekreuzt). Ohne Taste; mit Zieltaste („-ziel“) können Fahrstraßen dort enden.
ANSCHLUSS_WEG = {   # Weg vom Anschluss (Gleisseite) zum offenen Ende, Schilder (oben, unten)
    "waagerecht": ([PUNKT["W"], PUNKT["O"]], ((14, 3.4, 26, 6.4), (6, 24.6, 26, 6.4))),
    "diagonal": ([PUNKT["SW"], PUNKT["NO"]], ((3, 3.4, 24, 6.4), (27, 26, 24, 6.4))),
    "senkrecht": ([PUNKT["S"], PUNKT["N"]], ((3, 3.4, 18, 6.4), (33, 24.6, 18, 6.4))),
    "knick": ([PUNKT["W"], (MX, MY), PUNKT["NO"]], ((3, 3.4, 22, 6.4), (4, 24.6, 22, 6.4))),
}
# Pfeilspitzen (Abstand der Spitze vom Anschluss, nach außen?, Länge, halbe Breite, Kerbe)
ANSCHLUSS_SPITZEN = {
    "waagerecht": {"ab": [(52.8, True, 25, 16, 15)], "zu": [(26, False, 25, 16, 15)],
                   "beide": [(52.8, True, 25, 16, 15), (1.2, False, 25, 16, 15)]},
    "diagonal": {"ab": [(58.8, True, 17, 8.5, 10)], "zu": [(41, False, 17, 8.5, 10)],
                 "beide": [(58.8, True, 17, 8.5, 10), (30, False, 17, 8.5, 10)]},
    "senkrecht": {"ab": [(32.8, True, 14, 12, 8.5)], "zu": [(17, False, 14, 12, 8.5)],
                  "beide": [(32.8, True, 14, 12, 8.5), (1.2, False, 14, 12, 8.5)]},
    # Knick: hinaus auf dem schrägen Stück, herein auf dem geraden (dort ist Platz für die große Spitze)
    "knick": {"ab": [(54, True, 17, 9, 10)], "zu": [(3, False, 21, 14, 12.5)],
              "beide": [(54, True, 17, 9, 10), (3, False, 21, 14, 12.5)]},
}


def anschluss(form, ziel, lage="waagerecht"):
    weg, schilder = ANSCHLUSS_WEG[lage]
    stuecke = [(a, b, math.hypot(b[0] - a[0], b[1] - a[1])) for a, b in zip(weg, weg[1:])]
    gesamt = sum(l for *_, l in stuecke)

    def bei(s):
        """Punkt und Richtung im Abstand s vom Anschluss entlang des Weges."""
        for a, b, l in stuecke:
            if s <= l or (a, b, l) == stuecke[-1]:
                d = ((b[0] - a[0]) / l, (b[1] - a[1]) / l)
                return (a[0] + d[0] * s, a[1] + d[1] * s), d
            s -= l

    def melder(k, s0, s1):
        """Gleismelder von s0 bis s1, nur innerhalb des geraden Stücks, in dem s0 liegt."""
        rest = s0
        for *_, l in stuecke:
            if rest < l:
                s1 = min(s1, s0 + (l - rest) - 1.5)
                break
            rest -= l
        if s1 - s0 > 2.5:
            k.balken(*_strecke(bei, s0, s1), MELDER, "m", data_rolle="gm", data_v="0")

    def zeichnen(k):
        k.linie(weg, "band")
        spitzen = [] if form == "ende" else ANSCHLUSS_SPITZEN[lage][form]
        # Freie Stücke des Bandes: wo keine Spitze (von der Spitze bis zur Kerbe) liegt
        belegt = sorted((t - kerbe, t) if aussen else (t, t + kerbe) for t, aussen, _, _, kerbe in spitzen)
        frei, s0 = [], 1.5
        for a, b in belegt:
            if a - 1.5 > s0:
                frei.append((s0, a - 1.5))
            s0 = max(s0, b + 1.5)
        if gesamt - 1.5 > s0:
            frei.append((s0, gesamt - 1.5))
        frei.sort(key=lambda f: f[1] - f[0], reverse=True)
        if ziel and frei and frei[0][1] - frei[0][0] >= 10:
            a, b = frei.pop(0)
            t = (a + b) / 2
            k.graue_taste(*bei(t)[0], "zt", punkt="rot")
            frei[:0] = [(a, t - 4.5), (t + 4.5, b)]
            frei.sort(key=lambda f: f[1] - f[0], reverse=True)
        for a, b in frei[:2]:
            melder(k, a + 1, min(b - 1, a + 1 + 16))
        for t, aussen, lang, breit, kerbe in spitzen:
            c, d = bei(t if aussen else t + 0.01)
            r = 1 if aussen else -1
            _widerhaken(k, c, (d[0] * r, d[1] * r), lang, breit, kerbe)
        x, y, b, h = schilder[0 if form == "zu" else 1]
        k.schild(x, y, b, h, "Strecke")
        offen = {"waagerecht": "O", "diagonal": "NO", "senkrecht": "N", "knick": "NO"}[lage]
        rein = {"waagerecht": "W", "diagonal": "SW", "senkrecht": "S", "knick": "W"}[lage]
        return {"art": "anschluss", "pfeil": form, "offen": k.anschluss(offen), **({"ziel": True} if ziel else {}),
                "verbindungen": [[rein, None]]}
    return zeichnen


def _strecke(bei, s0, s1):
    """Anfang, Ende und Anteile für k.balken entlang eines geraden Stücks des Weges."""
    (a, d), (b, _) = bei(s0), bei(s1)
    return a, b, 0, 1


def t_streckenende(k):
    """Offenes Gleisende (Strecke verlässt den Tisch) mit Zieltaste."""
    k.linie([(0, MY), (39, MY)], "band")
    _pfeil(k, 38.5)
    k.gm(3, 15.5, "0")
    k.graue_taste(22, MY, "zt", punkt="rot")
    k.schild(13.5, 22.2, 17, 6.2, "Z")
    return {"art": "ziel", "ende": True, "verbindungen": [["W", None]]}


# Gleisenden schräg und senkrecht: dieselben Teile wie waagerecht, entlang des Gleises gemessen.
# Grundlage schräg: Gleis kommt aus der Ecke unten links und endet zur Ecke oben rechts;
# senkrecht: Gleis kommt von unten und endet nach oben.
ENDE_LAGE = {"diagonal": (PUNKT["SW"], PUNKT["NO"]), "senkrecht": (PUNKT["S"], PUNKT["N"])}
# Schilder: (oben, unten) – wo neben dem Gleis Platz ist
ENDE_SCHILD = {"diagonal": ((3, 3.4, 26, 6.4), (25, 24.5, 17, 6.2)),
               "senkrecht": ((3, 3.4, 20, 6.4), (32, 22.2, 17, 6.2))}


def gleisende(art, lage, bis, gm=(), taste=None, prellbock=None, pfeil=None, schild=None, text="Z", meta=None):
    """Ein Gleisende in Lage `lage`: Band bis zum Anteil `bis`, Gleismelder (t0, t1), Zieltaste bei t,
    Prellbock oder Pfeil bei t, Schild oben/unten."""
    def zeichnen(k):
        a, b = ENDE_LAGE[lage]
        lang = math.hypot(b[0] - a[0], b[1] - a[1])
        d = ((b[0] - a[0]) / lang, (b[1] - a[1]) / lang)
        n = (-d[1], d[0])
        at = lambda t: (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)  # noqa: E731
        k.linie([a, at(bis)], "band")
        for t0, t1 in gm:
            k.gm_schraeg(a, b, t0, t1, "0")
        if prellbock is not None:
            c = at(prellbock)
            k.balken((c[0] - n[0] * 6.6, c[1] - n[1] * 6.6), (c[0] + n[0] * 6.6, c[1] + n[1] * 6.6), 0, 1, 2.8, "voll")
        if pfeil is not None:
            c = at(pfeil)
            k.vieleck([(c[0] + n[0] * 4.8, c[1] + n[1] * 4.8), (c[0] + d[0] * 8.5, c[1] + d[1] * 8.5),
                       (c[0] - n[0] * 4.8, c[1] - n[1] * 4.8)], "voll")
        if taste is not None:
            k.graue_taste(*at(taste), "zt", punkt="rot")
        if schild:
            x, y, w, h = ENDE_SCHILD[lage][0 if schild == "oben" else 1]
            k.schild(x, y, w, h, text)
        return {**(meta or {}), "art": art, "verbindungen": [["SW" if lage == "diagonal" else "S", None]]}
    return zeichnen


ENDEN = [
    # Name, Art, Bauteile, weitere Metadaten
    ("prellbock", "prellbock", dict(bis=0.76, gm=((0.18, 0.55),), prellbock=0.76), {}),
    ("prellbock-ziel", "prellbock", dict(bis=0.76, gm=((0.06, 0.28), (0.53, 0.68)), prellbock=0.76, taste=0.41,
                                          schild="unten"), {"ziel": True}),
    ("streckenende", "ziel", dict(bis=0.72, gm=((0.06, 0.28),), pfeil=0.71, taste=0.41, schild="unten"), {"ende": True}),
]


def t_zieltaste(k):
    k.band(PUNKT["W"], PUNKT["O"])
    k.gm(3, 20.5, "0")
    k.gm(33.5, 51, "0")
    k.graue_taste(MX, MY, "zt", punkt="rot")
    k.schild(18.5, 22.2, 17, 6.2, "Z")
    return {"art": "ziel", "verbindungen": [["W", "O"]]}


def _zieltaste(rangier):
    """Zug-Zieltaste: graue Taste mit rotem Punkt. Rangierziel: graue Taste ohne Punkt, wie die
    Rangierstraßentaste am Sperrsignal – dort enden nur Rangierstraßen."""
    def taste(k):
        if rangier:
            k.graue_taste(MX, MY, "rt")
        else:
            k.graue_taste(MX, MY, "zt", punkt="rot")

    def meta(verbindung):
        return {"art": "ziel", **({"nurRangier": True, "titel": "Rangierziel"} if rangier else {}),
                "verbindungen": [verbindung]}

    def waagerecht(k):
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(3, 20.5, "0")
        k.gm(33.5, 51, "0")
        taste(k)
        k.schild(18.5, 22.2, 17, 6.2, "R" if rangier else "Z")
        return meta(["W", "O"])

    def diagonal(k):
        """Auf dem schrägen Gleis: Melder links und rechts der Taste, Schild unter dem Band."""
        k.band(PUNKT["NW"], PUNKT["SO"])
        k.gm_schraeg(PUNKT["NW"], PUNKT["SO"], 0.08, 0.36, "0")
        k.gm_schraeg(PUNKT["NW"], PUNKT["SO"], 0.64, 0.92, "0")
        taste(k)
        k.schild(3, 23.5, 15, 6.2, "R" if rangier else "Z")
        return meta(["NW", "SO"])

    def senkrecht(k):
        """Auf dem senkrechten Gleis, Schild rechts daneben."""
        k.band(PUNKT["N"], PUNKT["S"])
        k.rechteck(MX - MELDER / 2, 1.5, MELDER, 10, "m", rx=0.35, data_rolle="gm", data_v="0")
        k.rechteck(MX - MELDER / 2, 22.5, MELDER, 10, "m", rx=0.35, data_rolle="gm", data_v="0")
        taste(k)
        k.schild(32, 13.9, 15, 6.2, "R" if rangier else "Z")
        return meta(["N", "S"])
    return waagerecht, diagonal, senkrecht


def _rangierziel(lage, oben):
    """Rangierziel: graue Taste ohne Punkt (wie die Rangierstraßentaste am Sperrsignal) auf der einen
    Hälfte, auf der anderen die Rangierhalttafel Ra 10 – schwarz, längs des Gleises wie die Signale:
    Fuß, kurzer Mast, Tafel mit dem runden Ende in Fahrtrichtung (zum zweiten Anschluss des Namens).
    `oben`: Tafel auf der anderen Seite des Gleises. Hier enden nur Rangierstraßen."""
    a, b = {"waagerecht": ("W", "O"), "diagonal": ("NW", "SO"), "senkrecht": ("N", "S")}[lage]
    (ax, ay), (bx, by) = PUNKT[a], PUNKT[b]
    lang = math.hypot(bx - ax, by - ay)
    u = ((bx - ax) / lang, (by - ay) / lang)
    n = (-u[1], u[0]) if lage != "senkrecht" else (u[1], -u[0])     # Seite der Tafel: unten bzw. links
    if oben:
        n = (-n[0], -n[1])
    taste, fuss, kopf, abstand = {"waagerecht": (16, 31, 36, 9.25), "diagonal": (15, 27, 32, 8.5),
                                  "senkrecht": (9, 15.5, 20, 9.25)}[lage]
    q = lambda s_, d: (ax + u[0] * s_ + n[0] * d, ay + u[1] * s_ + n[1] * d)
    halb, lk = 2.9, 5.2

    def zeichnen(k):
        k.band(PUNKT[a], PUNKT[b])
        if lage == "waagerecht":
            k.gm(2.5, 11.5, "0")
            k.gm(20.5, 51.5, "0")
        elif lage == "diagonal":
            k.gm_schraeg(PUNKT[a], PUNKT[b], 0.36, 0.93, "0")
        else:
            k.rechteck(MX - MELDER / 2, 14, MELDER, 18.5, "m", rx=0.35, data_rolle="gm", data_v="0")
        k.graue_taste(*q(taste, 0), "rt")
        k.linie([q(fuss, abstand - 3.4), q(fuss, abstand + 3.4)], "mast")
        k.linie([q(fuss, abstand), q(kopf, abstand)], "mast")
        bogen = [q(kopf + lk + halb * math.sin(math.pi * i / 12), abstand - halb * math.cos(math.pi * i / 12)) for i in range(13)]
        k.vieleck([q(kopf, abstand - halb)] + bogen + [q(kopf, abstand + halb)], "voll")
        schild = {"waagerecht": ((7.5, 22.2, 17, 6.2), (7.5, 22.2, 17, 6.2)),
                  "diagonal": ((36, 4, 15, 6.2), (3, 23.5, 15, 6.2)),
                  "senkrecht": ((32, 5.9, 15, 6.2), (7, 5.9, 15, 6.2))}[lage][1 if oben else 0]
        k.schild(*schild, "R")
        return {"art": "ziel", "nurRangier": True, "titel": "Rangierziel", "verbindungen": [[a, b]]}
    return zeichnen


t_zieltaste_diagonal, t_zieltaste_senkrecht = _zieltaste(False)[1:]


def t_weiche(k):
    w, o, so, m = PUNKT["W"], PUNKT["O"], PUNKT["SO"], PUNKT["M"]
    k.band(w, o)
    k.band(m, so)
    k.gm(3.5, 17.5, "0 1", rolle="spm")
    k.gm(36.5, 50.5, "0", rolle="stuem", data_lage="gerade")
    k.gm_schraeg(m, so, 0.36, 0.84, "1", rolle="stuem", data_lage="abzweig")
    k.weichentaste()
    k.weichenmelder(37.5, 43, 9.2, 1.55)
    k.schild(7, 5.6, 17, 6.2, "1")
    return {"art": "weiche", "lagen": ["gerade", "abzweig"],
            "verbindungen": [["W", "O", "gerade"], ["W", "SO", "abzweig"]]}


def t_weiche_diagonal(k):
    nw, so, o, m = PUNKT["NW"], PUNKT["SO"], PUNKT["O"], PUNKT["M"]
    k.band(nw, so)
    k.band(m, o)
    k.gm_schraeg(nw, so, 0.13, 0.38, "0 1", rolle="spm")
    k.gm_schraeg(nw, so, 0.62, 0.87, "0", rolle="stuem", data_lage="gerade")
    k.gm(36.5, 50.5, "1", rolle="stuem", data_lage="abzweig")
    k.weichentaste()
    k.weichenmelder(46.6, 51.2, 5.0, 1.45)
    k.schild(27.5, 1.9, 15.5, 6.2, "1")
    return {"art": "weiche", "lagen": ["gerade", "abzweig"],
            "verbindungen": [["NW", "SO", "gerade"], ["NW", "O", "abzweig"]]}


def t_weiche_diagonal_senkrecht(k):
    """Durchgehend von Ecke zu Ecke, Abzweig senkrecht (SMF „Weiche diagonal-senkrecht“)."""
    so, nw, n, m = PUNKT["SO"], PUNKT["NW"], PUNKT["N"], PUNKT["M"]
    k.band(nw, so)
    k.band(m, n)
    k.gm_schraeg(nw, so, 0.62, 0.87, "0 1", rolle="spm")
    k.gm_schraeg(nw, so, 0.13, 0.38, "0", rolle="stuem", data_lage="gerade")
    k.rechteck(MX - MELDER / 2, 2.5, MELDER, 9.5, "m", rx=0.35, data_rolle="stuem", data_v="1", data_lage="abzweig")
    k.weichentaste()
    k.weichenmelder(4.6, 9.4, 28.2, 1.45)
    k.schild(13.5, 25.2, 15, 6.2, "1")
    return {"art": "weiche", "lagen": ["gerade", "abzweig"],
            "verbindungen": [["SO", "NW", "gerade"], ["SO", "N", "abzweig"]]}


def t_weiche_steil(k):
    """Gerade durchgehend, Abzweig steil zur Feldmitte oben (SMF „Weiche waagerecht … steil“)."""
    w, o, n = PUNKT["W"], PUNKT["O"], PUNKT["N"]
    j = (37.0, MY)
    k.band(w, o)
    k.band(j, n)
    k.gm(40.5, 52, "0 1", rolle="spm")
    k.gm(4, 21, "0", rolle="stuem", data_lage="gerade")
    k.gm_schraeg(j, n, 0.34, 0.8, "1", rolle="stuem", data_lage="abzweig")
    k.weichentaste(*j)
    k.weichenmelder(22.5, 27.3, 26.2, 1.45)
    k.schild(32, 23.2, 15, 6.2, "1")
    return {"art": "weiche", "lagen": ["gerade", "abzweig"],
            "verbindungen": [["O", "W", "gerade"], ["O", "N", "abzweig"]]}


def t_weiche_y(k):
    """Außenbogenweiche (Y-Weiche): kein gerader Strang, beide Fahrwege biegen ab."""
    o, nw, sw, m = PUNKT["O"], PUNKT["NW"], PUNKT["SW"], PUNKT["M"]
    links, rechts = f"abzweig-{k.anschluss('NW')}", f"abzweig-{k.anschluss('SW')}"
    k.band(m, o)
    k.band(m, nw)
    k.band(m, sw)
    k.gm(36.5, 50.5, "0 1", rolle="spm")
    k.gm_schraeg(m, nw, 0.36, 0.84, "0", rolle="stuem", data_lage=links)
    k.gm_schraeg(m, sw, 0.36, 0.84, "1", rolle="stuem", data_lage=rechts)
    k.weichentaste()
    k.weichenmelder(4.2, 9.0, MY, 1.45)
    k.schild(33, 24.2, 15, 6.2, "1")
    return {"art": "weiche", "y": True, "lagen": [links, rechts],
            "verbindungen": [["O", "NW", links], ["O", "SW", rechts]]}


def t_weiche_y_senkrecht(k):
    """Außenbogenweiche senkrecht: Stamm nach unten, Äste in die oberen Ecken."""
    s_, nw, no, m = PUNKT["S"], PUNKT["NW"], PUNKT["NO"], PUNKT["M"]
    links, rechts = f"abzweig-{k.anschluss('NW')}", f"abzweig-{k.anschluss('NO')}"
    k.band(m, s_)
    k.band(m, nw)
    k.band(m, no)
    k.rechteck(MX - MELDER / 2, 22, MELDER, 10, "m", rx=0.35, data_rolle="spm", data_v="0 1")
    k.gm_schraeg(m, nw, 0.36, 0.84, "0", rolle="stuem", data_lage=links)
    k.gm_schraeg(m, no, 0.36, 0.84, "1", rolle="stuem", data_lage=rechts)
    k.weichentaste()
    k.weichenmelder(5.0, 9.8, 26.5, 1.45)
    k.schild(35, 24.2, 15, 6.2, "1")
    return {"art": "weiche", "y": True, "lagen": [links, rechts],
            "verbindungen": [["S", "NW", links], ["S", "NO", rechts]]}


def t_weiche_senkrecht(k):
    """Durchgehend senkrecht, Abzweig in die untere Ecke – die 90°-Drehung der waagerechten Weiche."""
    n, s_, sw, m = PUNKT["N"], PUNKT["S"], PUNKT["SW"], PUNKT["M"]
    k.band(n, s_)
    k.band(m, sw)
    k.rechteck(MX - MELDER / 2, 2.5, MELDER, 10, "m", rx=0.35, data_rolle="spm", data_v="0 1")
    k.rechteck(MX - MELDER / 2, 21.5, MELDER, 10, "m", rx=0.35, data_rolle="stuem", data_v="0", data_lage="gerade")
    k.gm_schraeg(m, sw, 0.36, 0.84, "1", rolle="stuem", data_lage="abzweig")
    k.weichentaste()
    k.weichenmelder(36.0, 40.8, 9.0, 1.45)
    k.schild(34, 22.5, 15, 6.2, "1")
    return {"art": "weiche", "lagen": ["gerade", "abzweig"],
            "verbindungen": [["N", "S", "gerade"], ["N", "SW", "abzweig"]]}


def t_dreiweg_diagonal(k):
    nw, so, o, s_, m = PUNKT["NW"], PUNKT["SO"], PUNKT["O"], PUNKT["S"], PUNKT["M"]
    links, rechts = f"abzweig-{k.anschluss('O')}", f"abzweig-{k.anschluss('S')}"
    k.band(nw, so)
    k.band(m, o)
    k.band(m, s_)
    k.gm_schraeg(nw, so, 0.13, 0.38, "0 1 2", rolle="spm")
    k.gm_schraeg(nw, so, 0.62, 0.87, "0", rolle="stuem", data_lage="gerade")
    k.gm(36.5, 50.5, "1", rolle="stuem", data_lage=links)
    k.rechteck(MX - MELDER / 2, 22, MELDER, 9.5, "m", rx=0.35, data_rolle="stuem", data_v="2", data_lage=rechts)
    k.weichentaste()
    k.weichenmelder(4.2, 9.0, 28.0, 1.45)
    k.schild(11.5, 25.0, 13, 6.2, "1")
    return {"art": "dreiweg", "lagen": ["gerade", links, rechts],
            "verbindungen": [["NW", "SO", "gerade"], ["NW", "O", links], ["NW", "S", rechts]]}


def t_dreiweg_senkrecht(k):
    n, s_, sw, so, m = PUNKT["N"], PUNKT["S"], PUNKT["SW"], PUNKT["SO"], PUNKT["M"]
    links, rechts = f"abzweig-{k.anschluss('SW')}", f"abzweig-{k.anschluss('SO')}"
    k.band(n, s_)
    k.band(m, sw)
    k.band(m, so)
    k.rechteck(MX - MELDER / 2, 2.5, MELDER, 10, "m", rx=0.35, data_rolle="spm", data_v="0 1 2")
    k.rechteck(MX - MELDER / 2, 22.5, MELDER, 9, "m", rx=0.35, data_rolle="stuem", data_v="0", data_lage="gerade")
    k.gm_schraeg(m, sw, 0.36, 0.84, "1", rolle="stuem", data_lage=links)
    k.gm_schraeg(m, so, 0.36, 0.84, "2", rolle="stuem", data_lage=rechts)
    k.weichentaste()
    k.weichenmelder(5.0, 9.8, 6.5, 1.45)
    k.schild(34, 3.4, 15, 6.2, "1")
    return {"art": "dreiweg", "lagen": ["gerade", links, rechts],
            "verbindungen": [["N", "S", "gerade"], ["N", "SW", links], ["N", "SO", rechts]]}


def t_kreuzung_senkrecht(k):
    n, s_, nw, so = PUNKT["N"], PUNKT["S"], PUNKT["NW"], PUNKT["SO"]
    k.band(n, s_)
    k.band(nw, so)
    k.rechteck(MX - MELDER / 2, 2.0, MELDER, 9, "m", rx=0.35, data_rolle="gm", data_v="0")
    k.rechteck(MX - MELDER / 2, 23.0, MELDER, 9, "m", rx=0.35, data_rolle="gm", data_v="0")
    k.gm_schraeg(nw, so, 0.06, 0.3, "1")
    k.gm_schraeg(nw, so, 0.7, 0.94, "1")
    return {"art": "kreuzung", "verbindungen": [["N", "S"], ["NW", "SO"]]}


def t_dreiweg(k):
    w, o, no, so, m = PUNKT["W"], PUNKT["O"], PUNKT["NO"], PUNKT["SO"], PUNKT["M"]
    links, rechts = f"abzweig-{k.anschluss('NO')}", f"abzweig-{k.anschluss('SO')}"
    k.band(w, o)
    k.band(m, no)
    k.band(m, so)
    k.gm(3.5, 17.5, "0 1 2", rolle="spm")
    k.gm(36.5, 50.5, "0", rolle="stuem", data_lage="gerade")
    k.gm_schraeg(m, no, 0.36, 0.84, "1", rolle="stuem", data_lage=links)
    k.gm_schraeg(m, so, 0.36, 0.84, "2", rolle="stuem", data_lage=rechts)
    k.weichentaste()
    k.weichenmelder(5, 9.6, 6.5, 1.45)
    k.schild(4, 25, 15, 6, "1")
    return {"art": "dreiweg", "lagen": ["gerade", links, rechts],
            "verbindungen": [["W", "O", "gerade"], ["W", "NO", links], ["W", "SO", rechts]]}


def t_kreuzung(k):
    w, o, nw, so = PUNKT["W"], PUNKT["O"], PUNKT["NW"], PUNKT["SO"]
    k.band(w, o)
    k.band(nw, so)
    k.gm(3, 17, "0")
    k.gm(37, 51, "0")
    k.gm_schraeg(nw, so, 0.06, 0.3, "1")
    k.gm_schraeg(nw, so, 0.7, 0.94, "1")
    return {"art": "kreuzung", "verbindungen": [["W", "O"], ["NW", "SO"]]}


# Die Fahrwege einer Kreuzungsweiche sind am Tisch dünne, L-förmige Linien im Winkel
# zwischen den beiden Gleisen: ein Schenkel neben dem waagerechten Gleis, einer neben der
# Diagonale – auf der Seite, die befahrbar ist.
_TH = math.atan2(MY, MX)            # Winkel der Diagonale, ca. 32,2°
_SIN, _COS = math.sin(_TH), math.cos(_TH)


def _l_punkte(abstand=3.8, schenkel=11.0):
    """Unteres L (Verbindung W–SO): parallel zum W-Arm und zum SO-Arm, um `abstand` versetzt."""
    t = abstand * (1 - _COS) / _SIN
    knick = (MX - abstand * _SIN + t * _COS, MY + abstand)
    ende = (MX - abstand * _SIN + (t + schenkel) * _COS, MY + abstand * _COS + (t + schenkel) * _SIN)
    return [(knick[0] - schenkel, MY + abstand), knick, ende]


def _l_bogen(k, oben, v):
    punkte = _l_punkte()
    if oben:                         # punktsymmetrisch: Verbindung O–NW
        punkte = [(B - x, H - y) for x, y in punkte]
    k.linie(punkte, "band-duenn")
    k.linie(punkte, "ms", data_rolle="stuem", data_lage="abzweig", data_v=v)


def _kreuzungsweiche_grund(k):
    w, o, nw, so = PUNKT["W"], PUNKT["O"], PUNKT["NW"], PUNKT["SO"]
    k.band(w, o)
    k.band(nw, so)
    k.gm(2.5, 9.2, "0", rolle="stuem", data_lage="gerade")
    k.gm(44.8, 51.5, "0", rolle="stuem", data_lage="gerade")


def t_dkw(k):
    nw, so = PUNKT["NW"], PUNKT["SO"]
    _kreuzungsweiche_grund(k)
    _l_bogen(k, False, "2")
    _l_bogen(k, True, "3")
    k.gm(10.5, 21.5, "0 2")
    k.gm(32.5, 43.5, "0 3")
    k.gm_schraeg(nw, so, 0.25, 0.4, "1 3")
    k.gm_schraeg(nw, so, 0.6, 0.75, "1 2")
    k.weichentaste()
    k.weichenmelder(44.5, 49.3, 6.4, 1.45)
    k.weichenmelder(4.7, 9.5, 27.6, 1.45)
    k.schild(29.5, 2.6, 12.5, 5.6, "1")
    return {"art": "dkw", "lagen": ["gerade", "abzweig"],
            "verbindungen": [["W", "O", "gerade"], ["NW", "SO", "gerade"],
                             ["W", "SO", "abzweig"], ["NW", "O", "abzweig"]]}


def t_ekw_unten(k):
    """Einfache Kreuzungsweiche, befahrbar W–SO."""
    nw, so = PUNKT["NW"], PUNKT["SO"]
    _kreuzungsweiche_grund(k)
    _l_bogen(k, False, "2")
    k.gm(10.5, 21.5, "0 2")
    k.gm(32.5, 43.5, "0")
    k.gm_schraeg(nw, so, 0.25, 0.4, "1")
    k.gm_schraeg(nw, so, 0.6, 0.75, "1 2")
    k.weichentaste()
    k.weichenmelder(44.5, 49.3, 6.4, 1.45)
    k.schild(29.5, 2.6, 12.5, 5.6, "1")
    return {"art": "ekw", "lagen": ["gerade", "abzweig"],
            "verbindungen": [["W", "O", "gerade"], ["NW", "SO", "gerade"], ["W", "SO", "abzweig"]]}


def t_ekw_oben(k):
    """Einfache Kreuzungsweiche, befahrbar NW–O."""
    nw, so = PUNKT["NW"], PUNKT["SO"]
    _kreuzungsweiche_grund(k)
    _l_bogen(k, True, "2")
    k.gm(10.5, 21.5, "0")
    k.gm(32.5, 43.5, "0 2")
    k.gm_schraeg(nw, so, 0.25, 0.4, "1 2")
    k.gm_schraeg(nw, so, 0.6, 0.75, "1")
    k.weichentaste()
    k.weichenmelder(4.5, 9.3, 28.6, 1.45)
    k.schild(12.5, 26, 12.5, 5.6, "1")
    return {"art": "ekw", "lagen": ["gerade", "abzweig"],
            "verbindungen": [["W", "O", "gerade"], ["NW", "SO", "gerade"], ["NW", "O", "abzweig"]]}


def t_bue(k):
    k.rechteck(22.5, 0, 9, 34, "bue-streifen")
    k.band(PUNKT["W"], PUNKT["O"])
    k.gm(3, 19, "0")
    k.gm(35, 51, "0")
    k.lampe(36.6, 7.6, 1.5, "buem", "weiss")
    k.graue_taste(42.4, 7.6, "buet", punkt="gelb", r=2.8)
    k.schild(34.5, 22.2, 16, 6.2, "BÜ 1")
    return {"art": "bue", "verbindungen": [["W", "O"]]}


# --- Signale: Grundlage = Fahrtrichtung West (←), Symbol oberhalb des Gleises ---

# --- Signale ---
# Nach den SpDr S60-Feldern der SMF-Preisliste (research/, Seiten 11–13). Gezeichnet wird ein Signal
# für die Fahrt nach links, rechts vom Gleis stehend: Symbol über dem Band, Schirm links, Mastfuß
# rechts. In x und y gespiegelt gilt es für die Fahrt nach rechts, nur in y gespiegelt steht es links
# vom Gleis („linksstehend“). Melderfarben wie die Linsen der SMF-Felder: Festlegemelder gelbes
# Quadrat, Ersatzsignalmelder weißes Dreieck im schwarzen Kreis, Signalsperrmelder klein gelb rund.
SY = 7.75                       # Mitte der Symbolzeile


def _sh1_balken(k, x):
    k.vieleck([(x - 1.4, 10.0), (x + 0.1, 10.0), (x + 1.6, 5.5), (x + 0.1, 5.5)], "m",
              data_rolle="sh1m", data_farbe="weiss")


def _schirm_teil(k, t, x):
    if t == "gruen":
        k.lampe(x, SY, 2.0, "fm", "gruen")
    elif t == "rot":
        k.lampe(x, SY, 2.0, "hm", "rot")
    elif t == "kenn":
        k.lampe(x, SY, 1.3, "kl", "weiss")
    elif t == "weiss":
        k.lampe(x, SY, 1.6, "kl", "weiss")
    elif t == "sh1":
        _sh1_balken(k, x)
    elif t == "rot-balken":
        k.rechteck(x - 0.9, 5.7, 1.8, 4.1, "m", rx=0.3, data_rolle="hm", data_farbe="rot")


def _schirm(k, teile, art="hp", x0=5.5, bis=None):
    """Signalschirm von x0 nach rechts; gibt sein rechtes Ende zurück. bis streckt ihn (Sh 1 ans Ende)."""
    schritt, erst, rest = (5.8, 3.3, 5.2) if art == "hp" else (5.4, 4.4, 4.7)
    orte, x = [], x0 + erst
    for t in teile:
        orte.append([t, x])
        x += schritt
    x1 = bis or (orte[-1][1] + rest)
    if bis and orte and orte[-1][0] == "sh1":
        orte[-1][1] = bis - 4.4
    if art == "hp":
        k.rechteck(x0, 4.6, x1 - x0, 6.3, "voll", rx=3.15)
    else:
        k.vieleck([(x0 + 2.7, 4.6), (x1, 4.6), (x1, 10.9), (x0 + 2.7, 10.9), (x0, 8.9), (x0, 6.6)], "voll")
    for t, xx in orte:
        _schirm_teil(k, t, xx)
    return x1


def _vr_block(k, x0, zusatz=False):
    """Vorsignal: zwei grüne und zwei gelbe Lichter schräg, auf Wunsch das weiße Zusatzlicht."""
    w = 13.0 + (3.4 if zusatz else 0)
    k.vieleck([(x0, 4.5), (x0 + w - 2.4, 4.5), (x0 + w, SY), (x0 + w - 2.4, 11.0), (x0 + 2.2, 11.0), (x0, 8.8)], "voll")
    for dx, dy in ((2.9, 6.3), (5.4, 9.3)):
        k.lampe(x0 + dx, dy, 1.2, "vrf", "gruen")
    for dx, dy in ((7.9, 6.3), (10.4, 9.3)):
        k.lampe(x0 + dx, dy, 1.2, "vrg", "gelb")
    if zusatz:
        k.lampe(x0 + 13.6, SY, 1.2, "zl", "weiss")
    return x0 + w


def _zs1_am_mast(k, x):
    k.kreis(x, SY, 2.5, "voll")
    k.vieleck([(x - 1.5, SY), (x + 1.1, SY - 1.6), (x + 1.1, SY + 1.6)], "m", data_rolle="ersm", data_farbe="weiss")


def _kettenband(k, a, b):
    """Gleis ohne Gleismelder: schwarzes Band mit weißen Quadraten (SMF, Foto eines SpDr S60)."""
    k.band(a, b)
    (ax, ay), (bx, by) = a, b
    laenge = math.hypot(bx - ax, by - ay)
    n = max(1, int(laenge // 4.6))
    for i in range(n):
        t = (i + 0.5) / n
        cx, cy = ax + (bx - ax) * t, ay + (by - ay) * t
        k.balken((cx - (bx - ax) / laenge * 1.1, cy - (by - ay) / laenge * 1.1),
                 (cx + (bx - ax) / laenge * 1.1, cy + (by - ay) / laenge * 1.1), 0, 1, 2.2, "kette")


SCHILD_OBEN = {"waagerecht": (34, 4.4, 15, 6.2), "diagonal": (35, 13.0, 14, 6.0), "senkrecht": (31.5, 25.0, 15, 6.0)}


def _schild_oben(k, benannt=False, lage="waagerecht"):
    """Schild oben rechts: bei Feldern für zwei Richtungen trägt es den Namen, sonst bleibt es leer
    (bei Sperrsignalen mit zwei Tasten gehört es zur zweiten Taste)."""
    x, y, b, h = SCHILD_OBEN[lage]
    if benannt:
        k.schild(x, y, b, h, "Ls")
    else:
        k.rechteck(x, y, b, h, "schild", rx=0.5)


# Lage eines Signals auf schrägem und senkrechtem Gleis. Grundlage schräg: Gleis von oben links nach
# unten rechts, Fahrt nach oben links, das Symbol (0,8-fach) im freien Dreieck oben rechts, die untere
# Reihe unten links. Senkrecht: Fahrt nach oben, Symbol um 90° gedreht rechts neben dem Band, die
# untere Reihe links davon. Gespiegelt ergeben sich die übrigen Richtungen.
SIGNAL_LAGE = {"diagonal": (PUNKT["NW"], PUNKT["SO"]), "senkrecht": (PUNKT["N"], PUNKT["S"])}
SYMBOL_RAHMEN = {"diagonal": dict(ox=14.6, oy=-0.6, s=0.8), "senkrecht": dict(ox=39.5, oy=-2.76, s=0.72, dreh=90)}
UNTEN_SENKRECHT = {"ffm": (3.0, 21.6), "schild": (3.0, 12.4), "schild-links": (3.0, 12.4), "ersm": (12.6, 23.7), "rfm": (19.8, 23.7)}


def signalfeld(typ, titel, schirm=("gruen", "rot"), art="hp", bis=None, vr=None, mast="lang", zs1=False,
               sperrm=True, mv=None, tasten=(("zt", 8.6),), gm="ja", unten=("ffm", "schild", "ersm"),
               schild_oben=False, zwei=False, links=False, wiederholer=False, ffm_mast=False, lage="waagerecht"):
    """Ein Signalfeld aus seinen Teilen. mast: lang (bis x = 40), kurz (gleich nach dem Schirm) oder
    keiner; mv: Mastverlängerung nach links oder rechts zum Nachbarfeld; vr: None, "vr" oder "vr-zl"."""
    def symbol(k):
        x = 5.5
        if mv == "links":
            k.linie([(0, SY), (x, SY)], "mast")
        if schirm:
            x = _schirm(k, schirm, art, bis=bis)
        if vr:
            if schirm:
                k.linie([(x, SY), (x + 1.4, SY)], "mast")
                x += 1.2
            x = _vr_block(k, x, zusatz=vr == "vr-zl")
        if mv == "rechts":
            k.linie([(x, SY), (B, SY)], "mast")
            if sperrm:
                k.lampe(x + 3.8, SY, 1.5, "sperrm", "gelb")
            return
        fuss = 40.0 if mast == "lang" and not vr else x + (2.2 if vr else 4.5)
        k.mast(x, fuss)
        if wiederholer:                            # Vorsignalwiederholer: ein zweites Vr weiter rechts
            k.mast(_vr_block(k, 31.0), 46.2)
        if ffm_mast:
            k.rechteck(fuss + 2.0, 5.65, 4.2, 4.2, "m", data_rolle="ffm", data_farbe="gelb")
        if zs1:
            _zs1_am_mast(k, fuss - 4.6)
        if sperrm:
            k.lampe(fuss + 4.0, SY, 1.5, "sperrm", "gelb")
    def symbol_in_lage(k):
        # Steht das Signal auf der anderen Seite, ist die Kachel nur in einer Achse gespiegelt. Das
        # Symbol selbst wird dann zurückgespiegelt: es wandert auf die andere Gleisseite (oder dreht
        # sich um 180°), bleibt aber seitenrichtig – Vorsignallichter und Sh-1-Balken steigen weiter
        # nach rechts, wie auf dem echten Stelltisch.
        wende = SY if k.sx != k.sy else None
        if lage == "waagerecht":
            with k.rahmen(wende_y=wende):
                symbol(k)
        else:
            with k.rahmen(**SYMBOL_RAHMEN[lage]), k.rahmen(wende_y=wende):
                symbol(k)
        if schild_oben:
            _schild_oben(k, benannt=zwei, lage=lage)

    def zeichnen(k):
        a, b = SIGNAL_LAGE.get(lage, (PUNKT["W"], PUNKT["O"]))
        at = lambda t: (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)  # noqa: E731
        if gm == "kette":
            _kettenband(k, a, b)
        else:
            k.band(a, b)
        if gm == "ja":
            k.gm_schraeg(a, b, 19 / B, 35 / B, "0")
        elif gm == "geteilt":
            k.gm_schraeg(a, b, 3 / B, 19.5 / B, "0")
            k.gm_schraeg(a, b, 34.5 / B, 51 / B, "0")
        for rolle, x in tasten:
            k.graue_taste(*at(x / B), rolle, punkt="rot" if rolle == "zt" else None)
        if zwei:                                   # je Richtung ein Symbol, das zweite um 180° gedreht
            erste = k.anschluss("NW" if lage == "diagonal" else "N" if lage == "senkrecht" else "W")
            k.gruppe(data_richtung=erste)
            symbol_in_lage(k)
            k.ende()
            k.sx, k.sy = not k.sx, not k.sy
            k.gruppe(data_richtung=k.anschluss("NW" if lage == "diagonal" else "N" if lage == "senkrecht" else "W"))
            symbol_in_lage(k)
            k.ende()
            k.sx, k.sy = not k.sx, not k.sy
        else:
            symbol_in_lage(k)
        if lage == "senkrecht":
            _unten_senkrecht(k, unten)
        elif lage == "diagonal":
            with k.rahmen(ox=-2.5, oy=6.5, s=0.8):
                _unten(k, unten)
        else:
            _unten(k, unten)
        rollen = [r for r, _ in tasten]
        anker = {"waagerecht": ("W", "O"), "diagonal": ("NW", "SO"), "senkrecht": ("N", "S")}[lage]
        return {"art": "signal", "signal": typ, "titel": titel,
                "richtung": "beide" if zwei else k.anschluss(anker[0]), "lage": lage,
                "links": links if lage == "waagerecht" else (k.sx != k.sy),
                "tasten": sorted(set(rollen)), "vr": bool(vr), "verbindungen": [list(anker)]}
    return zeichnen


def _unten(k, unten):
    for teil in unten:
        if teil == "ffm":
            k.rechteck(5.6, 23.2, 4.2, 4.2, "m", data_rolle="ffm", data_farbe="gelb")
        elif teil == "schild":
            k.schild(12, 22.2, 17, 6.2, "A")
        elif teil == "schild-links":
            k.schild(6, 22.2, 17, 6.2, "A")
        elif teil == "ersm":
            k.kreis(35.6, 25.3, 2.7, "voll")
            k.vieleck([(33.9, 25.3), (36.8, 23.6), (36.8, 27.0)], "m", data_rolle="ersm", data_farbe="weiss")
        elif teil == "rfm":
            k.lampe(44.2, 25.3, 2.1, "rfm", "gelb")


def _unten_senkrecht(k, unten):
    """Untere Reihe neben einem senkrechten Gleis: Schild oben, die Melder darunter."""
    for teil in unten:
        x, y = UNTEN_SENKRECHT[teil]
        if teil == "ffm":
            k.rechteck(x, y, 4.2, 4.2, "m", data_rolle="ffm", data_farbe="gelb")
        elif teil.startswith("schild"):
            k.schild(x, y, 18, 6.2, "A")
        elif teil == "ersm":
            k.kreis(x, y, 2.7, "voll")
            k.vieleck([(x - 1.7, y), (x + 1.2, y - 1.7), (x + 1.2, y + 1.7)], "m", data_rolle="ersm", data_farbe="weiss")
        elif teil == "rfm":
            k.lampe(x, y, 2.1, "rfm", "gelb")


def signalfeld_knick(typ, titel, unten_links=False, zwei_tasten=False, kette=False, kennlicht=False):
    """Sperrsignal auf einem Feld, dessen Gleis aus der Ecke in die Waagerechte knickt
    (SMF „Sperrsignal waagerecht-rechts/-links“). unten_links: das Gleis kommt aus der Ecke unten links."""
    def zeichnen(k):
        ecke = PUNKT["SW"] if unten_links else PUNKT["NW"]
        if kette:
            _kettenband(k, ecke, PUNKT["M"])
            _kettenband(k, PUNKT["M"], PUNKT["O"])
        else:
            k.band(ecke, PUNKT["M"], PUNKT["O"])
            k.gm(31, 44, "0")
        tx, ty = (8.2, H - 5.2) if unten_links else (8.2, 5.2)
        k.graue_taste(tx, ty, "rt", r=3.6)
        if zwei_tasten:
            k.graue_taste(47.5, MY, "rt")
        x0 = 6.0 if unten_links else 23.0
        x = _schirm(k, ["rot-balken", "sh1", "kenn"] if kennlicht else ["rot-balken", "sh1"], "ls", x0=x0)
        k.mast(x, x + 4.5)
        if not kennlicht:
            k.lampe(x + 8.5, SY, 1.5, "sperrm", "gelb")
        k.schild(21 if unten_links else 20, 23.0, 15, 6.2, "A")
        return {"art": "signal", "signal": typ, "titel": titel,
                "richtung": k.anschluss("SW" if unten_links else "NW"), "links": False, "tasten": ["rt"], "vr": False,
                "verbindungen": [["SW" if unten_links else "NW", "O"]]}
    return zeichnen


def zusatzanzeiger(typ, titel, form, taste=False, mv=False, schild=True):
    """Zs 2, Zs 3, Zs 3v, Zs 4/5, Zs 6: ein kleines Symbol am Mast über dem Gleis. Leuchtet von selbst,
    wenn eine Zugstraße darüber festgelegt ist; eigene Bedienung haben sie nicht."""
    def zeichnen(k):
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(19, 35, "0")
        if taste:
            k.graue_taste(8.6, MY, "zst", punkt="rot")
        if form == "zs45":
            x0, x1 = (6.0, 20.0) if mv else (18.0, 32.0)
            if mv:
                k.linie([(0, SY), (x0, SY)], "mast")
            k.rechteck(x0, 4.6, x1 - x0, 6.3, "voll", rx=3.15)
            for a, b in (((x0 + 4.6, 5.9), (x0 + 3.0, SY)), ((x0 + 3.0, SY), (x0 + 4.6, 9.6)),
                         ((x1 - 4.6, 5.9), (x1 - 3.0, SY)), ((x1 - 3.0, SY), (x1 - 4.6, 9.6))):
                k.linie([a, b], "ms", data_rolle="zsm", data_farbe="gelb")
            k.mast(x1, x1 + 2.6)
        elif form == "zs6":
            k.rechteck(19.5, 4.4, 14, 6.7, "voll", rx=2.2)
            k.linie([(21.7, 9.3), (24.8, 9.3), (28.2, 5.9), (31.3, 5.9)], "ms", data_rolle="zsm", data_farbe="gelb")
            k.mast(33.5, 36.0)
        elif form == "zs2":
            k.rechteck(23.5, 4.6, 6.3, 6.3, "voll", rx=0.6)
            k.lampe(26.65, SY, 1.8, "zsm", "gelb")
            k.mast(29.8, 32.3)
        elif form in ("zs3", "zs3v"):
            if form == "zs3":
                k.vieleck([(22.2, SY), (25.8, SY - 2.7), (25.8, SY + 2.7)], "voll")
            else:
                k.vieleck([(23.0, SY - 2.7), (26.6, SY), (23.0, SY + 2.7)], "voll")
            k.lampe(27.3, SY, 2.1, "zsm", "gelb")
            k.mast(29.4, 31.9)
        if schild:
            k.schild(18.5, 22.2, 17, 6.2, "Zs")
        return {"art": "anzeiger", "signal": typ, "titel": titel, "richtung": k.anschluss("W"),
                "verbindungen": [["W", "O"]]}
    return zeichnen


def blindsymbol(typ, titel, breit=True):
    """Signal ohne Signalmelder – nur das Symbol (SMF „Blindsymbol“)."""
    def zeichnen(k):
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(19, 35, "0")
        k.rechteck(5.5, 4.6, 16.5 if breit else 12.5, 6.3, "voll", rx=3.15)
        k.mast(22.0 if breit else 18.0, 40.0)
        k.schild(18.5, 22.2, 17, 6.2, "")
        return {"art": "blind", "signal": typ, "titel": titel, "richtung": k.anschluss("W"), "verbindungen": [["W", "O"]]}
    return zeichnen


HP = ("gruen", "rot")
SPERR = ("ffm", "schild", "ersm", "rfm")
ZT, ZT_RT, RT, RT2 = (("zt", 8.6),), (("zt", 8.6), ("rt", 45.4)), (("rt", 8.6),), (("rt", 8.6), ("rt", 45.4))
# Typ, Titel, Gruppe, Bauteile, linksstehend auch? – Reihenfolge wie in der SMF-Liste
SIGNALE = [
    ("hp", "Hauptsignal", "Hauptsignale", dict(zs1=True, unten=("ffm", "schild")), True),
    ("hp-vr", "Hauptsignal mit Vorsignal", "Hauptsignale", dict(vr="vr"), True),
    ("hp-vr-zl", "Hauptsignal mit Vorsignal und schaltbarem Zusatzlicht", "Hauptsignale", dict(vr="vr-zl", sperrm=False), False),
    ("hp-sh", "Hauptsperrsignal", "Hauptsignale", dict(schirm=HP + ("sh1",), bis=33.5, mast="kurz", tasten=ZT_RT, unten=SPERR), False),
    ("hp-sh-kl", "Hauptsperrsignal mit Kennlicht", "Hauptsignale",
     dict(schirm=HP + ("kenn", "sh1"), bis=33.5, mast="kurz", tasten=ZT_RT, unten=SPERR), False),
    ("hp-sh-vr", "Hauptsperrsignal mit Vorsignal (ein Feld)", "Hauptsignale",
     dict(schirm=HP + ("sh1",), vr="vr", tasten=ZT_RT, unten=SPERR), False),
    ("hp-sh-mv", "Hauptsperrsignal mit Mastverlängerung für Vorsignal oder Zs 4/5", "Hauptsignale",
     dict(schirm=HP + ("sh1",), bis=33.5, mv="rechts", tasten=ZT_RT, unten=SPERR), False),
    ("hp-sh-kl-mv", "Hauptsperrsignal mit Kennlicht und Mastverlängerung", "Hauptsignale",
     dict(schirm=HP + ("kenn", "sh1"), bis=33.5, mv="rechts", tasten=ZT_RT, unten=SPERR), False),
    ("sb", "Selbstblocksignal Sb 60", "Blocksignale", dict(zs1=True, unten=("schild",)), False),
    ("zb", "Zentralblocksignal Zb 65", "Blocksignale", dict(), True),
    ("zb-ogm", "Zentralblocksignal Zb 65 ohne Gleismelder für Eingleisigkeit", "Blocksignale", dict(gm="nein"), True),
    ("zb-vr", "Zentralblocksignal Zb 65 mit Vorsignal", "Blocksignale", dict(vr="vr"), True),
    ("zb-vr-ogm", "Zentralblocksignal mit Vorsignal ohne Gleismelder für Eingleisigkeit", "Blocksignale",
     dict(vr="vr", gm="nein"), True),
    ("vr", "Vorsignal", "Vorsignale", dict(schirm=(), vr="vr", sperrm=False, tasten=(), unten=()), True),
    ("vr-wh", "Vorsignal mit Vorsignalwiederholer", "Vorsignale",
     dict(schirm=(), vr="vr", sperrm=False, tasten=(), unten=(), wiederholer=True), True),
    ("vr-mv", "Vorsignal mit Mastverlängerung für Hauptsperrsignal", "Vorsignale",
     dict(schirm=(), vr="vr", sperrm=False, mv="links", tasten=(), unten=()), False),
    ("vr-zl", "Vorsignal mit schaltbarem Zusatzlicht", "Vorsignale",
     dict(schirm=(), vr="vr-zl", sperrm=False, tasten=(), unten=()), False),
    ("vr-zl-mv", "Vorsignal mit schaltbarem Zusatzlicht und Mastverlängerung", "Vorsignale",
     dict(schirm=(), vr="vr-zl", sperrm=False, mv="links", tasten=(), unten=()), False),
    ("ls-ff", "Sperrsignal für Falschfahrten", "Sperrsignale", dict(schirm=("rot-balken", "sh1"), art="ls", mast="kurz",
     unten=("ffm", "schild")), False),
    ("ls-gr", "Sperrsignal für Gruppensignale", "Sperrsignale", dict(schirm=("rot-balken", "sh1"), art="ls", mast="kurz",
     tasten=ZT_RT, unten=("ffm", "schild", "rfm")), False),
    ("ls", "Sperrsignal", "Sperrsignale", dict(schirm=("rot-balken", "sh1"), art="ls", mast="kurz", tasten=RT,
     unten=("schild-links",)), False),
    ("ls-2t", "Sperrsignal mit 2 Tasten", "Sperrsignale", dict(schirm=("rot-balken", "sh1"), art="ls", mast="kurz",
     tasten=RT2, unten=("schild-links",), schild_oben=True), False),
    ("ls-kl", "Sperrsignal mit Kennlicht", "Sperrsignale", dict(schirm=("rot-balken", "sh1", "kenn"), art="ls",
     mast="kurz", sperrm=False, tasten=RT, unten=("schild-links",)), False),
    ("ls-kl-2t", "Sperrsignal mit Kennlicht und 2 Tasten", "Sperrsignale", dict(schirm=("rot-balken", "sh1", "kenn"),
     art="ls", mast="kurz", sperrm=False, tasten=RT2, unten=("schild-links",), schild_oben=True), False),
    ("ls-ogm-2t", "Sperrsignal mit 2 Tasten ohne Gleismelder", "Sperrsignale", dict(schirm=("rot-balken", "sh1"), art="ls",
     mast="kurz", tasten=RT2, gm="kette", unten=("schild-links",), schild_oben=True), False),
    ("ls-kl-ogm-2t", "Sperrsignal mit Kennlicht und 2 Tasten ohne Gleismelder", "Sperrsignale",
     dict(schirm=("rot-balken", "sh1", "kenn"), art="ls", mast="kurz", sperrm=False, tasten=RT2, gm="kette",
          unten=("schild-links",), schild_oben=True), False),
]
# Felder mit zwei Signalen, je eines für jede Richtung (ein Element für beide Richtungen)
ZWEI_RICHTUNGEN = [
    ("ls-2r", "Sperrsignale für zwei Richtungen", dict(schirm=("rot-balken", "sh1"), art="ls", mast="kurz", tasten=RT2,
     unten=(), schild_oben=True)),
    ("ls-kl-2r", "Sperrsignale mit Kennlicht für zwei Richtungen", dict(schirm=("rot-balken", "sh1", "kenn"), art="ls",
     mast="kurz", sperrm=False, tasten=RT2, unten=(), schild_oben=True)),
    ("ls-ogm-2r", "Sperrsignale für zwei Richtungen ohne Gleismelder", dict(schirm=("rot-balken", "sh1"), art="ls",
     mast="kurz", tasten=RT2, gm="kette", unten=(), schild_oben=True)),
    ("ls-kl-ogm-2r", "Sperrsignale mit Kennlicht für zwei Richtungen ohne Gleismelder", dict(schirm=("rot-balken", "sh1", "kenn"),
     art="ls", mast="kurz", sperrm=False, tasten=RT2, gm="kette", unten=(), schild_oben=True)),
    ("zds", "Zugdeckungssignal", dict(schirm=("rot", "weiss"), mast="kurz", sperrm=False, tasten=(("zt", MX),),
     gm="geteilt", unten=(), schild_oben=True, ffm_mast=True)),
]
SIGNAL_KNICK = [
    ("ls-knick", "Sperrsignal waagerecht (Gleis aus der Ecke oben)", dict()),
    ("ls-knick-u", "Sperrsignal waagerecht (Gleis aus der Ecke unten)", dict(unten_links=True)),
    ("ls-knick-2t", "Sperrsignal mit 2 Tasten waagerecht (Ecke oben)", dict(zwei_tasten=True)),
    ("ls-knick-u-2t", "Sperrsignal mit 2 Tasten waagerecht (Ecke unten)", dict(unten_links=True, zwei_tasten=True)),
    ("ls-knick-ogm-2t", "Sperrsignal mit 2 Tasten ohne Gleismelder waagerecht (Ecke oben)", dict(zwei_tasten=True, kette=True)),
    ("ls-knick-u-ogm-2t", "Sperrsignal mit 2 Tasten ohne Gleismelder waagerecht (Ecke unten)",
     dict(unten_links=True, zwei_tasten=True, kette=True)),
]
ANZEIGER = [
    ("zs45", "Fahrtregelungsanzeiger Zs 4/5", dict(form="zs45", taste=True)),
    ("zs45-mv", "Fahrtregelungsanzeiger Zs 4/5 mit Mastverlängerung für Hauptsperrsignal", dict(form="zs45", mv=True, schild=False)),
    ("zs6", "Gleiswechselanzeiger Zs 6", dict(form="zs6")),
    ("zs2", "Richtungs(vor)anzeiger Zs 2 / Zs 2v", dict(form="zs2")),
    ("zs3", "Geschwindigkeitsanzeiger Zs 3", dict(form="zs3")),
    ("zs3v", "Geschwindigkeitsvoranzeiger Zs 3v", dict(form="zs3v")),
]
# Signalbilder, die schon im Kachelsatz waren, behalten ihre Namen (hp, hp-sh, hp-sh-vr, ls, vr)


# --- Flächen ---

def t_leer(k):
    return {"art": "leer", "verbindungen": []}


def t_beschriftung(k):
    k.schild(4, 11.4, 46, 11.2, "Bahnhof", klasse="schrift-gross")
    return {"art": "beschriftung", "verbindungen": []}


# --- Gruppentastenfelder (Bauform Siemens) ---
# Elemente je Feld: ("taste", kuerzel[, beschriftung]), ("zaehler", kuerzel, beschriftung),
# ("melder", text[, melder-id]). Die Anordnung im Feld ergibt sich aus der Zusammenstellung.

def gt_feld(tasten=(), zaehler=None, melder=(), mitte=None, lampe=False, unten=(), schild=None, lampen=()):
    """unten: Melder in der unteren Reihe; schild: langes Schild am unteren Rand; lampen: (Farbe, Form) über
    jeder Taste, z. B. die grünen Quadrate der Abfahrauftragssignale Zp 9."""
    def zeichnen(k):
        breiten = {1: (27,), 2: (12, 42), 3: (10, 27, 44)}
        if zaehler and tasten:                       # Taste links, Zählwerk rechts
            k.gt_taste(9, 15, *tasten[0], lampe=lampe)
            k.gt_zaehler(18, 10.5, *zaehler)
        elif zaehler:
            k.gt_zaehler(14, 10.5, *zaehler)
        else:
            for x, taste in zip(breiten.get(len(tasten), ()), tasten):
                k.gt_taste(x, 15, *taste, lampe=lampe)
        orte = {1: (22.5,), 2: (4, 41), 3: (4, 22.5, 41)}
        for x, (text, *rest) in zip(orte.get(len(melder), ()), melder):
            k.gt_melder(x, 3.2, 9, text, rest[0] if rest else None)
        if mitte:
            b = 1.55 * len(mitte) + 3
            k.rechteck(MX - b / 2, 12.7, b, 4.6, "schild", rx=0.4)
            k.text(MX, 15, mitte, "schrift-gt")
        for x, (text, *rest) in zip({1: (22.5,), 2: (4, 41)}.get(len(unten), ()), unten):
            k.gt_melder(x, 26.4, 9, text, rest[0] if rest else None)
        if schild:
            k.rechteck(4, 27.4, 46, 4.4, "schild", rx=0.4)
            k.text(MX, 29.6, schild, "schrift-gt")
        for x, (farbe, form) in zip(breiten.get(len(lampen), ()), lampen):
            if form == "quadrat":
                k.rechteck(x - 2.1, 4.4, 4.2, 4.2, "m", rx=0.3, data_rolle="gtl", data_farbe=farbe)
            else:
                k.kreis(x, 6.6, 1.3, "m", data_rolle="gtl", data_farbe=farbe)
        return {"art": "gruppentaste", "verbindungen": [],
                "tasten": [t[0] for t in tasten], "zaehler": zaehler[0] if zaehler else None}
    return zeichnen


T = lambda kz, text=None: (kz, text)  # noqa: E731
GRUPPENTASTENFELDER = [
    # Name, Farbe, Katalog-Gruppe, Zeichenfunktion, Vorbild?
    ("WGT", "blau", "Weichen", gt_feld([T("WGT")], lampe=True), True),
    ("WAT", "blau", "Weichen", gt_feld([T("WAT")], zaehler=("WAT", None)), True),
    ("WHT", "blau", "Weichen", gt_feld([T("WHT")], zaehler=("WHT", None)), True),
    ("WUT", "blau", "Weichen", gt_feld([T("WUT")], melder=[("WTÜ",), ("W", "stoerung-w")]), True),
    ("KWT", "blau", "Weichen", gt_feld([T("KWT-bcd", "b/cd"), T("KWT-aab", "a/ab")],
                                       melder=[(">",), ("<",)], mitte="KWT"), True),
    ("WSpT-WESpT", "blau", "Weichen", gt_feld([T("WSpT"), T("WESpT")], melder=[("LK",)]), True),
    ("WhzET-WhzAT", "blau", "Weichen", gt_feld([T("WhzET"), T("WhzAT")]), True),
    ("leer-blau", "blau", "Weichen", gt_feld(), True),
    ("SGT-HaGT", "rot", "Signale", gt_feld([T("SGT"), T("HaGT")]), True),
    ("HUT", "rot", "Signale", gt_feld([T("HUT")], melder=[("Ers",), ("S", "stoerung-s")]), True),
    ("LsSpT-LsESpT", "rot", "Signale", gt_feld([T("LsSpT"), T("LsESpT")]), True),
    ("KeGT", "rot", "Signale", gt_feld([T("KeGT")]), True),
    ("ErsGT", "rot", "Signale", gt_feld([T("ErsGT")], zaehler=("ErsGT", None)), True),
    ("FfGT", "rot", "Signale", gt_feld([T("FfGT")], zaehler=("FfGT", None)), True),
    ("leer-rot", "rot", "Signale", gt_feld(), True),
    ("ZGT-FRT", "gruen", "Fahrstraßen", gt_feld([T("ZGT"), T("FRT")]), True),
    ("UFGT-MGT", "gruen", "Fahrstraßen", gt_feld([T("UFGT"), T("MGT")]), True),
    ("FTUe", "gruen", "Fahrstraßen", gt_feld([T("WUT")], melder=[("FTÜ",), ("GTÜ",)]), True),
    ("DRGT-ZfLT", "gruen", "Fahrstraßen", gt_feld([T("DRGT"), T("ZfLT")]), True),
    ("FHT", "gruen", "Fahrstraßen", gt_feld([T("FHT")], zaehler=("FHT", None)), True),
    ("EAZ", "gruen", "Fahrstraßen", gt_feld(zaehler=("EAZ", "EAZ")), True),
    ("DHT", "gruen", "Fahrstraßen", gt_feld([T("DHT")], zaehler=("DHT", None)), True),
    ("FfrT", "gruen", "Fahrstraßen", gt_feld([T("FfrT")]), True),
    ("FSpT-SpUT-FESpT", "gruen", "Fahrstraßen", gt_feld([T("FSpT"), T("SpUT"), T("FESpT")]), True),
    ("leer-gruen", "gruen", "Fahrstraßen", gt_feld(), True),
    ("SBET", "dunkelgruen", "Selbststellbetrieb", gt_feld([T("SBET")], melder=[("A", "sb:A"), ("N2", "sb:N2")]), True),
    ("SBRT", "dunkelgruen", "Selbststellbetrieb", gt_feld([T("SBRT")], melder=[("SB", "sb-stoerung")]), True),
    ("leer-dunkelgruen", "dunkelgruen", "Selbststellbetrieb", gt_feld(), True),
    ("AzGrT", "braun", "Achszähler", gt_feld([T("AzGrT")], zaehler=("AzGrT", None)), True),
    ("leer-braun", "braun", "Achszähler", gt_feld(), True),
    ("StT", "dunkelgrau", "Stromversorgung", gt_feld([T("StT")], melder=[("Ein", "lagemeldung"), ("Aus", "lagemeldung-aus")]), True),
    ("LM", "dunkelgrau", "Stromversorgung", gt_feld([T("LM")], melder=[("LM", "lagemeldung")]), False),
    ("STOP-GO", "dunkelgrau", "Stromversorgung",
     gt_feld([T("STOP"), T("GO")], melder=[("Aus", "gleis-aus"), ("Ein", "gleis-ein")]), False),
    ("leer-dunkelgrau", "dunkelgrau", "Stromversorgung", gt_feld(), True),
]


# ---------------------------------------------------------------- Felder nach der SMF-Liste, Teil 2
# Was die SMF-Preisliste (research/, S. 14–22) für SpDr S60 sonst noch führt. Felder mit "sonderform"
# kommen im Editor nach den gewöhnlichen Formen (Taste V); "ausstattung" heißt: Das Feld kann im Editor
# ein gerades Gleis ersetzen (Feld anklicken → Ausstattung). Art "melderfeld": Feld ohne Gleis, im Editor
# frei zu setzen wie ein Gruppentastenfeld.

def _kette(k, a, b, t0=0.0, t1=1.0, rolle=None, v=None, lage=None):
    """Quadrate eines Gleises ohne Gleismelder zwischen den Anteilen t0..t1 der Strecke a→b. Mit rolle
    werden sie zu Meldern – so zeigt eine Weiche ohne Gleismelder ihre Lage in der Kette."""
    (ax, ay), (bx, by) = a, b
    laenge = math.hypot(bx - ax, by - ay)
    n = max(1, int(laenge * (t1 - t0) // 4.6))
    dx, dy = (bx - ax) / laenge * 1.1, (by - ay) / laenge * 1.1
    for i in range(n):
        t = t0 + (t1 - t0) * (i + 0.5) / n
        cx, cy = ax + (bx - ax) * t, ay + (by - ay) * t
        if rolle:
            k.balken((cx - dx, cy - dy), (cx + dx, cy + dy), 0, 1, 2.2, "m", data_rolle=rolle, data_v=v, data_lage=lage)
        else:
            k.balken((cx - dx, cy - dy), (cx + dx, cy + dy), 0, 1, 2.2, "kette")


def _schluessel(k, x, y, rolle, farbe, klasse="m"):
    """Kleiner Schlüssel als Melder (Schlüsselweiche) oder als Hinweis (AWANST)."""
    k.kreis(x, y, 1.05, klasse, data_rolle=rolle, data_farbe=farbe)
    k.rechteck(x + 0.7, y - 0.4, 3.2, 0.8, klasse, data_rolle=rolle, data_farbe=farbe)
    k.rechteck(x + 2.9, y, 0.8, 1.1, klasse, data_rolle=rolle, data_farbe=farbe)


# Bauform einer Weiche → (Zeichnung, Spiegelungen, Ort von Anschlussmelder und Schlüssel bei AWANST)
WEICHENFORMEN = [
    ("weiche_{W}-{O}-{SO}", lambda: t_weiche, 4, (38, 9.2, 2.6, 4.2)),
    ("weiche_{NW}-{SO}-{O}", lambda: t_weiche_diagonal, 4, (13, 27.5, 46, 5)),
    ("weiche_{SO}-{NW}-{N}", lambda: t_weiche_diagonal_senkrecht, 4, (43, 9.5, 6, 28.4)),
    ("weiche_{N}-{S}-{SW}", lambda: t_weiche_senkrecht, 4, (43, 9.5, 8, 9)),
    ("weiche-steil_{O}-{W}-{N}", lambda: t_weiche_steil, 4, (14, 9.2, 22, 26.4)),
    ("weiche-y_{O}-{NW}-{SW}", lambda: t_weiche_y, 2, (43, 9.2, 5, 17)),
    ("weiche-y_{S}-{NW}-{NO}", lambda: t_weiche_y_senkrecht, 3, (12, 29, 25, 5)),
    ("dreiweg_{W}-{O}-{NO}-{SO}", lambda: t_dreiweg, 2, (13, 9.2, 23, 28)),
    ("dreiweg_{NW}-{SO}-{O}-{S}", lambda: t_dreiweg_diagonal, 4, (43, 9.5, 5, 28)),
    ("dreiweg_{N}-{S}-{SW}-{SO}", lambda: t_dreiweg_senkrecht, 3, (12, 9, 35, 13.2)),
]
AUSFUEHRUNG = {None: "", "schluessel": "Schlüsselweiche", "awanst": "Anschlussweiche (AWANST)", "schutz": "Schutzweiche (AWANST)"}
# Kacheln, die schon in Spurplänen stehen, behalten ihren Namen
_ALTNAME = {"weiche-schluessel": "schluesselweiche", "weiche-awanst": "awanst", "weiche-schutz": "awanst-schutz"}


def weiche_als(grund, ausfuehrung, melder, ort):
    """Dieselbe Weiche in anderer Ausführung (Schlüssel, Anschluss, Schutz) und mit oder ohne Gleismelder.
    Form, Seite, Ausführung und Gleismelder sind voneinander unabhängig; der Editor bietet sie einzeln an."""
    def zeichnen(k):
        k.ausfuehrung, k.kette, k.awanst_ort = ausfuehrung, not melder, ort
        m = grund()(k)
        return {**m, "sonderform": True, **({} if melder else {"freimeldung": False})}
    return zeichnen


def weichen_ausfuehrungen():
    liste = []
    for muster, grund, spiegel, ort in WEICHENFORMEN:
        form, anker = muster.split("_", 1)
        mir = {4: [(0, 0), (0, 1), (1, 0), (1, 1)], 2: [(0, 0), (1, 0)], 3: [(0, 0), (0, 1)]}[spiegel]
        for melder in (True, False):
            for a in AUSFUEHRUNG:
                if melder and not a:
                    continue
                name = f"{form}-{a}" if a else form
                name = _ALTNAME.get(name, name) + ("" if melder else "-ogm")
                titel = ", ".join(x for x in (TITEL[form], AUSFUEHRUNG[a], "" if melder else "ohne Gleismelder") if x)
                TITEL[name] = titel.replace("Weiche, Schl", "Schl").replace("Weiche, Ans", "Ans").replace("Weiche, Schutz", "Schutz")
                BAUFORM[name] = {"bauform": form, **({"ausfuehrung": a} if a else {})}
                liste.append((f"{name}_{anker}", weiche_als(grund, a, melder, ort), mir, "Weichen – Sonderformen", "feld"))
    return liste


BAUFORM = {}


def gleissperre(abzweigend=False, ogm=False):
    """Gleissperre abweisend oder abzweigend, mit oder ohne Gleismelder – bedient wie eine Weiche."""
    def zeichnen(k):
        k.band(PUNKT["W"], PUNKT["O"])
        if ogm:
            _kette(k, PUNKT["W"], PUNKT["O"], 0.02, 0.4)
            _kette(k, PUNKT["W"], PUNKT["O"], 0.6, 0.98)
        else:
            k.gm(3, 20.5, "0")
            k.gm(33.5, 51, "0")
        if abzweigend:
            k.band((4, 0), PUNKT["M"])
            schuh = ((7.0, 1.6), (21.5, 12.6))
        else:
            schuh = ((12.5, 4.2), (25.6, 13.9))
        k.balken(*schuh, 0, 1, 3.2, "voll")
        k.balken(*schuh, 0.12, 0.72, 1.3, "m", data_rolle="gsm", data_farbe="gelb")
        k.weichentaste()
        if ogm:
            k.kreis(39, 9.2, 1.55, "m", data_rolle="sperrm", data_farbe="rot")
        else:
            k.weichenmelder(36.5, 42, 9.2, 1.55)
        k.schild(18.5, 22.2, 17, 6.2, "Gs1")
        return {"art": "gleissperre", "lagen": ["ab", "auf"], "ausstattung": True, "verbindungen": [["W", "O", "ab"]]}
    return zeichnen


def t_schutzgleissperre(k):
    """Schutzgleissperre für eine Schlüsselweiche – wird vor Ort bedient, am Tisch nur das Symbol."""
    k.band(PUNKT["W"], PUNKT["O"])
    k.band((4, 0), (24, MY))
    k.gm(30, 51, "0")
    k.schild(32, 22.2, 15, 6.2, "")
    return {"art": "gleis", "ausstattung": True, "verbindungen": [["W", "O"]]}


def t_kreuzung_diagonal(k):
    nw, so, sw, no = PUNKT["NW"], PUNKT["SO"], PUNKT["SW"], PUNKT["NO"]
    k.band(nw, so)
    k.band(sw, no)
    for a, b, v in ((nw, so, "0"), (sw, no, "1")):
        k.gm_schraeg(a, b, 0.06, 0.3, v)
        k.gm_schraeg(a, b, 0.7, 0.94, v)
    return {"art": "kreuzung", "verbindungen": [["NW", "SO"], ["SW", "NO"]]}


def t_dkw_diagonal(k):
    """DKW zweier Diagonalen: abzweigend NW–NO und SW–SO, die Fahrwege als V in den Zwickeln oben und unten."""
    nw, so, sw, no = PUNKT["NW"], PUNKT["SO"], PUNKT["SW"], PUNKT["NO"]
    k.band(nw, so)
    k.band(sw, no)
    c, s_, lang = _COS, _SIN, 9.0
    for oben, v in ((True, "2"), (False, "3")):
        d = -6.4 if oben else 6.4
        h = -1 if oben else 1
        punkte = [(MX - lang * c, MY + d + h * lang * s_), (MX, MY + d), (MX + lang * c, MY + d + h * lang * s_)]
        k.linie(punkte, "band-duenn")
        k.linie(punkte, "ms", data_rolle="stuem", data_lage="abzweig", data_v=v)
    for a, b, v in ((nw, so, "0"), (sw, no, "1")):
        k.gm_schraeg(a, b, 0.04, 0.2, v + (" 2" if a == nw else " 3"), rolle="stuem", data_lage="gerade")
        k.gm_schraeg(a, b, 0.8, 0.96, v + (" 3" if a == nw else " 2"), rolle="stuem", data_lage="gerade")
    k.weichentaste()
    k.weichenmelder(3.4, 8.2, MY, 1.45)
    k.weichenmelder(45.8, 50.6, MY, 1.45)
    k.schild(1.5, 19.8, 9.5, 4.6, "1", klasse="schrift-gt")
    return {"art": "dkw", "lagen": ["gerade", "abzweig"], "sonderform": True,
            "verbindungen": [["NW", "SO", "gerade"], ["SW", "NO", "gerade"], ["NW", "NO", "abzweig"], ["SW", "SO", "abzweig"]]}


def t_dkw_ogm(k):
    """DKW ohne Gleismelder: Kettenband, die Lage zeigen die Quadrate an den Enden und die L-Linien."""
    w, o, nw, so = PUNKT["W"], PUNKT["O"], PUNKT["NW"], PUNKT["SO"]
    k.band(w, o)
    k.band(nw, so)
    _kette(k, w, o, 0.02, 0.17, rolle="stuem", v="0", lage="gerade")
    _kette(k, w, o, 0.83, 0.98, rolle="stuem", v="0", lage="gerade")
    _kette(k, w, o, 0.2, 0.4)
    _kette(k, w, o, 0.6, 0.8)
    _kette(k, nw, so, 0.02, 0.17, rolle="stuem", v="1", lage="gerade")
    _kette(k, nw, so, 0.83, 0.98, rolle="stuem", v="1", lage="gerade")
    _l_bogen(k, False, "2")
    _l_bogen(k, True, "3")
    k.weichentaste()
    k.kreis(47, 6.4, 1.45, "m", data_rolle="sperrm", data_farbe="rot")
    k.kreis(7, 27.6, 1.45, "m", data_rolle="sperrm", data_farbe="rot")
    k.schild(29.5, 2.6, 12.5, 5.6, "1")
    return {"art": "dkw", "lagen": ["gerade", "abzweig"], "sonderform": True, "freimeldung": False,
            "verbindungen": [["W", "O", "gerade"], ["NW", "SO", "gerade"], ["W", "SO", "abzweig"], ["NW", "O", "abzweig"]]}


def t_knick_senkrecht(k):
    """Übergang senkrecht → schräg (SMF „Gleis senkrecht-links/-rechts“): von unten zur Mitte, dann in die Ecke."""
    k.band(PUNKT["S"], PUNKT["M"], PUNKT["NW"])
    k.rechteck(MX - MELDER / 2, 21, MELDER, 10.5, "m", rx=0.35, data_rolle="gm", data_v="0")
    return {"art": "gleis", "verbindungen": [["S", "NW"]]}


def ohne_freimeldung(*punkte_paare, anker):
    """Gleis ohne Gleismelder auf einem beliebigen Linienzug."""
    def zeichnen(k):
        for a, b in punkte_paare:
            _kettenband(k, a, b)
        return {"art": "gleis", "freimeldung": False, "verbindungen": [list(anker)]}
    return zeichnen


def _widerhaken(k, spitze, d, lang=25.0, breit=16.0, kerbe=15.0):
    """Pfeilspitze der SMF-Richtungspfeile: Spitze im Gleis, zwei weit ausgestellte Widerhaken
    fast über die ganze Feldhöhe, dazwischen die Kerbe am Band. d = Einheitsvektor zur Spitze hin."""
    n = (-d[1], d[0])
    hinten = (spitze[0] - d[0] * lang, spitze[1] - d[1] * lang)
    kerb = (spitze[0] - d[0] * kerbe, spitze[1] - d[1] * kerbe)
    k.vieleck([spitze,
               (hinten[0] + n[0] * breit, hinten[1] + n[1] * breit), (kerb[0] + n[0] * 2.6, kerb[1] + n[1] * 2.6),
               (kerb[0] - n[0] * 2.6, kerb[1] - n[1] * 2.6), (hinten[0] - n[0] * breit, hinten[1] - n[1] * breit)], "voll")


def _pfeilspitze(k, x, nach_links, lang=25.0):
    _widerhaken(k, (x, MY), (-1, 0) if nach_links else (1, 0), lang=lang)


def _mini_hp(k, x, y):
    k.rechteck(x, y - 2.2, 9.6, 4.4, "voll", rx=2.2)
    k.kreis(x + 2.6, y, 1.25, "m", data_rolle="bsf", data_farbe="gruen")
    k.kreis(x + 6.6, y, 1.25, "m", data_rolle="bsh", data_farbe="rot")
    k.linie([(x + 9.6, y), (x + 12.6, y)], "mast")
    k.linie([(x + 12.6, y - 2.4), (x + 12.6, y + 2.4)], "mast")


def _mini_vr(k, x, y):
    k.vieleck([(x, y - 2.2), (x + 9.4, y - 2.2), (x + 11, y), (x + 9.4, y + 2.2), (x, y + 2.2)], "voll")
    for dx, farbe, rolle in ((2.2, "gruen", "bvf"), (4.6, "gruen", "bvf"), (7.0, "gelb", "bvg"), (9.2, "gelb", "bvg")):
        k.kreis(x + dx, y + (-0.8 if dx in (2.2, 7.0) else 0.8), 0.8, "m", data_rolle=rolle, data_farbe=farbe)
    k.linie([(x + 11, y), (x + 13.6, y)], "mast")


def richtungspfeil(form, signal=None):
    """Richtungspfeil als Feld (SMF): ablaufend ←, zulaufend →, eingleisig ↔; auf Wunsch mit dem Melder des
    Streckensignals – Hauptsignal oben links, Vorsignal unten rechts (eingleisig oben links)."""
    def zeichnen(k):
        k.band(PUNKT["W"], PUNKT["O"])
        if form == "ab":
            _pfeilspitze(k, 1.5, True)
        if form == "eingleisig":                      # die Widerhaken kreuzen sich in der Mitte
            _pfeilspitze(k, 1.5, True, lang=31)
            _pfeilspitze(k, 52.5, False, lang=31)
        if form == "zu":
            _pfeilspitze(k, 28, False)
        k.gm(*((32, 46) if form == "zu" else (20, 34)), "0")
        k.rechteck(14, 4.3 if form == "zu" else 25.5, 26, 4.2, "schild", rx=0.4)
        if signal == "hp":
            _mini_hp(k, 3.5, 5.0)
        elif signal == "vr":
            if form == "eingleisig":
                _mini_vr(k, 3.5, 5.0)
            else:
                _mini_vr(k, 36.5, 28.0)
        return {"art": "gleis", "ausstattung": True, "verbindungen": [["W", "O"]]}
    return zeichnen


def t_gleisbezeichnung(k):
    """Gleisbezeichnungsfeld mit Sperrmelder: großes Schild im Gleis, darunter der rote Gleissperrmelder."""
    k.band(PUNKT["W"], PUNKT["O"])
    k.schild(12.5, 8.6, 29, 13.8, "1", klasse="schrift-gross")
    k.rechteck(19, 24.6, 16, 1.9, "m", rx=0.4, data_rolle="gspm", data_farbe="rot")
    return {"art": "gleis", "ausstattung": True, "benannt": True, "verbindungen": [["W", "O"]]}


def _zugnummer(k, y=MY):
    k.rechteck(4.5, y - 6, 45, 12, "zn-feld", rx=1.2)
    k.text(MX, y, "123456", "zn-ziffer", data_rolle="zugnummer")


def t_zugnummer_gleis(k):
    k.band(PUNKT["W"], PUNKT["O"])
    _zugnummer(k)
    return {"art": "gleis", "ausstattung": True, "verbindungen": [["W", "O"]]}


def t_zugnummer(k):
    _zugnummer(k)
    k.rechteck(21, 25.5, 12, 3.6, "schild", rx=0.3)
    return {"art": "melderfeld", "verbindungen": []}


def t_zieltaste2(k):
    """Gleis mit zwei Zieltasten – eine je Richtung."""
    k.band(PUNKT["W"], PUNKT["O"])
    k.gm(15, 39, "0")
    for x in (8.5, 45.5):
        k.graue_taste(x, MY, "zt", punkt="rot")
    k.schild(2.5, 22.2, 13, 6.2, "Z")
    k.rechteck(38.5, 22.2, 13, 6.2, "schild", rx=0.5)
    return {"art": "ziel", "ausstattung": True, "verbindungen": [["W", "O"]]}


def t_zieltaste_ogm(k):
    _kettenband(k, PUNKT["W"], PUNKT["O"])
    k.graue_taste(12, MY, "zt")
    k.schild(4, 22.2, 17, 6.2, "Z")
    return {"art": "ziel", "ausstattung": True, "freimeldung": False, "verbindungen": [["W", "O"]]}


def zieltaste_aspm(zentralblock=False):
    """Zieltaste mit Ausfahrsperrmelder (blau): der folgende Blockabschnitt ist besetzt."""
    def zeichnen(k):
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(16, 30, "0")
        k.gm(38, 51, "0")
        k.graue_taste(8.5, MY, "zt", punkt="rot")
        if zentralblock:
            k.kreis(27, 7.2, 1.5, "m", data_rolle="aspm", data_farbe="blau")
            k.schild(3, 22.2, 15, 6.2, "Z")
        else:
            k.kreis(8.5, 27.0, 1.5, "m", data_rolle="aspm", data_farbe="blau")
            k.schild(15, 22.2, 15, 6.2, "Z")
        return {"art": "ziel", "ausstattung": True, "verbindungen": [["W", "O"]]}
    return zeichnen


def gleistaste(melder_oben=False):
    """Gleistaste (schwarz) mit Gleisverschlussmelder: FHT + Gleistaste löst diesen Abschnitt aus der
    Fahrstraße; der Melder zeigt, dass der Abschnitt in einer Fahrstraße verschlossen ist."""
    def zeichnen(k):
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(16, 51, "0")
        k.gruppe("taste", data_rolle="glt")
        k.kreis(9, MY, 2.6, "wt ring")
        k.glanz(9, MY, 2.6)
        k.ende()
        if melder_oben:
            k.kreis(9, 7.4, 1.5, "m", data_rolle="gvm", data_farbe="gelb")
            k.schild(3, 22.2, 17, 6.2, "1")
        else:
            k.kreis(9, 26.8, 1.5, "m", data_rolle="gvm", data_farbe="gelb")
            k.schild(3, 4.6, 17, 6.2, "1")
        return {"art": "gleis", "gleistaste": True, "ausstattung": True, "benannt": True, "verbindungen": [["W", "O"]]}
    return zeichnen


def _erlaubnispfeil(k, x, y, nach_rechts, rolle):
    if nach_rechts:
        k.vieleck([(x, y - 2.2), (x + 6.5, y), (x, y + 2.2)], "m", data_rolle=rolle, data_farbe="gelb")
    else:
        k.vieleck([(x + 6.5, y - 2.2), (x, y), (x + 6.5, y + 2.2)], "m", data_rolle=rolle, data_farbe="gelb")


def erlaubnisfeld(aspm=False):
    """Erlaubnisfeld eines eingleisigen Streckengleises: oben der Pfeil zum Nachbarn (Erlaubnis liegt hier),
    unten der Pfeil vom Nachbarn (abgegeben) mit der Erlaubnisabgabetaste EaT – bedient mit EaGT + EaT."""
    def zeichnen(k):
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(4, 50, "0")
        k.rechteck(26, 4.4, 13, 4.6, "schild", rx=0.4)
        _erlaubnispfeil(k, 42, 6.7, True, "eem")
        if aspm:
            k.kreis(22.5, 6.7, 1.4, "m", data_rolle="aspm", data_farbe="blau")
        _erlaubnispfeil(k, 4.5, 27.3, False, "eam")
        k.schild(14, 25.0, 13, 4.6, "E", klasse="schrift-gt")
        k.graue_taste(33, 27.3, "eat", r=2.6)
        return {"art": "erlaubnis", "ausstattung": True, "verbindungen": [["W", "O"]]}
    return zeichnen


def uebergangstasten(zug=True):
    """Übergangstasten an der Grenze zum Nachbarstellbereich: Ziel einer Zug- oder Rangierstraße, je Richtung eine Reihe."""
    def zeichnen(k):
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(3, 51, "0")
        if zug:
            k.graue_taste(6.5, 7.2, "rt", r=2.6)
            k.rechteck(11, 5.1, 12, 4.2, "schild", rx=0.4)
            k.graue_taste(28, 7.2, "zt", punkt="rot", r=2.6)
            k.rechteck(33, 5.5, 3.6, 3.6, "m", rx=0.3, data_rolle="uem", data_farbe="gelb")
            k.graue_taste(6.5, 27, "zt", punkt="rot", r=2.6)
            k.rechteck(11, 24.9, 12, 4.2, "schild", rx=0.4)
            k.graue_taste(28, 27, "rt", r=2.6)
        else:
            k.rechteck(6, 5.1, 12, 4.2, "schild", rx=0.4)
            k.graue_taste(24, 7.2, "rt", r=2.6)
            k.graue_taste(6.5, 27, "rt", r=2.6)
            k.rechteck(11, 24.9, 12, 4.2, "schild", rx=0.4)
        return {"art": "ziel", "ausstattung": True, "verbindungen": [["W", "O"]]}
    return zeichnen


def _blockreihe(k, y, nach_rechts, melderfarbe, fenster):
    k.rechteck(5, y - 2.6, 15, 5.2, "voll", rx=0.4)
    if nach_rechts:
        k.vieleck([(7, y - 0.45), (14.5, y - 0.45), (14.5, y - 1.7), (18, y), (14.5, y + 1.7), (14.5, y + 0.45), (7, y + 0.45)], "kette")
    else:
        k.vieleck([(18, y - 0.45), (10.5, y - 0.45), (10.5, y - 1.7), (7, y), (10.5, y + 1.7), (10.5, y + 0.45), (18, y + 0.45)], "kette")
    k.kreis(24, y, 1.4, "m", data_rolle="blm", data_farbe=melderfarbe)
    k.kreis(31, y, 3.0, "voll" if fenster == "dunkel" else "gtaste")


def relaisblock(form):
    """Relaisblockfelder des Streckenblocks: Pfeil der Fahrtrichtung, Blockmelder, Blockfenster."""
    def zeichnen(k):
        if form == "zu":
            k.rechteck(28, 4.4, 15, 4.6, "schild", rx=0.4)
            _blockreihe(k, 17, True, "gelb", "hell")
            return {"art": "melderfeld", "verbindungen": []}
        if form == "ab":
            _blockreihe(k, 17, False, "blau", "dunkel")
            k.rechteck(28, 24.6, 15, 4.6, "schild", rx=0.4)
            return {"art": "melderfeld", "verbindungen": []}
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(38, 51, "0")
        if form == "eingleisig":
            _blockreihe(k, 7.0, False, "blau", "dunkel")
            _blockreihe(k, 27.0, True, "gelb", "hell")
        else:                                       # Beschriftungsfeld
            k.rechteck(5, 4.6, 15, 4.6, "schild", rx=0.4)
            k.rechteck(5, 24.8, 15, 4.6, "schild", rx=0.4)
        return {"art": "gleis", "ausstattung": True, "verbindungen": [["W", "O"]]}
    return zeichnen


def bahnuebergang(form):
    """Bahnübergänge nach SMF: fernüberwacht (Straßensymbol), BÜS 72 / EBÜT 80 (oberstes und weiteres Feld),
    mit einer oder zwei Schranken. Der weiße Melder im Gleis leuchtet, wenn der BÜ geschlossen ist."""
    def zeichnen(k):
        k.rechteck(19, 0, 16, 34, "strasse")
        k.band(PUNKT["W"], PUNKT["O"])
        k.gm(3, 15, "0")
        k.gm(39, 51, "0")
        if form == "fern":
            k.rechteck(20.5, MY - 1.1, 13, 2.2, "m", rx=0.6, data_rolle="buem", data_farbe="weiss")
        elif form in ("schranke1", "schranke2"):
            k.rechteck(20.5, MY - 1.1, 13, 2.2, "m", rx=0.6, data_rolle="buem", data_farbe="weiss")
            k.linie([(17, 7.5), (35, 7.5)], "mast")
            k.kreis(17, 7.5, 1.3, "voll")
            if form == "schranke2":
                k.linie([(19, 26.5), (37, 26.5)], "mast")
                k.kreis(37, 26.5, 1.3, "voll")
        else:
            oben = form == "buets72-oben"
            k.kreis(MX, MY, 1.9, "m", data_rolle="buem", data_farbe="weiss")
            for x in (9, 45):
                k.kreis(x, MY, 1.1, "m", data_rolle="bueg", data_farbe="gelb")
            if oben:
                k.kreis(9, 6.5, 1.3, "m", data_rolle="bueg", data_farbe="gelb")
            k.rechteck(MX - 1.5, 5.0, 3, 3, "m", data_rolle="bueg", data_farbe="gelb")
            k.kreis(45, 6.5, 1.3, "m", data_rolle="buer", data_farbe="rot")
            for x in ((9, MX, 45) if oben else (MX,)):
                k.kreis(x, 27.5, 1.2, "m", data_rolle="bueg", data_farbe="gelb")
        return {"art": "bue", "ausstattung": True, "verbindungen": [["W", "O"]]}
    return zeichnen


def t_bue_strasse(k):
    """Nur das Straßensymbol – setzt die Straße über oder unter dem Gleis fort."""
    k.rechteck(19, 0, 16, 34, "strasse")
    return {"art": "melderfeld", "verbindungen": []}


def t_bue_gruppe_fern(k):
    for x, text in ((4, "Fe"), (22.5, "D"), (41, "Stö")):
        k.gt_melder(x, 3.2, 9, text)
    k.kreis(MX, 15.2, 3.6, "m", data_rolle="buet-ring", data_farbe="gelb")
    k.graue_taste(MX, 15.2, "buet", r=2.6)
    k.rechteck(33, 13, 10, 4.4, "schild", rx=0.4)
    k.text(38, 15.2, "BÜT", "schrift-gt")
    k.rechteck(4, 25.5, 46, 4.4, "schild", rx=0.4)
    k.text(MX, 27.7, "BÜ km", "schrift-gt")
    return {"art": "melderfeld", "verbindungen": []}


def t_bue_gruppe_ebuet(k):
    for x, farbe in ((12, "gelb"), (MX, "gelb"), (42, "rot")):
        k.kreis(x, 7, 1.6, "m", data_rolle="bueg" if farbe == "gelb" else "buer", data_farbe=farbe)
        k.rechteck(x - 6, 12, 12, 4.4, "schild", rx=0.4)
        k.graue_taste(x, 24, "buet", punkt="gelb", r=2.6)
    return {"art": "melderfeld", "verbindungen": []}


# --- Gruppentastenfelder mit eigener Zeichnung ---

def t_bahnhofstaste(k):
    """Bahnhofstaste (SMF 100 5102): schwarze Taste mit Balken in einem schraffierten Rahmen, Schild darunter –
    so steht sie auch im Stelltisch Steinheim (Westf)."""
    k.rechteck(10, 4.5, 34, 17, "rahmen-dunkel", rx=0.6)
    for i in range(-3, 9):                      # Schraffur, an den Rahmen geschnitten
        x0 = 10 + i * 4.2
        punkte = [(max(10.6, x0), 4.5 + max(0, 10.6 - x0)), (min(43.4, x0 + 17), 21.5 - max(0, x0 + 17 - 43.4))]
        if punkte[0][0] < punkte[1][0]:
            k.linie(punkte, "schraffur")
    k.rechteck(19, 8.3, 16, 2.2, "voll", rx=0.4)
    k.weichentaste(MX, 14.8, r=3.0)
    k.schild(18.5, 24.6, 17, 5.6, "Bft", klasse="schrift-gt")
    return {"art": "gruppentaste", "verbindungen": [], "tasten": ["Bft"], "zaehler": None}


def t_fahrspannungsregler(k):
    k.rechteck(5, 13.2, 10, 3.8, "schild", rx=0.4)
    k.kreis(30, 15, 8.4, "drehknopf")
    k.linie([(30, 15), (35.4, 9.0)], "mast")
    k.text(10, 15.1, "V", "schrift-gt")
    return {"art": "gruppentaste", "verbindungen": [], "tasten": [], "zaehler": None}


def t_schluesselschalter(k):
    k.kreis(MX, 13.5, 7.2, "schild")
    k.kreis(MX, 13.5, 5.2, "drehknopf")
    _schluessel(k, MX - 3.2, 13.5, None, None, klasse="voll")
    k.rechteck(19.5, 24.4, 15, 4.6, "schild", rx=0.4)
    return {"art": "gruppentaste", "verbindungen": [], "tasten": [], "zaehler": None}


def t_hilfssperren(k):
    for i, (x, y) in enumerate((x, y) for y in (10, 22) for x in (12, MX, 42)):
        k.kreis(x, y, 3.6, "gtaste")
        k.kreis(x, y, 1.4, "voll")
        k.glanz(x, y, 3.6)
    return {"art": "gruppentaste", "verbindungen": [], "tasten": [], "zaehler": None}


def t_melder_gross(text):
    def zeichnen(k):
        k.rechteck(9, 7, 36, 15, "m gtm", rx=0.6, data_rolle="gtm")
        k.text(MX, 14.5, text, "schrift-gt")
        return {"art": "gruppentaste", "verbindungen": [], "tasten": [], "zaehler": None}
    return zeichnen


GRUPPENTASTENFELDER += [
    # Weichen
    ("WL-WUT", "blau", "Weichen", gt_feld([T("WUT", "WuT")], melder=[("WL",), ("WL",)], unten=[("WL",)]), True),
    ("WGZ", "blau", "Weichen", gt_feld(zaehler=("WGZ", "WGZ")), True),
    ("2-blau", "blau", "Weichen", gt_feld([T("WT1", ""), T("WT2", "")]), True),
    # Signale
    ("Zp9", "rot", "Signale", gt_feld([T("Zp9-1", "1"), T("Zp9-2", "2"), T("Zp9-3", "3")],
                                      lampen=[("gruen", "quadrat")] * 3), True),
    ("SFGZ", "rot", "Signale", gt_feld(zaehler=("SFGZ", "SFGZ")), True),
    ("3-rot", "rot", "Signale", gt_feld([T("ST1", ""), T("ST2", ""), T("ST3", "")]), True),
    # Fahrstraßen
    ("GAZ", "gruen", "Fahrstraßen", gt_feld(zaehler=("GAZ", "GAZ")), True),
    ("MT", "gruen", "Fahrstraßen", gt_feld([T("MT1", "MT"), T("MT2", "MT")], melder=[(" ",), (" ",)]), True),
    ("Nahstellbereich", "gruen", "Fahrstraßen", gt_feld([T("NbET", ""), T("NbAT", "")], melder=[("Ein",), ("Aus",)],
                                                        mitte="NbT", schild="Nahstellbereich"), True),
    ("SB-Erweiterung", "dunkelgruen", "Selbststellbetrieb", gt_feld(melder=[(" ",), (" ",)], unten=[(" ",), (" ",)]), True),
    ("SB-Stoer", "dunkelgruen", "Selbststellbetrieb", gt_feld([T("SBET")], melder=[("A", "sb:A"), ("N2", "sb:N2")], unten=[("P1", "sb:P1"), ("F", "sb:F")]), True),
    ("beschriftung-gruen", "gruen", "Fahrstraßen", gt_feld(mitte=" "), True),
    # Achszähler
    ("AzGrZ", "braun", "Achszähler", gt_feld(zaehler=("AzGrZ", "AzGrZ")), True),
    # Bahnübergänge (gelb)
    ("DET-DELT", "gelb", "Bahnübergänge", gt_feld([T("DET"), T("DELT")]), True),
    ("ASpT-LT", "gelb", "Bahnübergänge", gt_feld([T("ASpT"), T("LT")]), True),
    ("ET", "gelb", "Bahnübergänge", gt_feld([T("ET")]), True),
    ("BUeFT-BUeHFT", "gelb", "Bahnübergänge", gt_feld([T("BÜFT"), T("BÜHFT")]), True),
    ("BUeHFZ", "gelb", "Bahnübergänge", gt_feld(zaehler=("BÜHFZ", "BÜHFZ")), True),
    ("HAT", "gelb", "Bahnübergänge", gt_feld([T("HAT")], zaehler=("HAT", None)), True),
    ("Si-TUe", "gelb", "Bahnübergänge", gt_feld([T("SiRT"), T("SUT", "SuT")], melder=[("Si",), ("TÜ",)]), True),
    ("leer-gelb", "gelb", "Bahnübergänge", gt_feld(), True),
    # Streckenblock
    ("EaGT", "dunkelgrau", "Streckenblock", gt_feld([T("EaGT")]), True),
    ("ZbHT", "dunkelgrau", "Streckenblock", gt_feld([T("ZbHT")], zaehler=("ZbHT", None)), True),
    ("BlSpT-BlESpT", "dunkelgrau", "Streckenblock", gt_feld([T("BlSpT"), T("BlESpT")]), True),
    ("BlGrT", "dunkelgrau", "Streckenblock", gt_feld([T("BlGrT")]), True),
    # Stromversorgung und Stelltisch
    ("Netz", "dunkelgrau", "Stromversorgung", gt_feld([T("DiET", "DiET"), T("DiAT", "DiAT")], melder=[("N",), ("NE",)],
                                                      mitte="Diesel"), True),
    ("Batterie", "dunkelgrau", "Stromversorgung", gt_feld([T("SUT", "SuT")], melder=[("60 D",), ("60 E",)],
                                                          unten=[("StrV",), ("FreW",)]), True),
    ("Umformer", "dunkelgrau", "Stromversorgung", gt_feld([T("SUT", "SuT")], melder=[("UG",), ("UNE",)],
                                                          unten=[("US",), ("UW",)]), True),
    ("Sicherungen", "dunkelgrau", "Stromversorgung", gt_feld([T("SiRT")], melder=[("Si 1",), ("Si 2",)],
                                                             unten=[("Si 3",), ("Si 4",)]), True),
    ("Blinklicht", "dunkelgrau", "Stromversorgung", t_melder_gross("Blinklicht Stör"), True),
    ("Tag-Nacht", "dunkelgrau", "Stromversorgung", gt_feld([T("TaT", "Tag"), T("SUT", "SuT"), T("NaT", "Nacht")],
                                                           melder=[("Tag", "tag"), ("Nacht", "nacht")]), True),
    ("Helligkeit", "dunkelgrau", "Stromversorgung", gt_feld([T("Hs1", ""), T("Hs2", ""), T("Hs3", "")],
                                                            melder=[("I", "hell-1"), ("II", "hell-2"), ("III", "hell-3")], schild="Helligkeitsstufen"), True),
    ("Schluesselschalter", "hellgrau", "Stromversorgung", t_schluesselschalter, True),
    ("SpZ", "dunkelgrau", "Stromversorgung", gt_feld(zaehler=("SpZ", "SpZ")), True),
    # Tastenhilfsfreigabe, Störungsdrucker, Fernsteuerung (grau)
    ("THT", "hellgrau", "Tastenhilfsfreigabe", gt_feld([T("THT")], lampe="rot"), True),
    ("THRT", "hellgrau", "Tastenhilfsfreigabe", gt_feld([T("THRT")], melder=[("WTS",), ("A",)], unten=[("F1",), ("F2",)]), True),
    ("THZ", "hellgrau", "Tastenhilfsfreigabe", gt_feld(zaehler=("THZ", "THZ")), True),
    ("ZwT", "hellgrau", "Tastenhilfsfreigabe", gt_feld([T("ZwT")], lampe="gelb"), True),
    ("Stoerungsdrucker", "hellgrau", "Tastenhilfsfreigabe", gt_feld([T("StdET", ""), T("StdAT", "")],
                                                                   melder=[("Ein",), ("Aus",)], schild="Störungsdrucker"), True),
    ("Stoed-TSpd", "hellgrau", "Tastenhilfsfreigabe", gt_feld(melder=[("Stöd",), ("TSpd",)]), True),
    ("Fernsteuerbereich", "hellgrau", "Tastenhilfsfreigabe", gt_feld([T("OBT"), T("FgT")], melder=[("O",), ("F",)]), True),
    ("Bft", "hellgrau", "Tastenhilfsfreigabe", t_bahnhofstaste, True),
    ("Hilfssperren", "hellgrau", "Tastenhilfsfreigabe", t_hilfssperren, True),
    ("Melder", "hellgrau", "Tastenhilfsfreigabe", t_melder_gross(""), True),
    ("leer-hellgrau", "hellgrau", "Tastenhilfsfreigabe", gt_feld(), True),
    ("Fahrspannungsregler", "hellgrau", "Tastenhilfsfreigabe", t_fahrspannungsregler, False),
]


# ---------------------------------------------------------------- Brücken, Tunnel, Überführungen
# Kein SMF-Feld, aber auf manchen Tischen zu sehen: Kreuzen sich zwei Gleise ohne Verbindung,
# zeigt das Feld, welches oben liegt. Alle geraden Linien laufen durch die Feldmitte.
LINIEN = ("W-O", "N-S", "NW-SO", "SW-NO")
WAND = 4.3                   # Abstand von Geländer und Tunnelwand zur Gleismitte


def _linie(name):
    a, b = name.split("-")
    return PUNKT[a], PUNKT[b]


def _richtung(a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    laenge = math.hypot(dx, dy)
    return dx / laenge, dy / laenge


def _im_feld(p, q):
    """Strecke p–q auf das Feld zuschneiden (Liang–Barsky); None, wenn nichts übrig bleibt."""
    t0, t1 = 0.0, 1.0
    dx, dy = q[0] - p[0], q[1] - p[1]
    for d, rest in ((-dx, p[0]), (dx, B - p[0]), (-dy, p[1]), (dy, H - p[1])):
        if d == 0:
            if rest < 0:
                return None
            continue
        if d < 0:
            t0 = max(t0, rest / d)
        else:
            t1 = min(t1, rest / d)
    return ((p[0] + dx * t0, p[1] + dy * t0), (p[0] + dx * t1, p[1] + dy * t1)) if t0 < t1 else None


def _gm_mitte(k, a, b, v):
    """Gleismelder mitten im Band a–b, 16 mm lang wie beim geraden Gleis."""
    halb = 8 / math.hypot(b[0] - a[0], b[1] - a[1])
    k.gm_schraeg(a, b, 0.5 - halb, 0.5 + halb, v)


def _gelaender(k, a, b, halb=9.0, aus=2.2):
    """Brückengeländer beiderseits des Bandes, die Enden nach außen gebogen."""
    ux, uy = _richtung(a, b)
    nx, ny = -uy, ux
    for s_ in (1, -1):
        p0 = (MX - ux * halb + s_ * nx * WAND, MY - uy * halb + s_ * ny * WAND)
        p1 = (MX + ux * halb + s_ * nx * WAND, MY + uy * halb + s_ * ny * WAND)
        k.linie([(p0[0] - (ux - s_ * nx) * aus, p0[1] - (uy - s_ * ny) * aus), p0, p1,
                 (p1[0] + (ux + s_ * nx) * aus, p1[1] + (uy + s_ * ny) * aus)], "gelaender")


def _tunnelwand(k, a, b, von, bis):
    """Gestrichelte Tunnelwände beiderseits des Bandes; von/bis in mm ab der Feldmitte (±999 = Feldrand)."""
    ux, uy = _richtung(a, b)
    nx, ny = -uy, ux
    for s_ in (1, -1):
        stueck = _im_feld((MX + ux * von + s_ * nx * WAND, MY + uy * von + s_ * ny * WAND),
                          (MX + ux * bis + s_ * nx * WAND, MY + uy * bis + s_ * ny * WAND))
        if stueck:
            k.linie(stueck, "tunnelwand")


def _portal(k, a, b, bei, nach):
    """Tunnelmund quer zum Gleis bei `bei` mm ab der Mitte; die Flügel zeigen weg vom Tunnel (nach = ±1)."""
    ux, uy = _richtung(a, b)
    nx, ny = -uy, ux
    cx, cy = MX + ux * bei, MY + uy * bei
    for s_ in (1, -1):
        innen = (cx + s_ * nx * (WAND - 1.2), cy + s_ * ny * (WAND - 1.2))
        aussen = (cx + s_ * nx * (WAND + 2.4), cy + s_ * ny * (WAND + 2.4))
        k.linie([innen, aussen, (aussen[0] - nach * ux * 2.0, aussen[1] - nach * uy * 2.0)], "gelaender")


def bruecke(linie):
    a, b = _linie(linie)

    def zeichnen(k):
        k.band(a, b)
        _gelaender(k, a, b, halb=7.0 if linie == "N-S" else 9.0)
        _gm_mitte(k, a, b, "0")
        return {"art": "gleis", "kunstbau": "bruecke", "vorbild": False, "verbindungen": [linie.split("-")]}
    return zeichnen


def tunnel(linie, art):
    """art: "tunnel" durchgehend, "kurz" mit beiden Mündern im Feld."""
    a, b = _linie(linie)

    def zeichnen(k):
        k.band(a, b)
        if art == "kurz":
            _tunnelwand(k, a, b, -8, 8)
            _portal(k, a, b, -8, 1)
            _portal(k, a, b, 8, -1)
        else:
            _tunnelwand(k, a, b, -999, 999)
        _gm_mitte(k, a, b, "0")
        return {"art": "gleis", "kunstbau": "tunnel", "vorbild": False, "verbindungen": [linie.split("-")]}
    return zeichnen


def tunnelmund(offen, innen):
    """Tunnelmund in der Feldmitte: Gleis offen zur Seite `offen`, im Tunnel zur Seite `innen`."""
    a, b = PUNKT[offen], PUNKT[innen]

    def zeichnen(k):
        k.band(a, b)
        _tunnelwand(k, a, b, 0, 999)
        _portal(k, a, b, 0, 1)
        _gm_mitte(k, a, b, "0")
        return {"art": "gleis", "kunstbau": "tunnel", "vorbild": False, "verbindungen": [[offen, innen]]}
    return zeichnen


def ueberfuehrung(oben, unten):
    """Zwei Gleise kreuzen sich ohne Verbindung: `oben` durchgehend mit Geländer, `unten` darunter unterbrochen."""
    ao, bo = _linie(oben)
    au, bu = _linie(unten)

    def zeichnen(k):
        ux, uy = _richtung(ao, bo)
        nx, ny = -uy, ux
        lx, ly = _richtung(au, bu)
        quer = abs(lx * nx + ly * ny)              # wie steil das untere Gleis das obere kreuzt
        laengs = abs(lx * ux + ly * uy)
        luecke = (WAND + 1.6 + 2.5 * laengs) / quer  # bis das Band des unteren am Geländer endet
        for ende in (au, bu):
            rx, ry = _richtung((MX, MY), ende)
            innen = (MX + rx * luecke, MY + ry * luecke)
            k.band(ende, innen)
            k.gm_schraeg(ende, innen, 0.18, 0.82, "1")
        k.band(ao, bo)
        _gelaender(k, ao, bo, halb=max(7.0, (WAND * laengs + 2.5) / quer + 1.5))
        _gm_mitte(k, ao, bo, "0")
        return {"art": "ueberfuehrung", "verbindungen": [oben.split("-"), unten.split("-")]}
    return zeichnen


KUNSTBAUTEN = [
    (f"bruecke_{linie}", bruecke(linie), [(0, 0)], "Gleise – Brücken und Tunnel", "feld") for linie in LINIEN
] + [
    (f"tunnel_{linie}", tunnel(linie, "tunnel"), [(0, 0)], "Gleise – Brücken und Tunnel", "feld") for linie in LINIEN
] + [
    (f"tunnel-kurz_{linie}", tunnel(linie, "kurz"), [(0, 0)], "Gleise – Brücken und Tunnel", "feld") for linie in LINIEN
] + [
    (f"tunnelmund_{a}-{b}", tunnelmund(a, b), [(0, 0)], "Gleise – Brücken und Tunnel", "feld")
    for linie in LINIEN for a, b in (linie.split("-"), linie.split("-")[::-1])
] + [
    (f"ueberfuehrung_{oben}_{unten}", ueberfuehrung(oben, unten), [(0, 0)], "Gleise – Überführungen", "feld")
    for oben in LINIEN for unten in LINIEN if oben != unten
]


VIER = [(0, 0), (0, 1), (1, 0), (1, 1)]

NEUE_FELDER = [
    # Weichen-Sonderformen
    ("dkw_{NW}-{SO}_{SW}-{NO}", t_dkw_diagonal, [(0, 0)], "Weichen – Sonderformen", "feld"),
    ("dkw-ogm_{W}-{O}_{NW}-{SO}", t_dkw_ogm, [(0, 0), (0, 1)], "Weichen – Sonderformen", "feld"),
    ("kreuzung_{NW}-{SO}_{SW}-{NO}", t_kreuzung_diagonal, [(0, 0)], "Weichen", "feld"),
    # Gleissperren
    ("gleissperre-unten_{W}-{O}", gleissperre(), [(0, 1), (1, 1)], "Gleissperren", "feld"),
    ("gleissperre-abzweigend_{W}-{O}", gleissperre(abzweigend=True), [(0, 0), (1, 0)], "Gleissperren", "feld"),
    ("gleissperre-abzweigend-unten_{W}-{O}", gleissperre(abzweigend=True), [(0, 1), (1, 1)], "Gleissperren", "feld"),
    ("gleissperre-ogm_{W}-{O}", gleissperre(ogm=True), [(0, 0), (1, 0)], "Gleissperren", "feld"),
    ("gleissperre-ogm-unten_{W}-{O}", gleissperre(ogm=True), [(0, 1), (1, 1)], "Gleissperren", "feld"),
    ("gleissperre-abzweigend-ogm_{W}-{O}", gleissperre(abzweigend=True, ogm=True), [(0, 0), (1, 0)], "Gleissperren", "feld"),
    ("gleissperre-abzweigend-ogm-unten_{W}-{O}", gleissperre(abzweigend=True, ogm=True), [(0, 1), (1, 1)], "Gleissperren", "feld"),
    ("schutzgleissperre_{W}-{O}", t_schutzgleissperre, [(0, 0), (1, 0)], "Gleissperren", "feld"),
    ("schutzgleissperre-unten_{W}-{O}", t_schutzgleissperre, [(0, 1), (1, 1)], "Gleissperren", "feld"),
    # Gleise: Übergang senkrecht ↔ schräg, ohne Gleismelder
    ("knick_{S}-{NW}", t_knick_senkrecht, VIER, "Gleise", "feld"),
    ("gleis-ohne-freimeldung_{NW}-{SO}", ohne_freimeldung((PUNKT["NW"], PUNKT["SO"]), anker=("NW", "SO")),
     [(0, 0), (0, 1)], "Gleise ohne Gleismelder", "feld"),
    ("gleis-ohne-freimeldung_{N}-{S}", ohne_freimeldung((PUNKT["N"], PUNKT["S"]), anker=("N", "S")), [(0, 0)],
     "Gleise ohne Gleismelder", "feld"),
    ("knick-ohne-freimeldung_{W}-{SO}", ohne_freimeldung((PUNKT["W"], PUNKT["M"]), (PUNKT["M"], PUNKT["SO"]), anker=("W", "SO")),
     VIER, "Gleise ohne Gleismelder", "feld"),
    ("bogen-ohne-freimeldung_{W}-{S}", ohne_freimeldung((PUNKT["W"], (MX - 6, MY)), ((MX - 6, MY), (MX, MY + 6)),
                                                        ((MX, MY + 6), PUNKT["S"]), anker=("W", "S")),
     VIER, "Gleise ohne Gleismelder", "feld"),
    ("knick-ohne-freimeldung_{S}-{NW}", ohne_freimeldung((PUNKT["S"], PUNKT["M"]), (PUNKT["M"], PUNKT["NW"]), anker=("S", "NW")),
     VIER, "Gleise ohne Gleismelder", "feld"),
    # Gleise mit Ausstattung
    ("gleistaste_{W}-{O}", gleistaste(), [(0, 0), (1, 0)], "Gleise – Ausstattung", "feld"),
    ("gleistaste-oben_{W}-{O}", gleistaste(melder_oben=True), [(0, 0), (1, 0)], "Gleise – Ausstattung", "feld"),
    ("gleisbezeichnung_{W}-{O}", t_gleisbezeichnung, [(0, 0)], "Gleise – Ausstattung", "feld"),
    ("zugnummer_{W}-{O}", t_zugnummer_gleis, [(0, 0)], "Gleise – Ausstattung", "feld hellgrau"),
    ("zieltaste2_{W}-{O}", t_zieltaste2, [(0, 0)], "Gleise – Ausstattung", "feld"),
    ("zieltaste-ohne-freimeldung_{W}-{O}", t_zieltaste_ogm, [(0, 0), (1, 0)], "Gleise – Ausstattung", "feld"),
    ("zieltaste-aspm_{W}-{O}", zieltaste_aspm(), [(0, 0), (1, 0)], "Gleise – Ausstattung", "feld"),
    ("zieltaste-aspm-zb_{W}-{O}", zieltaste_aspm(zentralblock=True), [(0, 0), (1, 0)], "Gleise – Ausstattung", "feld"),
    ("pfeil-ab_{W}-{O}", richtungspfeil("ab"), [(0, 0), (1, 0)], "Gleise – Richtungspfeile", "feld"),
    ("pfeil-zu_{W}-{O}", richtungspfeil("zu"), [(0, 0), (1, 0)], "Gleise – Richtungspfeile", "feld"),
    ("pfeil-eingleisig_{W}-{O}", richtungspfeil("eingleisig"), [(0, 0)], "Gleise – Richtungspfeile", "feld"),
    ("pfeil-ab-hp_{W}-{O}", richtungspfeil("ab", "hp"), [(0, 0), (1, 1)], "Gleise – Richtungspfeile", "feld"),
    ("pfeil-eingleisig-hp_{W}-{O}", richtungspfeil("eingleisig", "hp"), [(0, 0), (1, 1)], "Gleise – Richtungspfeile", "feld"),
    ("pfeil-zu-vr_{W}-{O}", richtungspfeil("zu", "vr"), [(0, 0), (1, 1)], "Gleise – Richtungspfeile", "feld"),
    ("pfeil-eingleisig-vr_{W}-{O}", richtungspfeil("eingleisig", "vr"), [(0, 0), (1, 1)], "Gleise – Richtungspfeile", "feld"),
    # Streckenblock und Erlaubnis
    ("erlaubnis_{W}-{O}", erlaubnisfeld(), [(0, 0), (1, 1)], "Streckenblock", "feld"),
    ("erlaubnis-aspm_{W}-{O}", erlaubnisfeld(aspm=True), [(0, 0), (1, 1)], "Streckenblock", "feld"),
    ("uebergang-zr_{W}-{O}", uebergangstasten(), [(0, 0), (1, 0)], "Streckenblock", "feld gtf-grau"),
    ("uebergang-r_{W}-{O}", uebergangstasten(zug=False), [(0, 0), (1, 0)], "Streckenblock", "feld gtf-grau"),
    ("relaisblock-eingleisig_{W}-{O}", relaisblock("eingleisig"), [(0, 0), (1, 0)], "Streckenblock", "feld gtf-hellgrau"),
    ("relaisblock-beschriftung_{W}-{O}", relaisblock("beschriftung"), [(0, 0), (1, 0)], "Streckenblock", "feld gtf-hellgrau"),
    ("relaisblock-zu", relaisblock("zu"), [(0, 0)], "Streckenblock", "feld gtf-hellgrau"),
    ("relaisblock-ab", relaisblock("ab"), [(0, 0)], "Streckenblock", "feld gtf-hellgrau"),
    # Bahnübergänge
    ("bue-fern_{W}-{O}", bahnuebergang("fern"), [(0, 0)], "Bahnübergänge", "feld"),
    ("bue-schranke1_{W}-{O}", bahnuebergang("schranke1"), [(0, 0), (0, 1)], "Bahnübergänge", "feld"),
    ("bue-schranke2_{W}-{O}", bahnuebergang("schranke2"), [(0, 0)], "Bahnübergänge", "feld"),
    ("bue-buets72-oben_{W}-{O}", bahnuebergang("buets72-oben"), [(0, 0)], "Bahnübergänge", "feld"),
    ("bue-buets72_{W}-{O}", bahnuebergang("buets72"), [(0, 0)], "Bahnübergänge", "feld"),
    ("bue-strasse", t_bue_strasse, [(0, 0)], "Bahnübergänge", "feld"),
    ("bue-gruppe-fern", t_bue_gruppe_fern, [(0, 0)], "Bahnübergänge", "feld gtf-beige"),
    ("bue-gruppe-ebuet80", t_bue_gruppe_ebuet, [(0, 0)], "Bahnübergänge", "feld gtf-beige"),
    # Flächen
    ("zugnummer", t_zugnummer, [(0, 0)], "Flächen", "feld gtf-hellgrau"),
] + KUNSTBAUTEN

# Muster, Zeichenfunktion, Spiegelungen (x, y), Katalog-Gruppe, Feldklasse
DEFINITIONEN = [
    ("gleis_{W}-{O}", t_gleis, [(0, 0)], "Gleise", "feld"),
    ("gleis-ohne-freimeldung_{W}-{O}", t_gleis_ohne_freimeldung, [(0, 0)], "Gleise", "feld"),
    ("gleis_{NW}-{SO}", t_diagonale, [(0, 0), (0, 1)], "Gleise", "feld"),
    ("knick_{W}-{SO}", t_knick, VIER, "Gleise", "feld"),
    ("gleis_{N}-{S}", t_senkrecht, [(0, 0)], "Gleise", "feld"),
    ("bogen_{W}-{S}", t_bogen, VIER, "Gleise", "feld"),
    ("prellbock_{O}", t_prellbock, [(0, 0), (1, 0)], "Gleisenden", "feld"),
    ("prellbock-ziel_{O}", t_prellbock_ziel, [(0, 0), (1, 0)], "Gleisenden", "feld"),
    ("streckenende_{O}", t_streckenende, [(0, 0), (1, 0)], "Gleisenden", "feld"),
] + [
    (f"anschluss{'' if form == 'ab' else '-' + form}{'-ziel' if ziel else ''}{muster}", anschluss(form, ziel, lage), spiegel,
     "Gleisenden", "feld")
    for lage, muster, spiegel in (("waagerecht", "_{O}", [(0, 0), (1, 0)]), ("diagonal", "_{NO}", VIER),
                                  ("senkrecht", "_{N}", [(0, 0), (0, 1)]), ("knick", "_{W}-{NO}", VIER))
    for form in ("ab", "zu", "beide", "ende") for ziel in (False, True)
] + [
] + [
    (f"{name}_{{NO}}", gleisende(art, "diagonal", **teile, meta=meta), VIER, "Gleisenden", "feld")
    for name, art, teile, meta in ENDEN
] + [
    (f"{name}_{{N}}", gleisende(art, "senkrecht", **teile, meta=meta), [(0, 0), (0, 1)], "Gleisenden", "feld")
    for name, art, teile, meta in ENDEN
] + [
    ("zieltaste_{W}-{O}", t_zieltaste, [(0, 0)], "Gleise", "feld"),
    ("zieltaste_{NW}-{SO}", t_zieltaste_diagonal, [(0, 0), (0, 1)], "Gleise", "feld"),
    ("zieltaste_{N}-{S}", t_zieltaste_senkrecht, [(0, 0)], "Gleise", "feld"),
    ("rangierziel_{W}-{O}", _rangierziel("waagerecht", False), [(0, 0), (1, 0)], "Gleise", "feld"),
    ("rangierziel-oben_{W}-{O}", _rangierziel("waagerecht", True), [(0, 0), (1, 0)], "Gleise", "feld"),
    ("rangierziel_{NW}-{SO}", _rangierziel("diagonal", False), VIER, "Gleise", "feld"),
    ("rangierziel-oben_{NW}-{SO}", _rangierziel("diagonal", True), VIER, "Gleise", "feld"),
    ("rangierziel_{N}-{S}", _rangierziel("senkrecht", False), [(0, 0), (0, 1)], "Gleise", "feld"),
    ("rangierziel-oben_{N}-{S}", _rangierziel("senkrecht", True), [(0, 0), (0, 1)], "Gleise", "feld"),
    ("bue_{W}-{O}", t_bue, [(0, 0)], "Gleise", "feld"),
    ("weiche_{W}-{O}-{SO}", t_weiche, VIER, "Weichen", "feld"),
    ("weiche_{NW}-{SO}-{O}", t_weiche_diagonal, VIER, "Weichen", "feld"),
    ("weiche_{SO}-{NW}-{N}", t_weiche_diagonal_senkrecht, VIER, "Weichen", "feld"),
    ("weiche_{N}-{S}-{SW}", t_weiche_senkrecht, VIER, "Weichen", "feld"),
    ("weiche-steil_{O}-{W}-{N}", t_weiche_steil, VIER, "Weichen", "feld"),
    ("weiche-y_{O}-{NW}-{SW}", t_weiche_y, [(0, 0), (1, 0)], "Weichen", "feld"),
    ("weiche-y_{S}-{NW}-{NO}", t_weiche_y_senkrecht, [(0, 0), (0, 1)], "Weichen", "feld"),
    ("dreiweg_{W}-{O}-{NO}-{SO}", t_dreiweg, [(0, 0), (1, 0)], "Weichen", "feld"),
    ("dreiweg_{NW}-{SO}-{O}-{S}", t_dreiweg_diagonal, VIER, "Weichen", "feld"),
    ("dreiweg_{N}-{S}-{SW}-{SO}", t_dreiweg_senkrecht, [(0, 0), (0, 1)], "Weichen", "feld"),
    ("kreuzung_{W}-{O}_{NW}-{SO}", t_kreuzung, [(0, 0), (0, 1)], "Weichen", "feld"),
    ("kreuzung_{N}-{S}_{NW}-{SO}", t_kreuzung_senkrecht, [(0, 0), (1, 0)], "Weichen", "feld"),
    ("dkw_{W}-{O}_{NW}-{SO}", t_dkw, [(0, 0), (0, 1)], "Weichen", "feld"),
    ("ekw_{W}-{O}_{NW}-{SO}_{W}-{SO}", t_ekw_unten, [(0, 0), (0, 1)], "Weichen", "feld"),
    ("ekw_{W}-{O}_{NW}-{SO}_{NW}-{O}", t_ekw_oben, [(0, 0), (0, 1)], "Weichen", "feld"),
    ("gleissperre_{W}-{O}", gleissperre(), [(0, 0), (1, 0)], "Gleissperren", "feld"),
    ("leer", t_leer, [(0, 0)], "Flächen", "feld"),
    ("beschriftung", t_beschriftung, [(0, 0)], "Flächen", "feld"),
] + [
    (f"signal-{typ}_{{W}}", signalfeld(typ, titel, **teile), [(0, 0), (1, 1)], f"Signale – {gruppe}", "feld")
    for typ, titel, gruppe, teile, _ in SIGNALE
] + [
    (f"signal-{typ}-links_{{W}}", signalfeld(typ, titel + ", linksstehend", links=True, **teile), [(0, 1), (1, 0)],
     f"Signale – {gruppe}", "feld")
    for typ, titel, gruppe, teile, links in SIGNALE if links
] + [
    (f"signal-{typ}", signalfeld(typ, titel, zwei=True, **teile), [(0, 0)], "Signale – zwei Richtungen", "feld")
    for typ, titel, teile in ZWEI_RICHTUNGEN
] + [
    (f"signal-{typ}{'-links' if mir in ((1, 0), (0, 1)) else ''}_{{{a}}}",
     signalfeld(typ, titel + (" auf schrägem Gleis" if lage == "diagonal" else " auf senkrechtem Gleis"), lage=lage, **teile), [mir],
     f"Signale – {gruppe} schräg und senkrecht", "feld")
    for typ, titel, gruppe, teile, _ in SIGNALE if not teile.get("mv")
    for lage, a in (("diagonal", "NW"), ("senkrecht", "N"))
    for mir in ((0, 0), (1, 1), (1, 0), (0, 1))
] + [
    (f"signal-{typ}_{{{a}}}-{{{b}}}", signalfeld(typ, titel, zwei=True, lage=lage, **teile), spiegel,
     "Signale – zwei Richtungen", "feld")
    for typ, titel, teile in ZWEI_RICHTUNGEN
    for lage, a, b, spiegel in (("diagonal", "NW", "SO", [(0, 0), (1, 0)]), ("senkrecht", "N", "S", [(0, 0)]))
] + [
    (f"signal-{typ}_{{NW}}-{{O}}", signalfeld_knick(typ, titel, **teile), [(0, 0), (1, 1)], "Signale – Sperrsignale", "feld")
    for typ, titel, teile in SIGNAL_KNICK if not teile.get("unten_links")
] + [
    (f"signal-{typ}_{{SW}}-{{O}}", signalfeld_knick(typ, titel, **teile), [(0, 0), (1, 1)], "Signale – Sperrsignale", "feld")
    for typ, titel, teile in SIGNAL_KNICK if teile.get("unten_links")
] + [
    (f"anzeiger-{typ}_{{W}}", zusatzanzeiger(typ, titel, **teile), [(0, 0), (1, 1)], "Signale – Zusatzanzeiger", "feld")
    for typ, titel, teile in ANZEIGER
] + [
    ("blind-hp_{W}", blindsymbol("blind-hp", "Hauptsignal, Blindsymbol ohne Signalmelder"), [(0, 0), (1, 1)],
     "Signale – Blindsymbole", "feld"),
    ("blind-sb_{W}", blindsymbol("blind-sb", "Selbstblocksignal, Blindsymbol ohne Signalmelder", breit=False),
     [(0, 0), (1, 1)], "Signale – Blindsymbole", "feld"),
] + [
    (f"gt_{name}", zeichnen, [(0, 0)], f"Gruppentasten {gruppe}", f"feld gtf-{farbe}")
    for name, farbe, gruppe, zeichnen, _ in GRUPPENTASTENFELDER
] + NEUE_FELDER
VORBILD = {f"gt_{name}": vorbild for name, _, _, _, vorbild in GRUPPENTASTENFELDER}

# Titel für Editor und Katalog, nach dem Namensteil vor dem ersten „_“ (Signale bringen ihren eigenen mit)
TITEL = {
    "gleis": "Gleis", "gleis-ohne-freimeldung": "Gleis ohne Gleismelder", "knick": "Gleis, Knick",
    "knick-ohne-freimeldung": "Knick ohne Gleismelder", "bogen": "Bogen waagerecht–senkrecht",
    "bogen-ohne-freimeldung": "Bogen ohne Gleismelder", "zieltaste": "Zieltaste",
    "weiche": "Weiche", "weiche-steil": "Weiche steil", "weiche-y": "Außenbogenweiche", "dreiweg": "Dreiwegweiche",
    "kreuzung": "Kreuzung", "dkw": "Doppelte Kreuzungsweiche", "ekw": "Einfache Kreuzungsweiche",
    "dkw-ogm": "DKW ohne Gleismelder",
    "gleissperre": "Gleissperre abweisend", "gleissperre-unten": "Gleissperre abweisend, Schuh unten",
    "gleissperre-abzweigend": "Gleissperre abzweigend", "gleissperre-abzweigend-unten": "Gleissperre abzweigend, unten",
    "gleissperre-ogm": "Gleissperre ohne Gleismelder", "gleissperre-ogm-unten": "Gleissperre ohne Gleismelder, unten",
    "gleissperre-abzweigend-ogm": "Gleissperre abzweigend ohne Gleismelder",
    "gleissperre-abzweigend-ogm-unten": "Gleissperre abzweigend ohne Gleismelder, unten",
    "schutzgleissperre": "Schutzgleissperre für Schlüsselweiche", "schutzgleissperre-unten": "Schutzgleissperre, unten",
    "gleistaste": "Gleistaste mit Gleisverschlussmelder unten", "gleistaste-oben": "Gleistaste mit Gleisverschlussmelder oben",
    "gleisbezeichnung": "Gleisbezeichnungsfeld mit Sperrmelder", "zugnummer": "Zugnummernfeld",
    "zieltaste2": "Gleis mit zwei Zieltasten", "zieltaste-ohne-freimeldung": "Zieltaste ohne Gleismelder",
    "zieltaste-aspm": "Zieltaste mit Ausfahrsperrmelder (Selbstblock)",
    "zieltaste-aspm-zb": "Zieltaste mit Ausfahrsperrmelder (Zentralblock)",
    "pfeil-ab": "Richtungspfeil ablaufende Richtung", "pfeil-zu": "Richtungspfeil zulaufende Richtung",
    "pfeil-eingleisig": "Richtungspfeil eingleisig", "pfeil-ab-hp": "Richtungspfeil ablaufend mit Hauptsignal",
    "pfeil-eingleisig-hp": "Richtungspfeil eingleisig mit Hauptsignal", "pfeil-zu-vr": "Richtungspfeil zulaufend mit Vorsignal",
    "pfeil-eingleisig-vr": "Richtungspfeil eingleisig mit Vorsignal",
    "erlaubnis": "Erlaubnisfeld", "erlaubnis-aspm": "Erlaubnisfeld mit Ausfahrsperrmelder",
    "uebergang-zr": "Übergangstasten Zug- und Rangierfahrten", "uebergang-r": "Übergangstasten Rangierfahrten",
    "relaisblock-eingleisig": "Relaisblockfeld eingleisig", "relaisblock-beschriftung": "Beschriftungsfeld Relaisblock",
    "relaisblock-zu": "Relaisblockfeld zweigleisig, zulaufendes Gleis", "relaisblock-ab": "Relaisblockfeld zweigleisig, ablaufendes Gleis",
    "bue": "Bahnübergang", "bue-fern": "Bahnübergang fernüberwacht", "bue-schranke1": "Bahnübergang mit einer Schranke",
    "bue-schranke2": "Bahnübergang mit zwei Schranken", "bue-buets72-oben": "Bahnübergang BÜS 72 / EBÜT 80, oberstes Feld",
    "bue-buets72": "Bahnübergang BÜS 72 / EBÜT 80, weiteres Feld", "bue-strasse": "Bahnübergang, nur Straßensymbol",
    "bue-gruppe-fern": "Gruppenfeld Bahnübergang fernüberwacht", "bue-gruppe-ebuet80": "Gruppenfeld EBÜT 80",
    "bruecke": "Gleis auf einer Brücke", "tunnel": "Gleis im Tunnel", "tunnel-kurz": "Kurzer Tunnel",
    "tunnelmund": "Tunnelmund", "ueberfuehrung": "Überführung – ein Gleis über dem anderen",
}

DEFINITIONEN += weichen_ausfuehrungen()

# Beispiele für den Katalog: Bahnsteig als Hälfte eines gewöhnlichen Feldes
BAHNSTEIG_BEISPIELE = [
    ("gleis_W-O", "oben"), ("gleis_W-O", "unten"), ("gleis_W-O", "beide"),
    ("signal-hp-sh_O", "oben"), ("signal-hp-sh_W", "unten"), ("zieltaste_W-O", "unten"),
    ("weiche_W-O-NO", "unten"),
]


def hintergrund(feldklasse, bahnsteig=None):
    teile = [f'<rect class="{feldklasse}" width="54" height="34"/>']
    if bahnsteig in ("oben", "beide"):
        teile.append('<rect class="bahnsteig" width="54" height="17"/>')
    if bahnsteig in ("unten", "beide"):
        teile.append('<rect class="bahnsteig" y="17" width="54" height="17"/>')
    if bahnsteig == "links":
        teile.append('<rect class="bahnsteig" width="27" height="34"/>')
    if bahnsteig == "rechts":
        teile.append('<rect class="bahnsteig" x="27" width="27" height="34"/>')
    teile.append('<polyline class="kante-licht" points="0.25,34 0.25,0.25 54,0.25"/>'
                 '<polyline class="kante-schatten" points="0,33.75 53.75,33.75 53.75,0"/>')
    return "".join(teile)


def css_aufgeloest():
    """CSS ohne Custom Properties – manche SVG-Betrachter (rsvg, Inkscape) kennen var() nicht."""
    kopf, rest = CSS.split("}", 1)
    werte = dict(d.split(":", 1) for d in kopf.split("{", 1)[1].split(";") if d.strip())
    for name, wert in werte.items():
        rest = rest.replace(f"var({name})", wert)
    return rest.lstrip("\n")


def svg_datei(name, feldklasse, inhalt, bahnsteig=None):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" class="kachel" viewBox="0 0 54 34" '
            f'width="{zahl(B * PX_PRO_MM)}" height="{zahl(H * PX_PRO_MM)}" data-kachel="{name}">\n'
            f'<style>\n{css_aufgeloest()}</style>\n{hintergrund(feldklasse, bahnsteig)}\n{inhalt}\n</svg>\n')


def erzeugen():
    kacheln = {}
    for muster, zeichne, spiegelungen, gruppe, feldklasse in DEFINITIONEN:
        for sx, sy in spiegelungen:
            k = Kachel(bool(sx), bool(sy))
            meta = zeichne(k)
            name = muster.format(**{a: k.anschluss(a) for a in SPIEGEL_X})
            verbindungen = []
            for v in meta.pop("verbindungen"):
                eintrag = {"a": k.anschluss(v[0]), "b": k.anschluss(v[1])}
                if len(v) > 2:
                    eintrag["lage"] = v[2]
                verbindungen.append(eintrag)
            if name in VORBILD:
                meta["vorbild"] = VORBILD[name]
            if "titel" not in meta and name.split("_")[0] in TITEL:
                meta["titel"] = TITEL[name.split("_")[0]]
            meta.update(BAUFORM.get(name.split("_")[0], {}))
            kacheln[name] = {**meta, "gruppe": gruppe, "feld": feldklasse,
                             "verbindungen": verbindungen, "svg": "".join(k.teile)}

    svg_ordner = HIER / "svg"
    svg_ordner.mkdir(exist_ok=True)
    for alt in svg_ordner.glob("*.svg"):
        alt.unlink()
    for name, m in kacheln.items():
        (svg_ordner / f"{name}.svg").write_text(svg_datei(name, m["feld"], "\n".join(_zeilen(m["svg"]))),
                                                encoding="utf-8")
    for name, bahnsteig in BAHNSTEIG_BEISPIELE:
        m = kacheln[name]
        (svg_ordner / f"beispiel_{name}+bahnsteig-{bahnsteig}.svg").write_text(
            svg_datei(name, m["feld"], "\n".join(_zeilen(m["svg"])), bahnsteig), encoding="utf-8")

    (HIER / "stelltisch.css").write_text(CSS, encoding="utf-8")
    (HIER / "kacheln.json").write_text(
        json.dumps({"format": 2, "feld_mm": [B, H], "kacheln": kacheln}, ensure_ascii=False, indent=1),
        encoding="utf-8")
    _katalog_md(kacheln)
    print(f"{len(kacheln)} Kacheln erzeugt → {svg_ordner}")
    return kacheln


def _zeilen(svg):
    return svg.replace("><", ">\n<").splitlines()


def _katalog_md(kacheln):
    zeilen = ["# Kachelkatalog SpDrS60", "",
              "> Teil von → [Stellwerk](../../Stellwerk.md) · erzeugt von `erzeuge_kacheln.py` – nicht von Hand ändern", "",
              "Alle Kacheln im Ruhezustand. Zustände (Fahrstraße, besetzt, Weiche läuft …) zeigt der "
              "[Stelltisch](../Stelltisch.html) im Browser unter „Kachelkatalog“.", ""]
    gruppen = {}
    for name, m in kacheln.items():
        gruppen.setdefault(m["gruppe"], []).append(name)
    for gruppe, namen in gruppen.items():
        zeilen += [f"## {gruppe}", "", "| Kachel | Name | Verbindungen |", "|---|---|---|"]
        for name in namen:
            m = kacheln[name]
            verb = ", ".join(f'{v["a"]}–{v["b"] or "Ende"}' + (f' ({v["lage"]})' if "lage" in v else "")
                             for v in m["verbindungen"]) or "–"
            if m.get("vorbild") is False:
                verb += " · Modellbahn-Ergänzung"
            zeilen.append(f"| ![{name}\\|162](svg/{name}.svg) | `{name}` | {verb} |")
        zeilen.append("")
    zeilen += ["## Bahnsteig", "",
               "Kein eigenes Feld: die obere, untere oder beide Hälften eines beliebigen Feldes werden "
               "dunkler. Im Spurplan steht das am Feld als `\"bahnsteig\": \"oben\" | \"unten\" | \"beide\"`.", "",
               "| Beispiel | Feld | Bahnsteig |", "|---|---|---|"]
    for name, bahnsteig in BAHNSTEIG_BEISPIELE:
        datei = f"beispiel_{name}+bahnsteig-{bahnsteig}.svg"
        zeilen.append(f"| ![{name}\\|162](svg/{datei}) | `{name}` | {bahnsteig} |")
    zeilen.append("")
    (HIER / "Kachelkatalog.md").write_text("\n".join(zeilen), encoding="utf-8")


if __name__ == "__main__":
    erzeugen()
