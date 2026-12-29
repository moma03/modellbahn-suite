/* Stellwerk – Züge für den Probebetrieb: fahren über die Tischfelder, wie die Weichen liegen, halten vor Signalen
 * in Haltstellung und machen ihre Gleise besetzt. Das Stellwerk (stellwerk.js) merkt davon nur, was es im Vorbild
 * auch merkt: Feld besetzt, Feld frei. Rechnet in mm auf dem Tisch (ein Feld ist 54 mm lang).
 * erzeuge() ist reine Logik mit schritt(dt), zeichner() malt die Züge als SVG über den Plan. Braucht kern.js. */
"use strict";

const Zuege = (() => {
  const K = typeof module !== "undefined" && module.exports ? require("./kern.js") : Kern;
  const {NACHBAR, ANKERPUNKT, sl} = K;
  const FARBEN = ["#e8590c", "#1c7ed6", "#2b8a3e", "#ae3ec9", "#c92a2a", "#0b7285"];
  const LOK = 20, WAGEN = 18, LUECKE = 2;                // mm auf dem Tisch
  const FAHRT = 62, LANGSAM = 36, SICHT = 26;            // mm/s bei einfacher Zeit
  const ANFAHREN = 34, BREMSEN = 46;                     // mm/s²

  const laengeVon = wagen => LOK + wagen * (WAGEN + LUECKE);
  const zahlen = text => text.trim().split(/\s+/).map(p => p.split(",").map(Number));
  const gleich = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1;

  /** Weg durch ein Feld als Punktliste, vom Anschluss `ein` zum Anschluss `aus` (null: Gleis endet im Feld). */
  function linie(meta, ein, aus) {
    const mitte = [27, 17], von = ein ? ANKERPUNKT[ein] : null, nach = aus ? ANKERPUNKT[aus] : null;
    if (!von) return [ANKERPUNKT[meta.offen] || mitte, ...(gleich(ANKERPUNKT[meta.offen] || mitte, mitte) ? [] : [mitte]), nach];
    if (!nach) {
      const ende = ANKERPUNKT[meta.offen];              // Streckenanschluss: bis zum Tischrand, sonst kurz hinter die Mitte
      return ende ? [von, mitte, ende] : [von, [von[0] + (27 - von[0]) * 1.2, von[1] + (17 - von[1]) * 1.2]];
    }
    const baender = [...(meta.svg || "").matchAll(/<polyline class="band" points="([^"]+)"/g)].map(m => zahlen(m[1]));
    for (const b of baender) {                            // Bögen und Knicke genau so, wie sie gezeichnet sind
      if (b.length > 2 && gleich(b[0], von) && gleich(b.at(-1), nach)) return b;
      if (b.length > 2 && gleich(b[0], nach) && gleich(b.at(-1), von)) return b.slice().reverse();
    }
    if (von[0] + nach[0] === 54 && von[1] + nach[1] === 34) return [von, nach];
    for (const b of baender) {                            // Abzweig einer Weiche: er beginnt irgendwo auf dem Stammgleis
      const [p, q] = [b[0], b.at(-1)];
      if ((gleich(q, nach) || gleich(q, von)) && p[0] > 3 && p[0] < 51 && p[1] > 3 && p[1] < 31) return [von, p, nach];
    }
    return [von, mitte, nach];
  }

  const laenge = punkte => punkte.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - punkte[i][0], p[1] - punkte[i][1]), 0);

  /**
   * w: Stellwerk; zufall() → 0…1 (für Tests ersetzbar); log(text).
   * Ein Zug ist {nr, name, farbe, wagen, laenge, pfad, s, tempo, grund, …}: `pfad` sind die Felder unter und hinter ihm,
   * `s` der Ort der Spitze auf diesem Pfad.
   */
  function erzeuge(w, {zufall = Math.random, log = () => {}} = {}) {
    const zuege = [];
    let nr = 0, automatik = false, jetzt = 0;
    const feldVon = seg => w.felder.get(seg.key);
    const ende = zug => zug.pfad.at(-1);
    const gesamt = zug => zug.pfad.reduce((s, g) => s + g.len, 0);
    const abschnitt = (f, v, ein, aus, sprung = false) => {
      const punkte = linie(f.meta, ein, aus);
      return {key: sl(f.x, f.y), x: f.x, y: f.y, v, ein, aus, sprung, punkte, len: laenge(punkte)};
    };

    /** Das nächste Feld hinter `seg`: {seg} – oder {grund, weiche, lage}, wenn es dort nicht weitergeht. */
    function weiter(seg) {
      const f = feldVon(seg);
      if (!seg.aus) {
        const p = f.meta.art === "anschluss" ? w.partner(seg.key) : null;
        return p ? {seg: abschnitt(p, 0, null, p.meta.verbindungen[0].a, true)} : {grund: "Gleisende", ende: true};
      }
      const [dx, dy, ein] = NACHBAR[seg.aus], n = w.felder.get(sl(f.x + dx, f.y + dy));
      const wege = (n?.meta.verbindungen || []).map((v, i) => ({v: i, lage: v.lage, aus: v.a === ein ? v.b : v.a, da: v.a === ein || v.b === ein})).filter(x => x.da);
      if (!wege.length) return {grund: "Gleisende", ende: true};
      const lage = n.el?.lauf ? null : n.el?.lage, weg = wege.find(x => !x.lage || !n.el || x.lage === lage);
      if (!weg) return {grund: `${w.titel(n.el)} ${n.el.lauf ? "läuft um" : "liegt falsch"}`, weiche: n.el.lauf ? null : n.el, lage: wege[0].lage};
      return {seg: abschnitt(n, weg.v, ein, weg.aus || null)};
    }

    /** Signal in diesem Feld, das für die Fahrt nach `aus` gilt: wo der Zug davor hält und ob es Halt zeigt. */
    function signalIn(seg) {
      const f = feldVon(seg);
      if (!seg.aus || !w.haltsignal(f, seg.aus)) return null;
      const b = f.el.begriff, ersatz = f.el.ersatzBis > w.jetzt();
      return {el: f.el, bei: seg.len / 2, halt: b === "Hp0" && !ersatz, langsam: b === "Hp2" || b === "Sh1" || (ersatz && b === "Hp0")};
    }

    /** Felder unter dem Zug. */
    function felderUnter(zug) {
      const keys = new Map(), hinten = zug.s - zug.laenge;
      let a = 0;
      for (const g of zug.pfad) {
        if (a + g.len > hinten + 0.5 && a < zug.s - 0.01) keys.set(g.key, g.v);
        a += g.len;
      }
      return keys;
    }
    const stehtJemand = (seg, ohne) => zuege.find(z => z !== ohne && z.unter.has(seg.key) &&
      !(feldVon(seg).meta.art === "ueberfuehrung" && z.unter.get(seg.key) !== seg.v));

    /** Wie weit darf der Zug noch, und warum nicht weiter? Schaut ein paar Felder voraus. */
    function vorausschau(zug) {
      let seg = ende(zug), ab = zug.s - (gesamt(zug) - seg.len), weg = 0;
      for (let i = 0; i < 7; i++) {
        const sig = signalIn(seg);
        if (sig?.halt && sig.bei >= ab - 0.01 && !(zug.befehl === seg.key)) {
          return {d: weg + sig.bei - ab, grund: `hält vor ${w.titel(sig.el)}`, signal: seg.key, seg};
        }
        const rang = zug.strassen.find(fs => fs.art === "rangier" && w.felder.get(seg.key) === fs.ziel && fs.ziel.meta.art !== "signal");
        if (rang && seg.len / 2 >= ab - 0.01) return {d: weg + seg.len / 2 - ab, grund: `am Ziel ${w.titel(rang.ziel.el)}`, amZiel: true, seg};
        const n = weiter(seg), bis = weg + seg.len - ab;
        if (!n.seg) return {d: Math.max(0, bis - 2), grund: n.grund, ende: n.ende, weiche: n.weiche, lage: n.lage, seg};
        const vor = stehtJemand(n.seg, zug);
        if (vor || (i > 0 && zug.unter.has(n.seg.key))) return {d: Math.max(0, bis - 4), grund: `hält hinter ${(vor || zug).name}`, besetzt: true, seg};
        if (w.fremdeStrasse(n.seg.key, n.seg.v, zug.strassen)) {
          return {d: Math.max(0, bis - 4), grund: "wartet – das Gleis voraus liegt in einer anderen Fahrstraße", besetzt: true, seg};
        }
        weg = bis; seg = n.seg; ab = 0;
      }
      return {d: Infinity, grund: null};
    }

    /** Pfad hinter dem Zug abschneiden, Besetzt-Felder ans Stellwerk melden, fertige Fahrstraßen auflösen. */
    function melde(zug) {
      while (zug.pfad.length > 1 && zug.pfad[0].len < zug.s - zug.laenge - 1) { zug.s -= zug.pfad[0].len; zug.pfad.shift(); }
      const neu = felderUnter(zug), alt = zug.unter;
      if (neu.size === alt.size && [...neu.keys()].every(k => alt.has(k))) return;
      zug.unter = neu;
      const strassen = zug.strassen;
      for (const k of neu.keys()) if (!alt.has(k)) w.zugBelegt(k, strassen);
      for (const k of alt.keys()) if (!neu.has(k)) w.zugFrei(k, strassen);
      for (const fs of strassen) if (neu.has(sl(fs.ziel.x, fs.ziel.y))) fs.amZiel = true;
      zug.strassen = strassen.filter(fs => !w.zugAmZiel(fs));
      nachmelden();
    }
    /** Beim Auflösen gibt das Stellwerk Felder frei, auf denen vielleicht noch ein Zug steht. */
    const nachmelden = () => { for (const z of zuege) for (const k of z.unter.keys()) w.zugBelegt(k, []); };

    /** Alle Züge um dt Sekunden weiter. */
    function schritt(dt) {
      jetzt += dt;
      for (const zug of [...zuege]) bewege(zug, dt);
    }

    function bewege(zug, dt) {
      const v = vorausschau(zug), strom = w.Z.gleisspannung;
      const darf = Math.min(zug.grenze, Math.sqrt(2 * BREMSEN * Math.max(0, v.d)) + 0.5);
      if (!strom) zug.tempo = 0;
      else if (v.d < 0.3) { zug.tempo = 0; if (v.d > 0) { zug.s += v.d; melde(zug); } }
      else zug.tempo = zug.tempo > darf ? Math.max(darf, zug.tempo - 2 * BREMSEN * dt) : Math.min(darf, zug.tempo + ANFAHREN * dt);
      let ds = Math.min(zug.tempo * dt, v.d);
      zug.grund = !strom ? "steht – Gleisspannung aus" : zug.tempo > 0 ? "fährt" : v.grund;
      zug.wartet = zug.tempo > 0 ? 0 : zug.wartet + dt;
      while (ds > 0) {
        const seg = ende(zug), rest = gesamt(zug) - zug.s, ab = seg.len - rest, sig = signalIn(seg);
        if (sig && ab <= sig.bei + 0.01 && ab + Math.min(ds, rest) > sig.bei + 0.01) amSignal(zug, seg, sig);
        const hier = Math.min(ds, rest);
        zug.s += hier;
        ds -= hier;
        if (hier >= rest) {
          const n = weiter(seg);
          if (!n.seg) break;
          zug.pfad.push(n.seg);
          if (ds <= 0) ds = 0.01;                          // nie genau auf der Feldgrenze stehen bleiben
        }
        melde(zug);
      }
      if (automatik && strom && zug.tempo === 0) lenke(zug, v);
    }

    /** Die Zugspitze fährt am Signal vorbei: ab hier gilt seine Fahrstraße und seine Geschwindigkeit. */
    function amSignal(zug, seg, sig) {
      const fs = w.strasseAb(seg.key);
      if (fs && !zug.strassen.includes(fs)) zug.strassen.push(fs);
      zug.grenze = zug.befehl === seg.key ? SICHT : sig.langsam ? LANGSAM : FAHRT;
      zug.befehl = null;
    }

    // ---------------------------------------------------------- Aufstellen, Wenden, Wegnehmen
    /**
     * Einen Zug mit der Spitze in dieses Feld stellen. Er steht vor dem Signal des Feldes, sonst in der Feldmitte.
     * Passt er nicht hinter seine Spitze, wird er kürzer. Ergebnis: der Zug oder ein Text, warum es nicht geht.
     */
    function stelle(key, {aus = null, wagen = 2} = {}) {
      const f = w.felder.get(key), wege = f?.meta.verbindungen || [];
      if (!wege.length) return "Hier liegt kein Gleis";
      if (w.besetzt(key)) return "Das Gleis ist schon besetzt";
      const lage = f.el?.lage, i = Math.max(0, wege.findIndex(x => x.b && (!x.lage || x.lage === lage)));
      const enden = [wege[i].b, wege[i].a].filter(Boolean);
      if (!wege[i].b) return "Hier endet das Gleis – setze den Zug ein Feld weiter";
      const wunsch = aus || (f.meta.art === "signal" && f.meta.richtung !== "beide" ? f.meta.richtung : null);
      const ost = a => a.includes("O") ? 0 : a.includes("W") ? 2 : 1;
      enden.sort((a, b) => ost(a) - ost(b));
      if (wunsch && enden.includes(wunsch)) enden.sort((a, b) => (b === wunsch) - (a === wunsch));
      let bestes = null;
      for (const nach of enden) {
        const von = enden.find(e => e !== nach), kopf = abschnitt(f, i, von, nach), pfad = [kopf];
        let hinten = kopf.len / 2, rueck = {...kopf, ein: nach, aus: von};
        while (hinten < laengeVon(wagen)) {                 // rückwärts über freie Felder
          const n = weiter(rueck);
          if (!n.seg || n.seg.sprung || w.besetzt(n.seg.key) || w.fremdeStrasse(n.seg.key, n.seg.v, []) || pfad.some(g => g.key === n.seg.key)) break;
          rueck = n.seg;
          if (!rueck.aus) { hinten += rueck.len; pfad.unshift(wende(rueck)); break; }
          pfad.unshift(wende(rueck));
          hinten += rueck.len;
        }
        const passt = Math.min(wagen, Math.floor((hinten - LOK) / (WAGEN + LUECKE)));
        if (passt >= 0 && (!bestes || passt > bestes.passt || (nach === wunsch && passt >= 1))) bestes = {pfad, passt, hinten};
        if (bestes?.passt === wagen || (nach === wunsch && passt >= 1)) break;
      }
      if (!bestes) return "Hier ist zu wenig Platz für einen Zug";
      const zug = {nr: ++nr, name: `Zug ${nr}`, farbe: FARBEN[(nr - 1) % FARBEN.length], wagen: bestes.passt, laenge: laengeVon(bestes.passt),
                   pfad: bestes.pfad, s: bestes.hinten, tempo: 0, grenze: FAHRT, strassen: [], unter: new Map(), wartet: 0, befehl: null, grund: "", pause: 1.5};
      zuege.push(zug);
      melde(zug);
      log(`${zug.name} steht in Feld ${f.x + 1}/${f.y + 1}`);
      return zug;
    }

    /** Dasselbe Feldstück in Gegenrichtung. Hinter einem Schnitt springt der Zug dann an der anderen Seite. */
    const wende = g => ({...g, ein: g.aus, aus: g.ein, punkte: g.punkte.slice().reverse(), sprung: false});

    /** Fahrtrichtung wechseln: die Spitze ist jetzt hinten. Fahrstraßen, die der Zug schon befährt, lösen auf. */
    function wenden(zug) {
      while (zug.strassen.length) w.zugAmZiel(zug.strassen.pop(), true);
      const alt = zug.pfad, l = gesamt(zug);
      zug.pfad = alt.map(wende).reverse();
      alt.forEach((g, i) => { if (g.sprung) zug.pfad[alt.length - i].sprung = true; });   // der Sprung liegt jetzt vor dem anderen Feld
      zug.s = l - (zug.s - zug.laenge);
      let bis = 0;
      const n = zug.pfad.findIndex(g => (bis += g.len) >= zug.s - 0.01);
      if (n >= 0) zug.pfad.length = n + 1;
      Object.assign(zug, {tempo: 0, wartet: 0, befehl: null, grenze: LANGSAM});
      melde(zug);
      nachmelden();
      log(`${zug.name} wechselt die Fahrtrichtung`);
    }

    function entferne(zug) {
      const i = zuege.indexOf(zug);
      if (i < 0) return;
      zuege.splice(i, 1);
      for (const k of zug.unter.keys()) w.zugFrei(k, zug.strassen);
      for (const fs of zug.strassen) w.zugAmZiel(fs, true);
      nachmelden();
      log(`${zug.name} ist weg`);
    }

    // ---------------------------------------------------------- Automatik
    /** Der Automatik-Fahrdienstleiter für einen stehenden Zug: Fahrstraße einstellen, Weiche stellen oder wenden. */
    function lenke(zug, v) {
      if (zug.wartet < zug.pause) return;
      const naechstes = () => { zug.wartet = 0; zug.pause = 1 + zufall() * 1.5; };
      if (v.ende || v.amZiel) { wenden(zug); zug.pause = 1.5; return; }
      if (v.signal) {
        const el = w.felder.get(v.signal).el;
        if (w.istSelbstblock(el) || w.istZugdeckung(el)) return;     // kommt von selbst wieder auf Fahrt oder Kennlicht
        const fs = w.strasseAb(v.signal, true);
        if (fs) {                                          // die Weichen laufen noch, oder etwas fehlte: wiederholen, sonst zurücknehmen
          if (!fs.eingelaufen || fs.wartetSperre || fs.wartetBue) return;
          if (el.begriff === "Hp0") w.wiederhole(fs);
          if (el.begriff === "Hp0" && !fs.festgelegt && zug.wartet > 8) w.nimmZurueck(fs);
          return naechstes();
        }
        const ziele = w.ziele(v.signal), frei = ziele.filter(z => z.frei);
        if (frei.length) {
          const z = frei[Math.floor(zufall() * frei.length) % frei.length];
          w.fahrstrasse(v.signal, z.key, z.art);
          return naechstes();
        }
        if (!ziele.length) {                                // von diesem Signal führt keine Fahrstraße weg
          log(`${zug.name} fährt auf Befehl an ${w.titel(el)} vorbei – von dort gibt es keine Fahrstraße`);
          zug.befehl = v.signal;
          return;
        }
      } else if (v.weiche && w.stelleWeiche(v.weiche, v.lage)) return naechstes();
      zug.geduld ??= 3 + zufall() * 5;
      if (zug.wartet > zug.geduld) { zug.geduld = null; wenden(zug); }
    }

    /** Ein paar Züge vor Hauptsignale stellen – damit die Automatik gleich etwas zu tun hat. */
    function stelleAuf(anzahl = 2) {
      const plaetze = [...w.felder.values()].filter(f => f.meta.art === "signal" && w.haltsignal(f, f.meta.richtung) && f.meta.lagen === undefined);
      plaetze.sort((a, b) => w.ziele(sl(b.x, b.y)).length - w.ziele(sl(a.x, a.y)).length || zufall() - 0.5);
      let n = 0;
      for (const f of plaetze) {
        if (n >= anzahl) break;
        if (zuege.some(z => [...z.unter.keys()].some(k => Math.abs(+k.split(",")[0] - f.x) < 4 && +k.split(",")[1] === f.y))) continue;
        if (typeof stelle(sl(f.x, f.y), {wagen: 1 + Math.round(zufall() * 2)}) === "object") n++;
      }
      return n;
    }

    return {zuege, schritt, stelle, wenden, entferne, stelleAuf, vorausschau,
            setzeAutomatik(an) { automatik = an; for (const z of zuege) z.wartet = 0; },
            get automatik() { return automatik; }};
  }

  // ================================================================ Darstellung
  /** Punktliste zwischen zwei Stellen a…b auf dem Pfad, je Stück ohne Sprung eine Liste. */
  function strecke(pfad, a, b) {
    const stuecke = [];
    let ab = 0, liste = null;
    for (const g of pfad) {
      if (g.sprung) liste = null;
      let t = ab;
      for (let i = 1; i < g.punkte.length; i++) {
        const [x0, y0] = g.punkte[i - 1], [x1, y1] = g.punkte[i], l = Math.hypot(x1 - x0, y1 - y0);
        const von = Math.max(a, t), bis = Math.min(b, t + l);
        if (bis > von) {
          const p = q => [g.x * 54 + x0 + (x1 - x0) * (q - t) / l, g.y * 34 + y0 + (y1 - y0) * (q - t) / l];
          if (!liste) stuecke.push(liste = [p(von)]);
          liste.push(p(bis));
        }
        t += l;
      }
      ab += g.len;
    }
    return stuecke;
  }
  const alsPfad = stuecke => stuecke.map(l => "M" + l.map(p => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join("L")).join("");

  /** Malt die Züge in eine eigene Gruppe über dem Plan; Tasten darunter bleiben bedienbar. */
  function zeichner(svg, sim) {
    const NS = "http://www.w3.org/2000/svg", gruppe = document.createElementNS(NS, "g"), bilder = new Map();
    gruppe.setAttribute("class", "zuege");
    svg.appendChild(gruppe);
    const neu = (g, klasse) => { const p = document.createElementNS(NS, "path"); p.setAttribute("class", klasse); g.appendChild(p); return p; };
    return {
      zeichne() {
        for (const [zug, b] of bilder) if (!sim.zuege.includes(zug)) { b.g.remove(); bilder.delete(zug); }
        for (const zug of sim.zuege) {
          let b = bilder.get(zug);
          if (!b) {
            const g = document.createElementNS(NS, "g");
            g.style.setProperty("--zug", zug.farbe);
            gruppe.appendChild(g);
            bilder.set(zug, b = {g, teile: Array.from({length: zug.wagen + 1}, (_, i) => ({rand: neu(g, "zug-rand"), kasten: neu(g, i ? "zug-wagen" : "zug-lok"), dach: neu(g, "zug-dach")})),
                                 licht: neu(g, "zug-licht")});
          }
          if (b.s === zug.s && b.pfad === zug.pfad && b.n === zug.pfad.length) continue;
          Object.assign(b, {s: zug.s, pfad: zug.pfad, n: zug.pfad.length});
          let vorn = zug.s;
          b.teile.forEach((t, i) => {
            const l = i ? WAGEN : LOK, d = alsPfad(strecke(zug.pfad, vorn - l, vorn));
            t.rand.setAttribute("d", d);
            t.kasten.setAttribute("d", d);
            t.dach.setAttribute("d", alsPfad(strecke(zug.pfad, vorn - l + 3, vorn - (i ? 3 : 7))));
            vorn -= l + LUECKE;
          });
          b.licht.setAttribute("d", alsPfad(strecke(zug.pfad, zug.s - 2.4, zug.s - 0.6)));
        }
      },
      weg() { gruppe.remove(); },
    };
  }

  return {erzeuge, zeichner, linie, strecke, laengeVon};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Zuege;
