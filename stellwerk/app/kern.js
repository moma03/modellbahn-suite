/* Stellwerk – gemeinsame Bausteine für Stelltisch und Editor (Browser).
 * Ein Tischfeld ist 54 × 34 Einheiten (= mm) groß; Raster-Koordinaten sind ganze Felder. */
"use strict";

const Kern = (() => {
  const FB = 54, FH = 34;
  /** Nachbarfeld je Anschluss: [dx, dy, Anschluss, über den man dort eintritt]. */
  const NACHBAR = {W: [-1, 0, "O"], O: [1, 0, "W"], NW: [-1, -1, "SO"], NO: [1, -1, "SW"],
                   SW: [-1, 1, "NO"], SO: [1, 1, "NW"], N: [0, -1, "S"], S: [0, 1, "N"]};
  /** Lage eines Anschlusses im Feld, in mm. */
  const ANKERPUNKT = {W: [0, 17], O: [54, 17], NW: [0, 0], NO: [54, 0], SW: [0, 34], SO: [54, 34], N: [27, 0], S: [27, 34]};
  const LICHT = ["gelb", "weiss", "rot", "gruen", "blau", "blink"];

  const sl = (x, y) => x + "," + y;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
  const hatV = (el, i) => (" " + (el.dataset.v || "") + " ").includes(" " + i + " ");
  const hex = (v, n) => v.toString(16).toUpperCase().padStart(n, "0");

  /** Aufgedruckter Richtungspfeil: richtung W, O oder WO, lage oben, mitte oder unten. */
  function pfeilSvg(p) {
    if (!p?.richtung) return "";
    const y = {oben: 8.5, mitte: 17, unten: 25.5}[p.lage] ?? 8.5;
    const links = p.richtung.includes("W"), rechts = p.richtung.includes("O");
    const x0 = links ? 19 : 13, x1 = rechts ? 35 : 41;
    let d = `M${x0} ${y - 0.8}H${x1}V${y + 0.8}H${x0}Z`;
    if (rechts) d += `M35 ${y - 3}L42 ${y}L35 ${y + 3}Z`;
    if (links) d += `M19 ${y - 3}L12 ${y}L19 ${y + 3}Z`;
    return `<path class="pfeil-marke" d="${d}"/>`;
  }

  /** Feldhintergrund: Fläche, optional Bahnsteighälften und Pfeil, dann die Kanten. */
  function hintergrund(x, y, klasse, bahnsteig, pfeil) {
    let s = `<g transform="translate(${x * FB} ${y * FH})"><rect class="${klasse}" width="54" height="34"/>`;
    if (bahnsteig === "oben" || bahnsteig === "beide") s += `<rect class="bahnsteig" width="54" height="17"/>`;
    if (bahnsteig === "unten" || bahnsteig === "beide") s += `<rect class="bahnsteig" y="17" width="54" height="17"/>`;
    if (bahnsteig === "links") s += `<rect class="bahnsteig" width="27" height="34"/>`;
    if (bahnsteig === "rechts") s += `<rect class="bahnsteig" x="27" width="27" height="34"/>`;
    return s + pfeilSvg(pfeil) + `<polyline class="kante-licht" points="0.25,34 0.25,0.25 54,0.25"/>` +
      `<polyline class="kante-schatten" points="0,33.75 53.75,33.75 53.75,0"/></g>`;
  }

  /** Feldfarben, die man im Editor wählen kann; die Klassen dazu (gtf-…) stehen im Kachel-CSS. */
  const FELDFARBEN = {hellgrau: "Hellgrau", dunkelgrau: "Dunkelgrau", beige: "Beige", gelb: "Gelb", rot: "Rot", braun: "Braun",
                      blau: "Blau", gruen: "Grün", dunkelgruen: "Dunkelgrün"};
  /** CSS-Klasse der Feldfläche: die gewählte Farbe, sonst die der Kachel. */
  const feldKlasse = (farbe, meta) => FELDFARBEN[farbe] ? `feld gtf-${farbe}` : meta?.feld || "feld";

  /** Text einer Beschriftung in Zeilen: echte Zeilenumbrüche oder „\n“ wie getippt, höchstens fünf. */
  const textZeilen = text => String(text ?? "").replace(/\\n/g, "\n").split("\n").slice(0, 5);

  /** Schild einer Beschriftung: mehrzeilig, auf Wunsch über `breite` Felder nach rechts. */
  function beschriftungSvg(text, breite = 1) {
    const zeilen = textZeilen(text), n = zeilen.length, h = Math.max(11.2, n * 5.6 + 2.4);
    let s = `<rect class="schild" x="4" y="${FH / 2 - h / 2}" width="${breite * FB - 8}" height="${h}" rx="0.5"/>`;
    zeilen.forEach((z, i) => {
      s += `<text class="schrift-gross" x="${breite * FB / 2}" y="${FH / 2 + (i - (n - 1) / 2) * 5.6}">${esc(z)}</text>`;
    });
    return s;
  }

  /**
   * Felder eines Spurplans lesen; `bis` wiederholt ein Feld nach rechts, `breite` streckt eine Beschriftung.
   * `kante` nennt die Verbindung der Topologie, die ein Gleisfeld zeichnet (`kanten`: zwei an einer Kreuzung).
   */
  function felderLesen(plan, kacheln, warnen = console.warn) {
    const felder = new Map();
    for (const f of plan.felder || []) {
      for (let x = f.x; x <= (f.bis ?? f.x); x++) {
        const meta = kacheln[f.k];
        if (!meta) { warnen(`Unbekannte Kachel ${f.k}`); continue; }
        const breite = f.k === "beschriftung" ? Math.max(1, f.breite || 1) : 1;
        felder.set(sl(x, f.y), {x, y: f.y, k: f.k, meta: f.k === "beschriftung" ? {...meta, svg: beschriftungSvg(f.text, breite)} : meta,
                                id: f.id || null, text: f.text || null, breite, bahnsteig: f.bahnsteig || null, pfeil: f.pfeil || null,
                                kante: f.kante || null, kanten: f.kanten || null, farbe: f.farbe || null, imPlan: !!f.imPlan});
        for (let i = 1; i < breite; i++) {          // vom Schild verdeckte Felder bleiben leer
          if (!felder.has(sl(x + i, f.y))) felder.set(sl(x + i, f.y), {x: x + i, y: f.y, k: "leer", meta: kacheln.leer, id: null, text: null, breite: 1, bahnsteig: null, pfeil: null});
        }
      }
    }
    return felder;
  }

  /** SVG-Text für ein Feld mit Inhalt (ohne Hintergrund). */
  function feldInhalt(x, y, meta, extra = "") {
    return `<g class="k" data-sl="${sl(x, y)}" transform="translate(${x * FB} ${y * FH})"${extra}>${meta.svg}</g>`;
  }

  /** Bildschirmpunkt → SVG-Koordinaten. */
  function svgPunkt(svg, ev) {
    const p = svg.createSVGPoint();
    p.x = ev.clientX;
    p.y = ev.clientY;
    return p.matrixTransform(svg.getScreenCTM().inverse());
  }

  /** Fangbereich einer Taste in Bildschirm-px bei `mass` px je Einheit: fingerbreit, aber nie über ein halbes Feld hinaus. */
  const tastenRadius = mass => Math.min(Math.max(28, 14 * mass), FB / 2 * mass);

  /** Der nächste Punkt {x, y, …} höchstens `radius` von (x, y) entfernt, sonst null. */
  function naechste(punkte, x, y, radius) {
    let best = null, d = radius;
    for (const p of punkte) {
      const e = Math.hypot(p.x - x, p.y - y);
      if (e <= d) { best = p; d = e; }
    }
    return best;
  }

  return {FB, FH, NACHBAR, ANKERPUNKT, LICHT, sl, esc, hatV, hex, hintergrund, felderLesen, feldInhalt, svgPunkt,
          beschriftungSvg, textZeilen, pfeilSvg, FELDFARBEN, feldKlasse, tastenRadius, naechste};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Kern;
