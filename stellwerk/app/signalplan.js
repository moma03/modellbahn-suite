/* Signalplan – sieht einen Spurplan durch: Wo fehlt ein Signal, welches ist entbehrlich, wo gilt ein Tempo?
 *
 *  Liest nur, ohne DOM. Die Regeln (Gegengleis, abzweigende Weichen) stehen in gleisnetz.js, das Stellwerk benutzt dieselben.
 *  Ergebnis sind Vorschläge, keine Fehler: Eine Modellbahn darf weniger Signale haben als das Vorbild. */
"use strict";

const Signalplan = (() => {
  const K = typeof Kern !== "undefined" ? Kern : require("./kern.js");
  const G = typeof Gleisnetz !== "undefined" ? Gleisnetz : require("./gleisnetz.js");
  const {NACHBAR} = K;
  /** Hier können sich Züge treffen: davor braucht es Deckung. */
  const GEFAHR = new Set(["weiche", "dreiweg", "dkw", "ekw", "kreuzung"]);
  const HOECHSTENS = 400;                    // Wege je Signal: genug für jeden Bahnhof, begrenzt für verknotete Pläne

  /** Tempo über den abzweigenden Strang: Hp 2 heißt 40 km/h, schlanke Weichen (ab 900 mm Radius) erlauben 60. */
  function tempo(cfg) {
    const r = /R\s*\d*\s*=\s*([\d.,]+)\s*mm/.exec(cfg?.quelle?.name || "");
    return r && parseFloat(r[1].replace(",", ".")) >= 900 ? 60 : 40;
  }
  const ART = {weiche: "Weiche", dreiweg: "Weiche", dkw: "DKW", ekw: "EKW", kreuzung: "Kreuzung", anschluss: "Strecke", signal: "Signal", prellbock: "Gleis", ziel: "Ziel"};
  const liste = namen => { const n = [...new Set(namen)]; return n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} und ${n.at(-1)}`; };

  /** → {fehlt, dazu, weg, tempo}: je eine Liste von {text, id, key}. id: Element, key: Feld "x,y", kante: Verbindung im Gleisplan. */
  function untersuche(plan, kacheln) {
    const felder = K.felderLesen(plan, kacheln, () => {});
    for (const f of felder.values()) f.el = f.id && plan.elemente?.[f.id] ? {id: f.id, cfg: plan.elemente[f.id], feld: f, lage: null} : null;
    const netz = G.erzeuge(felder), aus = {fehlt: [], dazu: [], weg: [], tempo: []};
    const nenne = f => `${ART[f.meta.art] || "Feld"} ${f.el?.cfg.name || `${f.x + 1}/${f.y + 1}`}`;
    const melde = (art, f, text) => aus[art].push({text, id: f.id, key: G.schluessel(f), kante: f.kante});
    const haupt = f => f.el && G.istHauptsignal(f.meta);
    const sperr = f => f.el && f.meta.art === "signal" && G.istSperrsignal(f.meta);
    const istEnde = f => f.meta.art === "anschluss" || !!f.meta.ende;

    /** Ein Feld weiter: {f, ein, wege: [{aus, lage}], ende}. An einem Schnitt geht es am anderen Ende weiter (`ueber`: das verlassene Ende). */
    function weiter(f, port) {
      const [dx, dy, ein] = NACHBAR[port], n = felder.get(K.sl(f.x + dx, f.y + dy));
      const vs = (n?.meta.verbindungen || []).filter(v => v.a === ein || v.b === ein);
      if (!vs.length) return null;
      if (n.meta.art === "anschluss") {
        const p = netz.partner(G.schluessel(n));
        return {f: n, ein, ueber: true, wege: p ? [{aus: p.meta.verbindungen[0].a, lage: null, von: p}] : []};
      }
      return {f: n, ein, wege: vs.map(v => ({aus: v.a === ein ? v.b : v.a, lage: v.lage || null})).filter(w => w.aus)};
    }

    /** Dem Gleis ohne Verzweigung folgen, bis `halt(schritt)` wahr ist, eine Gefahrstelle kommt oder es endet. */
    function folge(f, port, halt = () => false) {
      const schritte = [], gesehen = new Set();
      for (;;) {
        const s = weiter(f, port);
        if (!s || gesehen.has(G.schluessel(s.f) + s.ein)) return {schritte, grund: "offen"};
        gesehen.add(G.schluessel(s.f) + s.ein);
        if (GEFAHR.has(s.f.meta.art)) return {schritte, grund: "gefahr", bei: s.f};
        schritte.push(s);
        if (halt(s)) return {schritte, grund: "halt", bei: s.f};
        if (!s.wege.length) return {schritte, grund: s.f.meta.art === "prellbock" ? "prellbock" : "ende", bei: s.f};
        port = s.wege[0].aus;
        f = s.wege[0].von || s.f;
      }
    }
    /** Kommt man auf diesen Schritten – rückwärts gegangen – auf dem Gegengleis herein? null: aus dem Plan nicht zu erkennen. */
    function gegenHerein(schritte) {
      for (const s of schritte) {
        const art = netz.streckenart(G.schluessel(s.f), istEnde(s.f) ? "herein" : s.ein);
        if (art) return art === "gegen";
      }
      return null;
    }
    const zurHin = s => G.giltInRichtung(s.f, s.ein);          // rückwärts gegangen: gilt das Signal zum Ausgangspunkt hin?

    // ------------------------------------------------ Von jeder Weiche rückwärts: Ist jeder Zulauf gedeckt?
    for (const p of felder.values()) {
      if (!GEFAHR.has(p.meta.art)) continue;
      for (const port of new Set(p.meta.verbindungen.flatMap(v => [v.a, v.b]).filter(Boolean))) {
        const r = folge(p, port, s => haupt(s.f) && zurHin(s));
        if (r.grund === "halt" || r.grund === "offen") continue;
        const ls = r.schritte.find(s => sperr(s.f) && zurHin(s))?.f, steig = r.schritte.some(s => s.f.bahnsteig);
        const strecke = r.schritte.find(s => istEnde(s.f)), wo = nenne(p);
        if (strecke) {
          const von = nenne(strecke.f);
          const gegen = gegenHerein(r.schritte);
          if (gegen) melde("dazu", p, `Von ${von} zu ${wo}: Dort kommt ein Zug nur auf dem Gegengleis an. Ein Hauptsignal brauchst du nur, wenn du so fahren willst.`);
          else melde("fehlt", ls || p, `Von ${von} zu ${wo}: ${gegen === null ? "Kommen hier Züge an, fehlt" : "Es fehlt"} ein Hauptsignal vor der Weiche.` + (ls ? ` ${nenne(ls)} ist nur ein Sperrsignal und hält keinen Zug von der Strecke auf.` : ""));
        } else if (steig) {
          if (ls) melde("dazu", ls, `${nenne(ls)} am Bahnsteig: Mit einem Hauptsignal könnten hier auch Zugstraßen beginnen.`);
          else melde("fehlt", p, `Vom Bahnsteig zu ${wo}: Es fehlt ein Signal, hier kann keine Fahrt beginnen.`);
        } else if (r.grund === "prellbock" && !ls) {
          melde("dazu", p, `Von ${nenne(r.bei)} zu ${wo}: Ohne Signal kann hier keine Fahrt beginnen. Ein Sperrsignal genügt.`);
        }
      }
    }

    // ------------------------------------------------ Jedes Signal: Was sichert es? Wohin führt es, wie schnell?
    const unklar = new Map();                  // Streckenenden, zu denen Züge ausfahren, ohne dass Regel- oder Gegengleis erkennbar ist
    const anzeiger = [...felder.values()].filter(f => f.meta.art === "anzeiger");
    const zs6Noetig = new Set();
    for (const s of felder.values()) {
      if (!s.el || s.meta.art !== "signal" || s.meta.richtung === "beide" || !(haupt(s) || sperr(s))) continue;
      const r = s.meta.richtung, hinten = s.meta.verbindungen[0].a === r ? s.meta.verbindungen[0].b : s.meta.verbindungen[0].a;
      const vorn = folge(s, r, x => (haupt(x.f) || (sperr(s) && sperr(x.f))) && G.giltInRichtung(x.f, x.wege[0]?.aus));
      if (vorn.grund !== "gefahr") {
        if (vorn.grund !== "offen" && !G.istZugdeckung(s.el)) {
          melde("weg", s, haupt(s) ? `${nenne(s)} sichert keine Weiche. Es teilt nur das Gleis, damit ein zweiter Zug folgen kann.` : `${nenne(s)} sichert keine Weiche.`);
        }
      } else if (sperr(s)) {
        const vor = folge(s, hinten, x => haupt(x.f) && zurHin(x));
        // Mit einem Rangierziel (Ra 10) dahinter ist es das Startsignal für den Rückweg und gehört dorthin
        const rueckweg = vor.schritte.some(x => /^rangierziel/.test(x.f.k));
        if (vor.grund === "halt" && !rueckweg) melde("weg", s, `${nenne(s)}: ${nenne(vor.bei)} deckt ${nenne(vorn.bei)} schon. Du brauchst es nur für Rangierfahrten, die hier umkehren.`);
      } else {
        const her = folge(s, hinten);
        if (her.schritte.some(x => istEnde(x.f)) && gegenHerein(her.schritte)) {
          melde("weg", s, `${nenne(s)} gilt nur für Züge, die auf dem Gegengleis ankommen. Fährst du so nie, kann es weg.`);
        }
      }
      if (haupt(s) && !G.istSelbstblock(s.el) && !G.istZugdeckung(s.el)) wege(s);
    }

    /** Alle Wege von einem Hauptsignal bis zum nächsten Hauptsignal, Gleisende oder zur Strecke. */
    function wege(s) {
      const fertig = [], stapel = [{f: s, aus: s.meta.richtung, weg: [{key: G.schluessel(s), aus: s.meta.richtung, lage: null}], gesehen: new Set([G.schluessel(s)])}];
      while (stapel.length && fertig.length < HOECHSTENS) {
        const {f, aus: port, weg, gesehen} = stapel.pop(), n = weiter(f, port);
        if (!n) continue;
        const key = G.schluessel(n.f);
        if (gesehen.has(key)) continue;
        const da = lage => [...weg, {key, aus: n.ueber ? null : lage?.aus ?? null, lage: lage?.lage ?? null}];
        // Tempo und Gegengleis entscheiden sich bis zur Strecke; dahinter gilt das nächste Signal dort
        if (istEnde(n.f) || !n.wege.length || (haupt(n.f) && G.giltInRichtung(n.f, n.wege[0].aus))) { fertig.push({ziel: n.f, weg: da(n.wege[0])}); continue; }
        for (const w of n.wege) stapel.push({f: n.f, aus: w.aus, weg: da(w), gesehen: new Set([...gesehen, key])});
      }
      const ab = [], frei = [], gegen = [];
      for (const {ziel, weg} of fertig) {
        const langsam = weg.map(x => ({f: felder.get(x.key), lage: x.lage})).filter(x => x.lage && G.istLangsam(x.f, x.lage)).map(x => x.f);
        (langsam.length ? ab : frei).push({ziel, langsam, v: Math.min(...langsam.map(f => tempo(f.el?.cfg)))});
        if (netz.gegengleis(weg)) gegen.push(ziel);
        else if (istEnde(ziel) && weg.slice(1).every(x => !netz.streckenart(x.key, x.key === G.schluessel(ziel) ? "hinaus" : x.aus))) unklar.set(G.schluessel(ziel), ziel);
      }
      if (ab.length) {
        const je = v => ab.filter(x => x.v === v && !frei.some(y => y.ziel === x.ziel));
        const teile = [40, 60].filter(v => je(v).length).map(v => `${v} km/h bis ${liste(je(v).map(x => nenne(x.ziel)))} (über ${liste(je(v).flatMap(x => x.langsam.map(nenne)))})`);
        if (teile.length) {
          const b = s.el.cfg.begriffe, ohneHp2 = b && Object.keys(b).length && !b.Hp2;
          melde("tempo", s, `${nenne(s)}: ${teile.join(", ")}` + (frei.length ? `. Freie Fahrt bis ${liste(frei.map(x => nenne(x.ziel)))}` : ". Es zeigt nie freie Fahrt") + "." +
            (je(60).length ? " Für 60 km/h zeigt das Vorbild Hp 2 mit Zs 3 und einer 6." : "") +
            (ohneHp2 ? " Das Signal kennt kein Hp 2 und zeigt stattdessen Hp 1." : ""));
        }
      }
      const eigene = anzeiger.filter(f => f.meta.signal === "zs6" && f.meta.richtung === s.meta.richtung && netz.signalZuAnzeiger(f) === s.el);
      if (gegen.length) {
        eigene.forEach(f => zs6Noetig.add(f));
        if (!eigene.length) melde("dazu", s, `${nenne(s)}: Fahrten bis ${liste(gegen.map(nenne))} führen auf das Gegengleis. Ein Zs 6 am Signal kündigt das an.`);
      }
    }
    // Ein einzelnes Streckengleis ist meist eingleisig: dort fragt der Editor nur, wenn es Zs 6 gibt
    if (unklar.size > 1 || anzeiger.some(f => f.meta.signal === "zs6")) for (const f of unklar.values()) {
      melde("dazu", f, `${nenne(f)}: Ob Züge hier auf dem Regelgleis oder dem Gegengleis hinausfahren, ist nicht zu erkennen. Ein Zs 6 bleibt dafür dunkel. ` +
        (f.meta.art === "anschluss" ? "Trag es am Streckenende unter „Betrieb“ ein." : "Setz einen Richtungspfeil auf das Gleis."));
    }
    for (const f of anzeiger) {
      if (f.meta.signal === "zs6" && !zs6Noetig.has(f)) melde("weg", f, `Zs 6 in Feld ${f.x + 1}/${f.y + 1} leuchtet nie: Vom Signal davor führt kein Weg auf ein Gegengleis.`);
    }
    return aus;
  }

  return {untersuche, tempo};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Signalplan;
