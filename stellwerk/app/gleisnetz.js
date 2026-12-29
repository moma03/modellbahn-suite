/* Gleisnetz – Wege über die Tischfelder: Fahrwegsuche, Gleis voraus, Flankenschutzsuche, Durchrutschweg.
 *
 *  Liest nur (Kacheln, Weichenlagen, Signalbegriffe) und ändert nichts. Das Stellwerk (stellwerk.js) entscheidet, was es mit
 *  einem Weg macht. Ein Weg ist eine Liste [{key: "x,y", v: Verbindung der Kachel, aus: Anschluss, lage}]. Braucht kern.js. */
"use strict";

const Gleisnetz = (() => {
  const K = typeof Kern !== "undefined" ? Kern : require("./kern.js");
  const {NACHBAR, sl} = K;

  // ---------------------------------------------------------------- Signalarten
  const nurVorsignal = meta => /^vr/.test(meta.signal || "");
  const istSperrsignal = meta => /^ls/.test(meta.signal || "");
  const istHauptsignal = meta => meta.art === "signal" && !nurVorsignal(meta) && !istSperrsignal(meta);
  /** Selbsttätige Signale: nach der Kachel oder der Angabe im Plan. */
  const istSelbstblock = e => e?.cfg.selbstblock ?? e?.feld.meta.signal === "sb";
  const istZugdeckung = e => e?.cfg.zugdeckung ?? e?.feld.meta.signal === "zds";
  /** Handweiche mit Schlüssel. */
  const istSchluesselweiche = e => e?.cfg.schluessel ?? e?.feld.meta.ausfuehrung === "schluessel";
  /** Gilt das Signal für eine Fahrt, die das Feld nach `aus` verlässt? */
  const giltInRichtung = (n, aus) => n.meta.richtung === "beide" || n.meta.richtung === aus;
  /** Wohin das Signal zeigt; zweiseitige Signale zeigen dorthin, wohin die letzte Fahrstraße führte. */
  const fahrtrichtung = e => e.feld.meta.richtung !== "beide" ? e.feld.meta.richtung : e.richtungAktiv || e.feld.meta.verbindungen[0].b;
  /** Fährt der Zug in dieser Lage über einen abzweigenden Strang? Ohne Angabe aus dem Gleisplan entscheidet die Kachel. */
  const istLangsam = (f, lage) => f.el?.cfg.langsam ? f.el.cfg.langsam.includes(lage) : lage !== "gerade" && lage !== "ab";
  /** Wo die Weiche liegt oder gleich liegen wird. */
  const sollLage = e => e.lauf || e.lage;
  const schluessel = f => sl(f.x, f.y);

  /** felder: Map "x,y" → Feld mit meta, el (Element) – wie im Stellwerk. */
  function erzeuge(felder) {
    const partnerVon = {};                  // Streckenanschlüsse eines Schnitts finden sich
    for (const f of felder.values()) {
      if (f.meta.art !== "anschluss" || !f.el?.cfg.schnitt) continue;
      for (const g of felder.values()) {
        if (g !== f && g.meta.art === "anschluss" && g.el?.cfg.schnitt === f.el.cfg.schnitt) partnerVon[sl(f.x, f.y)] = g;
      }
    }

    // ---------------------------------------------------------------- Regelgleis und Gegengleis
    const VEKTOR = Object.fromEntries(Object.entries(NACHBAR).map(([p, [dx, dy]]) => [p, [dx, dy]]));
    /**
     * Streckenenden: verlässt der Zug hier den Tisch auf dem Regelgleis? Zwei Enden nebeneinander, die gleich hinausführen, sind
     * eine zweigleisige Strecke im Rechtsverkehr. Einzelne Enden und Gruppen ab drei bleiben offen (kein Eintrag).
     */
    const regelHinaus = new Map();
    {
      const enden = [...felder.values()].filter(f => f.meta.art === "anschluss" || f.meta.ende)
        .map(f => ({f, key: schluessel(f), raus: NACHBAR[f.meta.verbindungen[0].a][2]}));
      const nah = (p, q) => p !== q && p.raus === q.raus && Math.max(Math.abs(p.f.x - q.f.x), Math.abs(p.f.y - q.f.y)) <= 2;
      for (const p of enden) {
        const neben = enden.filter(q => nah(p, q));
        if (neben.length !== 1 || enden.filter(q => nah(neben[0], q)).length !== 1) continue;
        const [hx, hy] = VEKTOR[p.raus], q = neben[0], rechts = (q.f.x - p.f.x) * -hy + (q.f.y - p.f.y) * hx;
        if (rechts) regelHinaus.set(p.key, rechts < 0);        // liegt das andere Gleis links, ist dieses das rechte
      }
      // Ein Schnitt ist ein und dasselbe Gleis: was an einem Ende hinausführt, kommt am anderen herein
      for (const {key} of enden) {
        const p = partnerVon[key] && schluessel(partnerVon[key]);
        if (p && !regelHinaus.has(key) && regelHinaus.has(p)) regelHinaus.set(key, !regelHinaus.get(p));
      }
    }

    // Im Editor je Streckenende eingetragen: das geht jeder Annahme vor. Am anderen Ende eines Schnitts gilt es umgekehrt.
    const eingetragen = new Map(), UMGEKEHRT = {regel: "gegen", gegen: "regel", eingleisig: "eingleisig"};
    for (const f of felder.values()) if (UMGEKEHRT[f.el?.cfg.streckengleis]) eingetragen.set(schluessel(f), f.el.cfg.streckengleis);
    for (const [key, art] of [...eingetragen]) {
      const p = partnerVon[key] && schluessel(partnerVon[key]);
      if (p && !eingetragen.has(p)) eingetragen.set(p, UMGEKEHRT[art]);
    }

    /**
     * "regel", "gegen", "eingleisig" oder null (sagt nichts). aus: wohin der Zug das Feld verlässt; an einem Streckenende
     * "hinaus" oder "herein". Richtungspfeile gelten vor der Annahme aus den Streckenenden.
     */
    function streckenart(key, aus) {
      const f = felder.get(key), pfeil = /^pfeil-(ab|zu|eingleisig)[^_]*_([A-Z]+)-([A-Z]+)$/.exec(f?.k || "");
      if (pfeil) return pfeil[1] === "eingleisig" ? "eingleisig" : aus === (pfeil[1] === "ab" ? pfeil[2] : pfeil[3]) ? "regel" : "gegen";
      if (eingetragen.has(key) && (aus === "hinaus" || aus === "herein")) return aus === "hinaus" ? eingetragen.get(key) : UMGEKEHRT[eingetragen.get(key)];
      if (!regelHinaus.has(key) || (aus !== "hinaus" && aus !== "herein")) return null;
      return regelHinaus.get(key) === (aus === "hinaus") ? "regel" : "gegen";
    }

    /** Führt der Weg auf das Gegengleis einer Strecke? Endet er schon vorher ohne Hauptsignal, zählt das Gleis dahinter mit. */
    function gegengleis(weg) {
      const letzt = weg.at(-1), z = felder.get(letzt.key);
      const dahinter = letzt.aus && !istHauptsignal(z.meta) ? gleisVoraus(z, letzt.aus).schritte : [];
      for (const s of [...weg.slice(1), ...dahinter]) {
        const f = felder.get(s.key), art = streckenart(s.key, f.meta.art === "anschluss" || f.meta.ende ? "hinaus" : s.aus);
        if (art) return art === "gegen";
        if (f.meta.art === "anschluss" || f.meta.ende) return false;       // Strecke erreicht, aber unklar welche
      }
      return false;
    }

    /** Zu welchem Hauptsignal ein Zusatzanzeiger gehört: im Feld davor stehend das nächste, sonst das letzte, an dem der Zug vorbeikam. */
    function signalZuAnzeiger(f) {
      const r = f.meta.richtung, [dx, dy] = NACHBAR[r], vor = felder.get(sl(f.x + dx, f.y + dy));
      const passt = n => n?.el && istHauptsignal(n.meta) && giltInRichtung(n, r);
      if (passt(vor)) return vor.el;
      let x = f, port = NACHBAR[r][2];                    // zurück, höchstens bis zur ersten Weiche
      for (let i = 0; i < 12; i++) {
        const [ax, ay, ein] = NACHBAR[port], n = felder.get(sl(x.x + ax, x.y + ay));
        const v = n?.meta.verbindungen?.find(w => w.a === ein || w.b === ein);
        if (!v || n.meta.lagen || n.meta.art === "anschluss") return null;
        if (n.el && istHauptsignal(n.meta) && giltInRichtung(n, ein)) return n.el;
        x = n; port = v.a === ein ? v.b : v.a;
        if (!port) return null;
      }
      return null;
    }

    /** Dem Gleis ab Feld f nach `aus` folgen, über die Weichen so, wie sie liegen: {keys, schritte, signal} bis vor das nächste Hauptsignal der Richtung (null: Gleisende). */
    function gleisVoraus(f, aus) {
      const keys = [], schritte = [], gesehen = new Set();
      const merke = (k, a) => { keys.push(k); schritte.push({key: k, aus: a}); };
      let key = schluessel(f);
      while (aus && !gesehen.has(key + aus)) {
        gesehen.add(key + aus);
        const g = felder.get(key), [dx, dy, ein] = NACHBAR[aus];
        const nk = sl(g.x + dx, g.y + dy), n = felder.get(nk);
        if (!n) break;
        if (n.meta.art === "anschluss" && partnerVon[nk]) {
          const p = partnerVon[nk];
          key = schluessel(p); aus = p.meta.verbindungen[0].a;
          merke(nk, null);
          merke(key, aus);
          continue;
        }
        const wege = [];
        for (const w of n.meta.verbindungen) {
          if (w.a === ein && w.b) wege.push({aus: w.b, lage: w.lage});
          else if (w.b === ein) wege.push({aus: w.a, lage: w.lage});
        }
        const weg = wege.find(w => !w.lage || !n.el?.lage || w.lage === n.el.lage) || wege[0];
        if (weg && n.el && istHauptsignal(n.meta) && giltInRichtung(n, weg.aus)) return {keys, schritte, signal: n.el};
        if (weg || (n.meta.verbindungen || []).some(w => w.a === ein)) merke(nk, weg?.aus ?? null);
        if (!weg) break;
        key = nk; aus = weg.aus;
      }
      return {keys, schritte, signal: null};
    }

    function rang(n, k) {
      if (!k.lage) return 0;
      if (n.el && n.el.lage === k.lage) return 0;
      return k.lage === "gerade" || k.lage === "ab" ? 1 : 2;
    }

    /** Breitensuche über die Kachelverbindungen; Streckenanschlüsse springen zum Partner. nurLage: gegen die Spitze nur so, wie die Weiche liegt (Umfahrweg). */
    function suche(sf, zf, richtung = sf.meta.richtung, art = null, hinderer = [], nurLage = false) {
      const zielKey = schluessel(zf);
      const schlange = [[{key: schluessel(sf), v: 0, aus: richtung, lage: null}]];
      const gesehen = new Set();
      while (schlange.length) {
        const pfad = schlange.shift(), letzt = pfad.at(-1), f = felder.get(letzt.key);
        const [dx, dy, ein] = NACHBAR[letzt.aus];
        const nk = sl(f.x + dx, f.y + dy), n = felder.get(nk);
        if (!n || gesehen.has(nk + "|" + ein)) continue;
        gesehen.add(nk + "|" + ein);
        if (n.meta.art === "anschluss" && nk === zielKey && n.meta.verbindungen.some(v => v.a === ein)) {
          return [...pfad, {key: nk, v: 0, aus: null, lage: null}];
        }
        if (n.meta.art === "anschluss" && partnerVon[nk]) {
          const p = partnerVon[nk], pk = schluessel(p);
          if (pfad.some(s => s.key === pk)) continue;
          schlange.push([...pfad, {key: nk, v: 0, aus: null, lage: null},
                         {key: pk, v: 0, aus: p.meta.verbindungen[0].a, lage: null}]);
          continue;
        }
        let kandidaten = [];
        n.meta.verbindungen.forEach((v, i) => {
          if (v.a === ein && v.b) kandidaten.push({v: i, aus: v.b, lage: v.lage});
          else if (v.b === ein) kandidaten.push({v: i, aus: v.a, lage: v.lage});
          else if (v.a === ein && !v.b && nk === zielKey) kandidaten.push({v: i, aus: null, lage: v.lage});
        });
        if (nurLage && kandidaten.length > 1 && n.el?.lage) kandidaten = kandidaten.filter(k => !k.lage || k.lage === sollLage(n.el));
        kandidaten.sort((p, q) => rang(n, p) - rang(n, q));
        for (const k of kandidaten) {
          const seg = {key: nk, v: k.v, aus: k.aus, lage: k.lage || null};
          if (nk === zielKey) {
            if (n.meta.art !== "signal" || k.aus === n.meta.richtung || n.meta.richtung === "beide") return [...pfad, seg];
            continue;
          }
          // Eine Fahrstraße endet am nächsten Hauptsignal; ein Zugdeckungssignal mit Kennlicht zählt nicht
          if (art && k.aus && sperrtDurchfahrt(n, k.aus, art)) {
            if (!hinderer.includes(n)) hinderer.push(n);
            continue;
          }
          if (k.aus && !pfad.some(s => s.key === nk)) schlange.push([...pfad, seg]);
        }
      }
      return null;
    }

    /** Hält ein Signal unterwegs die Fahrstraße auf? Jedes Hauptsignal; Sperrsignale zeigen unterwegs Sh 1 (Überdrücken). */
    function sperrtDurchfahrt(n, aus, art) {
      if (n.meta.art !== "signal" || nurVorsignal(n.meta) || !giltInRichtung(n, aus)) return false;
      return istHauptsignal(n.meta) && !(istZugdeckung(n.el) && n.el.begriff === "Kl");
    }

    /** Sperrsignale in Fahrtrichtung innerhalb der Fahrstraße: sie zeigen Sh 1, solange die Fahrstraße dort liegt. */
    function zwischensignale(weg) {
      return weg.slice(1, -1).filter(s => {
        const n = felder.get(s.key);
        return n?.el && n.meta.art === "signal" && istSperrsignal(n.meta) && giltInRichtung(n, s.aus);
      });
    }

    /**
     * Von einem Feld der Fahrstraße aus einem Anschluss folgen, den sie nicht benutzt: über Gleise, bis eine Weiche oder
     * Gleissperre kommt, die so liegen kann, dass dieser Weg nicht zu ihr führt (Weichenschutz: e, lage), oder ein Signal,
     * das zur Fahrstraße hin gilt (Lichtschutz: signal). `schutz`: die Felder dazwischen, sie müssen frei sein.
     * Kommt man an den Weichenanfang oder ans Gleisende, gibt es keinen Schutz (null) – Fernschutz sucht das Stellwerk nicht.
     */
    function flankeVon(f, port, aufWeg) {
      let x = f;
      const keys = [], mit = (z, k) => ({...z, key: k, schutz: keys.map(key => ({key, hinter: k}))});
      for (let i = 0; i < 16; i++) {
        const [dx, dy, ein] = NACHBAR[port];
        const k = sl(x.x + dx, x.y + dy), m = felder.get(k);
        if (!m || aufWeg.has(k) || m.meta.art === "anschluss") return null;
        const vs = (m.meta.verbindungen || []).filter(v => v.a === ein || v.b === ein);
        if (!vs.length) return null;
        if (m.el && m.meta.lagen && vs.some(v => v.lage)) {
          const weg = m.meta.lagen.filter(l => !vs.some(v => !v.lage || v.lage === l));
          return weg.length ? mit({e: m.el, lage: weg.includes(sollLage(m.el)) ? sollLage(m.el) : weg[0]}, k) : null;
        }
        if (m.meta.art === "signal" && m.el && !nurVorsignal(m.meta) && giltInRichtung(m, ein)) {
          return istSelbstblock(m.el) || istZugdeckung(m.el) ? null : mit({signal: m.el}, k);
        }
        const v = vs[0], weiter = v.a === ein ? v.b : v.a;
        if (!weiter) return null;
        keys.push(k);
        x = m; port = weiter;
      }
      return null;
    }

    /** Alle Flankenschutzeinrichtungen eines Wegs: [{seg, key, schutz, e, lage} | {seg, key, schutz, signal}]; `auch`: Felder, die mit dazugehören. */
    function flankenSuche(weg, auch = []) {
      const aufWeg = new Set([...weg, ...auch].map(s => s.key)), liste = [];
      for (const s of weg) {
        const n = felder.get(s.key), vs = n.meta.verbindungen || [];
        if (!vs.length || n.meta.art === "ueberfuehrung" || n.meta.art === "anschluss") continue;
        const v = vs[s.v] || {}, frei = new Set(vs.flatMap(w => [w.a, w.b]).filter(Boolean));
        frei.delete(v.a); frei.delete(v.b);
        for (const p of frei) {
          const z = flankeVon(n, p, aufWeg);
          if (z && !liste.some(l => (l.e || l.signal) === (z.e || z.signal))) liste.push({seg: s, ...z});
        }
      }
      return liste;
    }

    /** Der Weg hinter dem Zielsignal: über die schon eingestellte `ausfahrt`, sonst geradeaus, höchstens bis zum nächsten Hauptsignal. */
    function durchrutschweg(zf, weg, ausfahrt = null) {
      const anzahl = zf.meta.art === "signal" ? Number(zf.el?.cfg.durchrutschweg) || 0 : 0;
      let aus = weg.at(-1).aus;
      if (!anzahl || !aus) return [];
      if (ausfahrt) return ausfahrt.weg.slice(1, 1 + anzahl).map(({key, v, aus: a, lage}) => ({key, v, aus: a, lage}));
      const liste = [];
      let key = schluessel(zf);
      while (aus && liste.length < anzahl) {
        const f = felder.get(key), [dx, dy, ein] = NACHBAR[aus], nk = sl(f.x + dx, f.y + dy), n = felder.get(nk);
        if (!n || n.meta.art === "anschluss" || liste.some(s => s.key === nk)) break;
        const wege = n.meta.verbindungen.map((v, i) => ({v: i, lage: v.lage || null, aus: v.a === ein ? v.b || null : v.a, da: v.a === ein || v.b === ein})).filter(w => w.da);
        const w = wege.find(x => !x.lage || x.lage === "gerade" || x.lage === "ab") || wege[0];
        if (!w || (w.aus && n.el && istHauptsignal(n.meta) && giltInRichtung(n, w.aus))) break;
        liste.push({key: nk, v: w.v, aus: w.aus, lage: w.lage});
        key = nk; aus = w.aus;
      }
      return liste;
    }

    return {gleisVoraus, streckenart, gegengleis, signalZuAnzeiger, suche, zwischensignale, flankenSuche, durchrutschweg, partner: key => partnerVon[key] || null};
  }

  return {erzeuge, nurVorsignal, istSperrsignal, istHauptsignal, istSelbstblock, istZugdeckung, istSchluesselweiche, giltInRichtung, fahrtrichtung, istLangsam, sollLage, schluessel};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Gleisnetz;
