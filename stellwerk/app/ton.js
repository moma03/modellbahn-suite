/* Stellwerk – Störungstöne: Wecker (Weichen, Melder W) und Hupe (Signale, Melder S), bis WUT oder HUT quittiert.
 * Die Klänge entstehen im Browser (Web Audio), es gibt keine Tondateien. Ein- und ausgeschaltet wird je Gerät. */
"use strict";

const Ton = (() => {
  const TAKT = 2000;          // ms: ein Durchgang Läuten oder Hupen samt Pause
  const HOECHSTENS = 60000;   // danach schweigt der Ton, der Melder blinkt weiter

  /**
   * Wann es läutet. spiele(was) spielt einen Durchgang, "W" oder "S"; stille() bricht ihn ab.
   * stand({W, S} | null, stumm): null = Zustand noch unbekannt; stumm = Verbindung weg, quittieren ginge gerade nicht.
   * Was beim ersten bekannten Stand schon gestört ist, läutet nicht: Neuladen soll niemanden erschrecken.
   */
  function waechter({spiele, stille, an = true, uhr = {jetzt: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: id => clearTimeout(id)}}) {
    const bis = {W: 0, S: 0};
    let vorher = null, stumm = false, takt = null, eigene = an;

    const faellig = () => eigene && !stumm ? ["W", "S"].filter(k => vorher?.[k] && uhr.jetzt() < bis[k]) : [];
    function weiter() {
      takt = null;
      const f = faellig();
      if (!f.length) return;
      f.forEach(spiele);
      takt = uhr.setTimeout(weiter, TAKT);
    }
    function pruefe() {
      if (!faellig().length) {
        if (takt !== null) { uhr.clearTimeout(takt); takt = null; stille(); }
      } else if (takt === null) weiter();
    }
    return {
      stand(neu, still = false) {
        stumm = still;
        let quittiert = false;
        if (neu) for (const k of ["W", "S"]) {
          if (neu[k] && vorher && !vorher[k]) bis[k] = uhr.jetzt() + HOECHSTENS;
          if (!neu[k]) { quittiert ||= bis[k] > 0; bis[k] = 0; }
        }
        vorher = neu ? {W: !!neu.W, S: !!neu.S} : null;
        if (quittiert && takt !== null) { uhr.clearTimeout(takt); takt = null; stille(); }     // einer ist aus, der andere beginnt neu
        pruefe();
      },
      setze(neu) { eigene = neu; pruefe(); },
    };
  }

  /** Die Klänge. Browser erlauben Ton erst nach dem ersten Tippen, darum weckt(). */
  function klang() {
    const Kontext = globalThis.AudioContext || globalThis.webkitAudioContext;
    let ctx = null, summe = null;
    function wecke() {
      if (!Kontext) return;
      ctx ??= new Kontext();
      if (ctx.state !== "running") ctx.resume().catch(() => {});
    }
    function ausgang() {
      if (!summe) { summe = ctx.createGain(); summe.gain.value = 0.35; summe.connect(ctx.destination); }
      return summe;
    }
    function stimme(form, hz, von, dauer, laut, ziel) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = form;
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, von);
      g.gain.linearRampToValueAtTime(laut, von + 0.004);
      if (form === "sine") g.gain.exponentialRampToValueAtTime(0.001, von + dauer);           // Glocke klingt aus
      else { g.gain.setValueAtTime(laut, von + dauer - 0.03); g.gain.linearRampToValueAtTime(0, von + dauer); }
      o.connect(g).connect(ziel);
      o.start(von);
      o.stop(von + dauer);
    }
    /** Klöppel auf einer Glockenschale: 16 Schläge in der Sekunde. */
    function wecker(t) {
      for (let i = 0; i < 16; i++) for (const [hz, laut] of [[1870, 0.4], [2790, 0.22], [4310, 0.1]]) stimme("sine", hz, t + i / 16, 0.22, laut, ausgang());
    }
    /** Tiefe Schnarrhupe, zweimal kurz. */
    function hupe(t) {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 1400;
      filter.connect(ausgang());
      for (const start of [0, 0.6]) for (const hz of [233, 294]) stimme("sawtooth", hz, t + start, 0.4, 0.4, filter);
    }
    return {
      wecke,
      spiele(was) {
        if (ctx?.state !== "running") return;
        (was === "W" ? wecker : hupe)(ctx.currentTime + 0.03);
      },
      stille() { summe?.disconnect(); summe = null; },
    };
  }

  return {waechter, klang, TAKT, HOECHSTENS};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Ton;
