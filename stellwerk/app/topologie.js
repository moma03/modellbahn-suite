/* Stellwerk – Topologie und Spurplan-Bau, ohne DOM (auch unter node testbar).
 *
 *  1. importiereOmrp   Topologie-Export des OpenModelRailwayPlanner → Knoten + Kanten
 *                      (Signale werden zu Knoten auf ihrer Kante)
 *  2. mitSchnitten     geschnittene Kanten → zwei Streckenanschlüsse
 *  3. orientiere       jeder Anschluss zeigt nach West oder Ost; Widersprüche (Kehrschleifen)
 *                      und Kreise in Laufrichtung (Ovale) werden als Schnittvorschlag gemeldet
 *  4. kachelVarianten  passende Kacheln je Knoten, mit Zuordnung Port → Anker
 *  5. verlegeAlle      Router: Kachelwege von links nach rechts, Spalte für Spalte
 *  6. vorschlagAnordnung  Startvorschlag für die Platzierung
 *  7. alsSpurplan      Spurplan für den Stelltisch (Felder + Elemente)
 */
(function (wurzel) {
  "use strict";

  const sl = (x, y) => x + "," + y;
  const WSEITE = new Set(["W", "NW", "SW"]);
  const SENKRECHT = new Set(["N", "S"]);
  const winkelDiff = (a, b) => { const d = Math.abs(((a - b) % 360 + 540) % 360 - 180); return d; };
  const kantenId = (a, b) => [`${a.knoten}.${a.port}`, `${b.knoten}.${b.port}`].sort().join("~");

  // ================================================================ 1. Import
  function importiereOmrp(daten) {
    if (!daten || daten.format !== "omrp-topology") {
      throw new Error("keine Topologie des OpenModelRailwayPlanner (format ≠ omrp-topology)");
    }
    if (daten.formatVersion !== 1) {
      throw new Error(`Formatversion ${daten.formatVersion} wird nicht unterstützt (erwartet: 1)`);
    }
    const knoten = {}, kanten = {}, hinweise = [];
    for (const n of daten.nodes) {
      const ports = {};
      for (const p of n.ports) ports[p.name] = {at: p.at || null};
      const k = {id: n.id, ports, adressen: n.addresses || [],
                 quelle: {piece: n.piece ?? null, article: n.article ?? null, name: n.name ?? null}};
      if (n.type === "end") k.typ = n.end === "buffer" ? "prellbock" : "ende";
      else if (n.type === "crossing") k.typ = "kreuzung";
      else if (n.type === "slip") k.typ = n.routes.length >= 4 ? "dkw" : "ekw";
      else k.typ = n.states.length >= 3 ? "dreiweg" : "weiche";
      k.routen = (n.routes || []).map(r => ({von: r.from, nach: r.to, zustand: r.state ?? null,
                                              winkel: r.turnDeg ?? 0, laenge: r.lengthMm ?? 0}));
      k.zustaende = n.states || null;
      k.standard = n.defaultState || null;
      knoten[n.id] = k;
    }

    const signaleJeKante = {}, ohneOrt = [];
    for (const s of daten.signals || []) {
      if (!s.location) { ohneOrt.push(s); continue; }
      (signaleJeKante[s.location.edge] ??= []).push(s);
    }
    for (const e of daten.edges) {
      const liste = (signaleJeKante[e.id] || []).slice().sort((a, b) => a.location.atMm - b.location.atMm);
      const von = knoten[e.from.node]?.ports[e.from.port]?.at, nach = knoten[e.to.node]?.ports[e.to.port]?.at;
      let vorher = {knoten: e.from.node, port: e.from.port}, pos = 0;
      for (const s of liste) {
        knoten[s.id] = signalKnoten(s, von, nach, e.lengthMm);
        fuegeKante(kanten, vorher, {knoten: s.id, port: "a"}, s.location.atMm - pos);
        vorher = {knoten: s.id, port: "b"};
        pos = s.location.atMm;
      }
      fuegeKante(kanten, vorher, {knoten: e.to.node, port: e.to.port}, Math.max(0, e.lengthMm - pos));
    }
    for (const s of ohneOrt) hinweise.push(`Signal ${s.id} steht im Planer neben keinem Gleis und fehlt deshalb`);
    hinweise.push(...(daten.hinweise || []));
    return {name: daten.name || null, knoten, kanten, hinweise,
            systeme: daten.systems || [], merkmale: daten.features || []};
  }

  function signalKnoten(s, von, nach, laenge) {
    const ports = {a: {at: null}, b: {at: null}};
    if (von && nach) {
      const t = laenge > 0 ? s.location.atMm / laenge : 0.5;
      const x = von.x + (nach.x - von.x) * t, y = von.y + (nach.y - von.y) * t;
      const richtung = Math.atan2(nach.y - von.y, nach.x - von.x) * 180 / Math.PI;
      ports.a.at = {x, y, angle: richtung + 180};
      ports.b.at = {x, y, angle: richtung};
    }
    return {
      id: s.id, typ: "signal", ports, adressen: s.addresses || [],
      routen: [{von: "a", nach: "b", zustand: null, winkel: 0, laenge: 0}],
      signal: {art: s.kind, form: s.form, begriffe: s.aspects || [], vorwaerts: s.location.direction === "forward",
               seite: s.location.side || "right", def: s.signal},
      quelle: {piece: s.signal, article: null, name: s.name},
    };
  }

  function fuegeKante(kanten, a, b, laenge) {
    const id = kantenId(a, b);
    const [erstes] = [`${a.knoten}.${a.port}`, `${b.knoten}.${b.port}`].sort();
    const [von, nach] = erstes === `${a.knoten}.${a.port}` ? [a, b] : [b, a];
    kanten[id] = {id, a: von, b: nach, laenge};
  }

  // ================================================================ 2. Schnitte
  /** Jede geschnittene Kante wird zu zwei Streckenanschlüssen mit demselben Namen. */
  function mitSchnitten(topo, schnitte) {
    const knoten = {...topo.knoten}, kanten = {...topo.kanten};
    for (const schnitt of schnitte) {
      const e = kanten[schnitt.kante];
      if (!e) continue;
      delete kanten[e.id];
      const name = schnitt.name || "Strecke";
      for (const [seite, ende] of [["1", e.a], ["2", e.b]]) {
        const id = `S:${schnitt.kante}:${seite}`;
        const at = topo.knoten[ende.knoten]?.ports[ende.port]?.at;
        knoten[id] = {id, typ: "anschluss", ports: {p: {at: at ? {x: at.x, y: at.y, angle: at.angle + 180} : null}},
                      adressen: [], routen: [], schnitt: {kante: schnitt.kante, name, pfeil: !!schnitt.pfeil}, quelle: {name}};
        fuegeKante(kanten, ende, {knoten: id, port: "p"}, e.laenge / 2);
      }
    }
    const neu = {...topo, knoten, kanten};
    for (const k of Object.values(knoten)) if (k.typ === "anschluss") k.strecke = streckenRichtung(neu, k.id);
    return neu;
  }

  /**
   * Wie fahren die Züge an einem Streckenanschluss? Vom Anschluss ins Gleisbild hinein: ein Hauptsignal,
   * das für die Fahrt herein gilt (Einfahrsignal), heißt, hier kommen Züge an – der Weg geht dahinter
   * weiter. Ein Hauptsignal mit dem Rücken zu uns (Ausfahrsignal) heißt, Züge fahren hier hinaus – dort
   * endet der Zweig. Nur herein: „zu“, nur hinaus: „ab“, beides oder keins: eingleisig („beide“).
   */
  function streckenRichtung(topo, id) {
    const an = {};
    for (const e of Object.values(topo.kanten)) {
      (an[`${e.a.knoten}.${e.a.port}`] ??= []).push(e.b);
      (an[`${e.b.knoten}.${e.b.port}`] ??= []).push(e.a);
    }
    let rein = false, raus = false;
    const gesehen = new Set(), offen = [{knoten: id, port: "p"}];
    while (offen.length && gesehen.size < 5000) {
      const von = offen.pop();
      for (const ziel of an[`${von.knoten}.${von.port}`] || []) {
        const schl = `${ziel.knoten}.${ziel.port}`;
        if (gesehen.has(schl)) continue;
        gesehen.add(schl);
        const k = topo.knoten[ziel.knoten];
        if (!k) continue;
        if (k.typ === "signal" && !["distant", "shunting"].includes(k.signal?.art)) {
          if ((ziel.port === "a") !== !!k.signal.vorwaerts) { raus = true; continue; }
          rein = true;
        }
        for (const r of k.routen || []) {
          if (r.von === ziel.port) offen.push({knoten: k.id, port: r.nach});
          else if (r.nach === ziel.port) offen.push({knoten: k.id, port: r.von});
        }
      }
    }
    return rein && !raus ? "zu" : raus && !rein ? "ab" : "beide";
  }

  // ================================================================ 3. Orientierung
  /** Welche Ports eines Knotens auf derselben Seite liegen (0/1). */
  function portGruppen(k) {
    const namen = Object.keys(k.ports);
    if (namen.length === 1) return {[namen[0]]: 0};
    if (k.typ === "signal") return {a: 0, b: 1};
    if (namen.every(n => k.ports[n].at)) {
      const ref = k.ports[namen[0]].at.angle;
      return Object.fromEntries(namen.map(n => [n, winkelDiff(k.ports[n].at.angle, ref) < 90 ? 0 : 1]));
    }
    // ohne Lage: die beiden Enden eines Fahrwegs liegen auf verschiedenen Seiten
    const gruppe = {[namen[0]]: 0};
    for (let runde = 0; runde < namen.length; runde++) {
      for (const r of k.routen) {
        if (r.von in gruppe && !(r.nach in gruppe)) gruppe[r.nach] = 1 - gruppe[r.von];
        if (r.nach in gruppe && !(r.von in gruppe)) gruppe[r.von] = 1 - gruppe[r.nach];
      }
    }
    for (const n of namen) gruppe[n] ??= 0;
    return gruppe;
  }

  /** Paritätsgraph. Eine Kante in `wende` (U-Bogen) verlangt das Gegenteil: beide Enden zur selben Seite. */
  function nachbarn(topo, gruppen, wende) {
    const adj = {};
    for (const id of Object.keys(topo.knoten)) adj[id] = [];
    for (const e of Object.values(topo.kanten)) {
      if (!adj[e.a.knoten] || !adj[e.b.knoten]) continue;
      const soll = 1 ^ gruppen[e.a.knoten][e.a.port] ^ gruppen[e.b.knoten][e.b.port] ^ (wende.has(e.id) ? 1 : 0);
      adj[e.a.knoten].push({kante: e.id, nach: e.b.knoten, soll});
      adj[e.b.knoten].push({kante: e.id, nach: e.a.knoten, soll});
    }
    return adj;
  }

  /**
   * Seite (W/O) für jeden Port. Ergebnis: {seite, kippen, konflikt} – konflikt ist eine Liste
   * von Kanten eines Kreises, der so nicht von links nach rechts zu zeichnen ist.
   */
  function orientiere(topo, festgelegt = {}, wende = new Set()) {
    const gruppen = Object.fromEntries(Object.values(topo.knoten).map(k => [k.id, portGruppen(k)]));
    const adj = nachbarn(topo, gruppen, wende);
    const kippen = {}, eltern = {}, komponente = {};
    let komponenten = 0;

    // Parität: f(u) ^ f(v) = soll. Ein Widerspruch ist eine Kehrschleife.
    const ids = Object.keys(topo.knoten).sort((a, b) => (b in festgelegt) - (a in festgelegt));
    for (const startId of ids) {
      if (startId in kippen) continue;
      kippen[startId] = festgelegt[startId] ?? 0;
      komponente[startId] = komponenten;
      const schlange = [startId];
      while (schlange.length) {
        const u = schlange.shift();
        for (const {kante, nach, soll} of adj[u]) {
          const gewollt = kippen[u] ^ soll;
          if (!(nach in kippen)) {
            kippen[nach] = gewollt;
            eltern[nach] = {kante, von: u};
            komponente[nach] = komponenten;
            schlange.push(nach);
          } else if (kippen[nach] !== gewollt) {
            return {konflikt: kreisUeber(eltern, u, nach, kante), art: "kehrschleife"};
          }
        }
      }
      komponenten++;
    }

    // Jede Komponente so drehen, dass Ost-Anschlüsse auf der Platte möglichst nach rechts zeigen
    const punkte = new Array(komponenten).fill(0);
    const seiteVon = (id, port) => (gruppen[id][port] ^ kippen[id]) === 0 ? "O" : "W";
    for (const k of Object.values(topo.knoten)) {
      for (const [port, {at}] of Object.entries(k.ports)) {
        if (!at) continue;
        const cos = Math.cos(at.angle * Math.PI / 180);
        punkte[komponente[k.id]] += seiteVon(k.id, port) === "O" ? cos : -cos;
      }
    }
    const gesperrt = new Set(Object.keys(festgelegt).map(id => komponente[id]));
    for (const id of Object.keys(kippen)) {
      if (punkte[komponente[id]] < 0 && !gesperrt.has(komponente[id])) kippen[id] ^= 1;
    }

    const seite = {};
    for (const k of Object.values(topo.knoten)) {
      for (const port of Object.keys(k.ports)) seite[`${k.id}.${port}`] = seiteVon(k.id, port);
    }

    const kreis = kreisInLaufrichtung(topo, seite, wende);
    if (kreis) return {konflikt: kreis, art: "kreis", seite, kippen};
    return {seite, kippen, konflikt: null};
  }

  /**
   * Kanten, die als U-Bogen verlegt werden: Kehrschleifen ohne Schnitt (wende) und jede Kante
   * zwischen einem gedrehten und einem nicht gedrehten Knoten. Ein gedrehter Knoten wird in der
   * Gegenrichtung durchfahren – wer den ganzen Rückweg eines Ovals dreht, hat die Bögen an dessen Enden.
   */
  function wendeKanten(topo, wende = [], gedreht = []) {
    const menge = new Set(wende), g = new Set(gedreht);
    for (const e of Object.values(topo.kanten)) {
      if (g.has(e.a.knoten) === g.has(e.b.knoten)) continue;
      if (menge.has(e.id)) menge.delete(e.id); else menge.add(e.id);
    }
    return menge;
  }

  function kreisUeber(eltern, u, v, kante) {
    const pfad = id => { const p = [id]; while (eltern[p.at(-1)]) p.push(eltern[p.at(-1)].von); return p; };
    const pu = pfad(u), pv = pfad(v), inPv = new Set(pv);
    const lca = pu.find(id => inPv.has(id));
    const kanten = [kante];
    for (const p of [pu, pv]) {
      for (const id of p) { if (id === lca) break; kanten.push(eltern[id].kante); }
    }
    return kanten;
  }

  /** Gerichtet von Ost-Port zu West-Port: ein Kreis darin ist ein Oval. */
  function kreisInLaufrichtung(topo, seite, wende = new Set()) {
    const aus = {};
    for (const id of Object.keys(topo.knoten)) aus[id] = [];
    for (const e of Object.values(topo.kanten)) {
      if (wende.has(e.id)) continue;
      const [s, t] = seite[`${e.a.knoten}.${e.a.port}`] === "O" ? [e.a, e.b] : [e.b, e.a];
      aus[s.knoten]?.push({nach: t.knoten, kante: e.id});
    }
    const farbe = {}, stapel = [];
    for (const start of Object.keys(topo.knoten)) {
      if (farbe[start]) continue;
      const pfad = [{id: start, i: 0, kante: null}];
      farbe[start] = 1;
      while (pfad.length) {
        const oben = pfad.at(-1), liste = aus[oben.id];
        if (oben.i >= liste.length) { farbe[oben.id] = 2; pfad.pop(); continue; }
        const {nach, kante} = liste[oben.i++];
        if (farbe[nach] === 1) {
          const ab = pfad.findIndex(p => p.id === nach);
          return [...pfad.slice(ab + 1).map(p => p.kante), kante];
        }
        if (!farbe[nach]) { farbe[nach] = 1; pfad.push({id: nach, i: 0, kante}); }
      }
    }
    void stapel;
    return null;
  }

  /**
   * Schnitte vorschlagen, bis sich alles von links nach rechts zeichnen lässt.
   * Geschnitten wird jeweils die längste Kante des gefundenen Kreises.
   */
  function vorschlagSchnitte(topo, vorhanden = []) {
    const schnitte = vorhanden.slice();
    for (let runde = 0; runde < 200; runde++) {
      const o = orientiere(mitSchnitten(topo, schnitte));
      if (!o.konflikt) return {schnitte, orientierung: o};
      const kandidaten = o.konflikt.filter(id => topo.kanten[id] && !schnitte.some(s => s.kante === id));
      if (!kandidaten.length) return {schnitte, orientierung: o, fehler: "Kreis ohne schneidbare Kante"};
      kandidaten.sort((a, b) => topo.kanten[b].laenge - topo.kanten[a].laenge || a.localeCompare(b));
      schnitte.push({kante: kandidaten[0], name: `S${schnitte.length + 1}`, art: o.art});
    }
    return {schnitte, orientierung: orientiere(mitSchnitten(topo, schnitte)), fehler: "zu viele Schnitte"};
  }

  // ================================================================ 4. Kachelwahl
  const ART = {weiche: "weiche", dreiweg: "dreiweg", dkw: "dkw", ekw: "ekw", kreuzung: "kreuzung",
               signal: "signal", prellbock: "prellbock", ende: "ziel", anschluss: "anschluss"};
  const SIGNALTYPEN = ["hp", "hp-vr", "hp-sh", "hp-sh-vr", "ls", "vr"];

  /**
   * Signalform aus dem, was das Signal im Planer zeigen kann: mit Sh 1 ein Hauptsperrsignal, mit
   * Vorsignalbegriffen (oder als Ks-/Hl-Signal) eines mit Vorsignal am Mast. Der Editor kann jede
   * Form des Kachelsatzes von Hand wählen (kachelTyp).
   */
  function signaltyp(k) {
    if (k.kachelTyp) return k.kachelTyp;
    const s = k.signal || {}, b = s.begriffe || [];
    if (s.art === "distant") return "vr";
    if (s.art === "shunting") return "ls";
    const sh = b.some(x => /(^|-)sh1$/i.test(x)), vr = s.art === "combined" || b.some(x => /(^|-)(vr\d|ks\d|hl\d)/i.test(x));
    return sh ? (vr ? "hp-sh-vr" : "hp-sh") : vr ? "hp-vr" : "hp";
  }

  /** Alle Signalformen eines Kachelsatzes: [{typ, titel, gruppe}] in Katalogreihenfolge. */
  function signalformen(kacheln) {
    const formen = new Map();
    for (const m of Object.values(kacheln)) {
      if (m.art === "signal" && !formen.has(m.signal)) formen.set(m.signal, {typ: m.signal, titel: m.titel.replace(/, linksstehend$/, ""), gruppe: m.gruppe});
    }
    return [...formen.values()];
  }

  function* permutationen(liste) {
    if (liste.length <= 1) { yield liste.slice(); return; }
    for (let i = 0; i < liste.length; i++) {
      const rest = [...liste.slice(0, i), ...liste.slice(i + 1)];
      for (const p of permutationen(rest)) yield [liste[i], ...p];
    }
  }

  /** Alle Kacheln, die zu Knoten und Seiten passen, mit Port→Anker und Lage→Zustand. */
  function kachelVarianten(k, seite, kacheln) {
    const art = ART[k.typ];
    const ports = Object.keys(k.ports);
    const ergebnis = [];
    const richtungSignal = k.typ === "signal"
      ? (seite[`${k.id}.${k.signal.vorwaerts ? "a" : "b"}`] === "W" ? "O" : "W") : null;
    for (const [name, m] of Object.entries(kacheln)) {
      if (m.art !== art) continue;
      if (k.typ === "anschluss" && (m.pfeil === "ende") === !!k.schnitt?.pfeil) continue;   // schlichtes Ende, solange kein Pfeil gewünscht ist
      if (k.typ === "signal" && (m.signal !== signaltyp(k) ||
          !(m.richtung === "beide" || (WSEITE.has(m.richtung) ? "W" : "O") === richtungSignal))) continue;
      if (k.typ === "ende" && !m.ende) continue;
      const anker = [...new Set(m.verbindungen.flatMap(v => v.b ? [v.a, v.b] : [v.a]))];
      if (anker.length !== ports.length) continue;
      for (const perm of permutationen(anker)) {
        const zuordnung = Object.fromEntries(ports.map((p, i) => [p, perm[i]]));
        // N und S (senkrechte Abzweige) passen zu beiden Seiten
        if (ports.some(p => !SENKRECHT.has(zuordnung[p]) && (WSEITE.has(zuordnung[p]) ? "W" : "O") !== seite[`${k.id}.${p}`])) continue;
        const lageZuZustand = passendeLagen(k, m, zuordnung);
        if (!lageZuZustand) continue;
        ergebnis.push({kachel: name, anker: zuordnung, lageZuZustand, punkte: bewerte(k, m, zuordnung, seite)});
      }
    }
    // Sonderformen (ohne Gleismelder, Schlüssel-, AWANST-Weiche …) erst nach den gewöhnlichen – mit Taste V
    const sonder = v => kacheln[v.kachel].sonderform ? 1 : 0;
    ergebnis.sort((a, b) => sonder(a) - sonder(b) || b.punkte - a.punkte || a.kachel.localeCompare(b.kachel));
    return ergebnis;
  }

  function passendeLagen(k, m, zuordnung) {
    const lageZuZustand = {}, zustandZuLage = {};
    const genutzt = new Set();
    // Der im Planer gerade Fahrweg kommt auf die gerade Lage der Kachel – getauscht auf den Abzweig
    const gerade = planerGerade(k), mitRegel = gerade.size > 0;
    for (const r of k.routen) {
      const a = zuordnung[r.von], b = zuordnung[r.nach];
      const i = m.verbindungen.findIndex(v => (v.a === a && v.b === b) || (v.a === b && v.b === a));
      if (i < 0) return null;
      genutzt.add(i);
      const lage = m.verbindungen[i].lage ?? null, zustand = r.zustand ?? null;
      if ((lage === null) !== (zustand === null)) return null;
      if (lage === null) continue;
      if (mitRegel && !m.y && (lage === "gerade") !== (gerade.has(r) !== !!k.getauscht)) return null;
      if ((lageZuZustand[lage] ?? zustand) !== zustand || (zustandZuLage[zustand] ?? lage) !== lage) return null;
      lageZuZustand[lage] = zustand;
      zustandZuLage[zustand] = lage;
    }
    if (genutzt.size !== m.verbindungen.filter(v => v.b).length) return null;
    return lageZuZustand;
  }

  /** Die im Planer geraden Fahrwege; ohne Winkel aus dem Planer der Fahrweg der Grundstellung. */
  function planerGerade(k) {
    if (k.routen.some(r => Math.abs(r.winkel || 0) > 1)) return geradeRouten(k);
    return new Set(k.routen.filter(r => r.zustand !== null && r.zustand === k.standard));
  }

  /** Lagen einer Kachel, auf denen der Zug im Planer abzweigt (für Hp 2 statt Hp 1). */
  function langsameLagen(k, lageZuZustand) {
    const gerade = planerGerade(k);
    return Object.entries(lageZuZustand).filter(([lage, zustand]) => {
      const route = k.routen.find(r => r.zustand === zustand);
      return gerade.size ? !gerade.has(route) : lage !== "gerade";
    }).map(([lage]) => lage);
  }

  /**
   * Welche Fahrwege auf die gerade Lage gehören: die ohne Krümmung. Bei Bogenweichen ist keiner
   * gerade – dann der mit der kleineren Drehung, bei Gleichstand der längere (der Außenbogen).
   */
  function geradeRouten(k) {
    const mitZustand = k.routen.filter(r => r.zustand !== null);
    const ohne = mitZustand.filter(r => Math.abs(r.winkel || 0) < 1);
    if (ohne.length || !mitZustand.length) return new Set(ohne);
    const beste = mitZustand.slice().sort((a, b) =>
      (Math.abs(a.winkel) - Math.abs(b.winkel) > 1 ? 1 : Math.abs(b.winkel) - Math.abs(a.winkel) > 1 ? -1 : 0) ||
      (b.laenge || 0) - (a.laenge || 0))[0];
    return new Set([beste]);
  }

  /** Richtung des offenen Endes im Raster (y nach unten; schräg = Feld-Diagonale 54 × 34). */
  const OFFEN_WINKEL = {O: 0, NO: -32.2, N: -90, NW: -147.8, W: 180, SW: 147.8, S: 90, SO: 32.2};

  /** Lieber waagerechte Formen, und Abzweige auf der Seite, auf der sie auf der Platte liegen. */
  function bewerte(k, m, zuordnung, seite) {
    let punkte = 0;
    const diagonal = m.verbindungen.some(v => v.b && !"WO".includes(v.a) && !"WO".includes(v.b));
    if (diagonal && (m.art === "weiche" || m.art === "dreiweg")) punkte -= 2;
    if (m.art === "prellbock" && m.ziel) punkte += 1;                            // Fahrstraßen können dort enden
    if (m.art === "anschluss") {
      if (m.ziel) punkte -= 1;                          // Streckenanschluss: Zieltaste nur auf Wunsch
      if (m.pfeil && m.pfeil === k.strecke) punkte += 2;   // Pfeil wie die Züge dort fahren
      const at = k.ports.p?.at;
      if (at && m.offen) punkte += 3 - winkelDiff(at.angle + 180, OFFEN_WINKEL[m.offen]) / 15;   // Gleis verlässt den Tisch in dieser Richtung
    }
    if (m.y) punkte += istY(k) ? 3 : -3;                                          // Y-Weiche nur für Y-Weichen
    if (m.art === "signal") {
      if (m.links === (k.signal?.seite === "left")) punkte += 1;                  // steht links oder rechts vom Gleis
    }
    // Signale und Gleisenden waagerecht, solange niemand dreht
    if (["signal", "prellbock", "ziel", "anschluss"].includes(m.art) &&
        m.verbindungen.some(v => !["W", "O"].includes(v.a) || (v.b && !["W", "O"].includes(v.b)))) punkte -= 2;
    if (m.verbindungen.some(v => SENKRECHT.has(v.a) || SENKRECHT.has(v.b))) punkte -= 3;  // senkrecht nur auf Wunsch
    const lagen = Object.values(k.ports).map(p => p.at);
    if (!lagen.every(Boolean)) return punkte;
    const mitte = arr => arr.reduce((s, p) => ({x: s.x + p.x / arr.length, y: s.y + p.y / arr.length}), {x: 0, y: 0});
    const westen = Object.keys(k.ports).filter(p => seite[`${k.id}.${p}`] === "W").map(p => k.ports[p].at);
    const osten = Object.keys(k.ports).filter(p => seite[`${k.id}.${p}`] === "O").map(p => k.ports[p].at);
    if (!westen.length || !osten.length) return punkte;
    const w = mitte(westen), o = mitte(osten), c = mitte(lagen);
    const ax = o.x - w.x, ay = o.y - w.y;
    for (const [port, anker] of Object.entries(zuordnung)) {
      const senkrecht = anker.startsWith("N") ? -1 : anker.startsWith("S") ? 1 : 0;
      if (!senkrecht) continue;
      const p = k.ports[port].at;
      const kreuz = ax * (p.y - c.y) - ay * (p.x - c.x);      // > 0: rechts der Fahrtrichtung = unten
      punkte += Math.sign(kreuz) * senkrecht;
    }
    return punkte;
  }

  // ---------------------------------------------------------------- Drehen in 45°-Schritten
  const RING = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"];
  const drehAnker = (a, n) => RING.indexOf(a) < 0 ? a : RING[(RING.indexOf(a) + n + 64) % 8];
  /** Kachelfamilie: der Name ohne Anschlüsse und ohne „-links“ (signal-hp, weiche, weiche-y, prellbock-ziel …). */
  const familie = name => name.split("_")[0].replace(/-links$/, "");

  /**
   * Die Kachel, die eine gewählte Form um `schritte` × 45° im Uhrzeigersinn gedreht zeigt: dieselbe
   * Familie, jeder Anschluss eine Ecke bzw. Kante weiter, gleiche Zuordnung von Lagen zu Stellungen.
   * null, wenn der Kachelsatz die Form in dieser Lage nicht hat.
   */
  function drehVariante(k, basis, schritte, kacheln) {
    if (!basis || !(schritte % 8)) return basis;
    const mb = kacheln[basis.kachel], fam = familie(basis.kachel);
    const ziel = Object.fromEntries(Object.entries(basis.anker).map(([p, a]) => [p, drehAnker(a, schritte)]));
    const zielAnker = new Set(Object.values(ziel));
    let treffer = null;
    for (const [name, m] of Object.entries(kacheln)) {
      if (familie(name) !== fam || m.art !== mb.art) continue;
      const anker = new Set(m.verbindungen.flatMap(v => v.b ? [v.a, v.b] : [v.a]));
      if (anker.size !== zielAnker.size || [...zielAnker].some(a => !anker.has(a))) continue;
      if (k.typ === "signal" && m.richtung !== "beide" && m.richtung !== drehAnker(mb.richtung, schritte)) continue;
      const lageZuZustand = passendeLagen(k, m, ziel);
      if (!lageZuZustand) continue;
      const v = {kachel: name, anker: ziel, lageZuZustand, punkte: 0};
      if (!m.signal || m.links === mb.links) return v;      // links/rechts stehend wie zuvor, wenn es das gibt
      treffer ??= v;
    }
    return treffer;
  }

  /** Bauform einer Weiche oder Kreuzung ohne ihre Ausführung: Schlüsselweiche, AWANST … sind auch nur „weiche“. */
  const bauform = name => name.split("_")[0].replace(/-ogm$/, "").replace(/^(schluesselweiche|awanst(-schutz)?)$/, "weiche")
    .replace(/-(schluessel|awanst|schutz)$/, "");

  /**
   * Typ einer Lage unabhängig von ihrer Drehung: Bauform und Anordnung der Anschlüsse. Linke und rechte Weiche sind
   * verschiedene Typen, eine gedrehte bleibt derselbe. Ausführung und Gleismelder zählen nicht dazu.
   */
  function typSchluessel(lage) {
    const gedreht = s => JSON.stringify(Object.entries(lage.anker).sort().map(([p, a]) => [p, drehAnker(a, s)]));
    const bild = Array.from({length: 8}, (_, s) => gedreht(s)).sort()[0];
    return bauform(lage.kachel) + bild;
  }

  /** Auf welcher Seite zweigt die Weiche ab, von der Spitze aus gesehen? "links", "rechts" oder null (Y, Dreiweg …). */
  function abzweigSeite(meta) {
    if (meta.art !== "weiche" || meta.y) return null;
    const g = meta.verbindungen.find(v => v.lage === "gerade"), a = meta.verbindungen.find(v => v.lage === "abzweig");
    if (!g || !a) return null;
    const spitze = [g.a, g.b].find(x => x === a.a || x === a.b);
    const [gx, gy] = VEKTOR[g.a === spitze ? g.b : g.a], [ax, ay] = VEKTOR[a.a === spitze ? a.b : a.a], [sx, sy] = VEKTOR[spitze];
    return (gx - sx) * (ay - sy) - (gy - sy) * (ax - sx) > 0 ? "rechts" : "links";
  }
  const VEKTOR = {W: [-1, 0], O: [1, 0], N: [0, -1], S: [0, 1], NW: [-1, -1], NO: [1, -1], SW: [-1, 1], SO: [1, 1]};

  /** Zwei Fahrwege, die gleich stark nach entgegengesetzten Seiten abbiegen: eine Y-Weiche. */
  function istY(k) {
    const r = k.routen.filter(x => x.zustand !== null);
    return r.length === 2 && Math.abs(r[0].winkel) > 1 && Math.sign(r[0].winkel) === -Math.sign(r[1].winkel) &&
      Math.abs(Math.abs(r[0].winkel) - Math.abs(r[1].winkel)) < 1;
  }

  /** Dieselbe Kachelform, nur die Abzweige oben ↔ unten getauscht. */
  function gespiegelt(varianten, aktuell) {
    const tausch = a => a.replace(/^N/, "#").replace(/^S/, "N").replace(/^#/, "S");
    return varianten.find(v => Object.keys(aktuell.anker).every(p => v.anker[p] === tausch(aktuell.anker[p])))
      || varianten.find(v => v.kachel !== aktuell.kachel) || aktuell;
  }

  // ================================================================ 5. Router
  /** Gleiskacheln, aus denen der Router Wege baut: [Anker, Anker, Kachel, Kosten]. */
  const STRECKE = [
    ["W", "O", "gleis_W-O", 1], ["N", "S", "gleis_N-S", 1.1],
    ["NW", "SO", "gleis_NW-SO", 1.25], ["SW", "NO", "gleis_SW-NO", 1.25],
    ["W", "SO", "knick_W-SO", 1.6], ["W", "NO", "knick_W-NO", 1.6],
    ["O", "SW", "knick_O-SW", 1.6], ["O", "NW", "knick_O-NW", 1.6],
    ["W", "S", "bogen_W-S", 2.6], ["W", "N", "bogen_W-N", 2.6],
    ["O", "S", "bogen_O-S", 2.6], ["O", "N", "bogen_O-N", 2.6],
  ];
  const UEBERGANG = {};
  for (const [a, b, kachel, kosten] of STRECKE) {
    (UEBERGANG[a] ??= []).push({aus: b, kachel, kosten});
    (UEBERGANG[b] ??= []).push({aus: a, kachel, kosten});
  }
  const NACHBAR = {W: [-1, 0, "O"], O: [1, 0, "W"], NW: [-1, -1, "SO"], NO: [1, -1, "SW"],
                   SW: [-1, 1, "NO"], SO: [1, 1, "NW"], N: [0, -1, "S"], S: [0, 1, "N"]};
  function eckpunkt(x, y, anker) {
    switch (anker) {
      case "NW": return sl(x, y);
      case "NO": return sl(x + 1, y);
      case "SW": return sl(x, y + 1);
      case "SO": return sl(x + 1, y + 1);
      default: return null;
    }
  }

  /** Gerade Gleiskacheln und ihre Linie – nur sie können sich auf einer Überführung kreuzen oder Brücke und Tunnel tragen. */
  const GERADE = {"gleis_W-O": "W-O", "gleis_N-S": "N-S", "gleis_NW-SO": "NW-SO", "gleis_SW-NO": "SW-NO"};
  /**
   * Zwei Gleise ohne Verbindung im selben Feld: Die Überführung zeigt das obere durchgehend, das untere
   * darunter unterbrochen. Eine Kreuzung im Gleis ist ein eigener Knoten (Kreuzung, DKW, EKW), nie das hier.
   */
  const ueberfuehrungsKachel = (oben, unten) =>
    GERADE[oben] && GERADE[unten] && oben !== unten ? `ueberfuehrung_${GERADE[oben]}_${GERADE[unten]}` : null;
  /**
   * Was in einem Feld liegt, in dem sich zwei Gleise ohne Verbindung kreuzen (kr aus `kreuzungen`).
   * Oben liegt das neuere Gleis, außer `obenLiegt` (Zelle → Kanten-ID) sagt es anders. Zwei gerade
   * Gleise ergeben die Überführung, sonst zeigt das Feld nur das obere – das untere ist dort unterbrochen.
   */
  function kreuzungsfeld(wege, kr, obenLiegt = {}) {
    const oben = obenLiegt[sl(kr.x, kr.y)] === kr.unten ? kr.unten : kr.oben;
    const unten = oben === kr.oben ? kr.unten : kr.oben;
    const kachel = id => wege[id]?.find(t => t.x === kr.x && t.y === kr.y)?.kachel;
    const ueber = ueberfuehrungsKachel(kachel(oben), kachel(unten));
    return {kante: oben, unten, kachel: ueber || kachel(oben), ueberfuehrung: !!ueber};
  }
  /** Aufschlag fürs Überqueren eines verlegten Gleises: mit Überführung mäßig, sonst hoch. */
  const UEBERQUEREN = {ueberfuehrung: 4, sonst: 15};

  /**
   * Brücke oder Tunnel auf einem geraden Gleisfeld (kunstbauten: Zelle → "bruecke" | "tunnel").
   * Ein Tunnel über mehrere Felder bekommt an den Enden den Tunnelmund zur offenen Seite;
   * ein Tunnel aus einem Feld hat beide Münder. Andere Kacheln tragen keinen Kunstbau: null.
   */
  function kunstbauKachel(weg, i, kunstbauten = {}) {
    const t = weg[i], art = kunstbauten[sl(t.x, t.y)], linie = GERADE[t.kachel];
    if (!art || !linie) return null;
    if (art === "bruecke") return `bruecke_${linie}`;
    const tunnel = j => weg[j] && GERADE[weg[j].kachel] && kunstbauten[sl(weg[j].x, weg[j].y)] === "tunnel";
    const vorn = tunnel(i - 1), hinten = tunnel(i + 1);
    if (vorn && hinten) return `tunnel_${linie}`;
    if (!vorn && !hinten) return `tunnel-kurz_${linie}`;
    const n = weg[vorn ? i - 1 : i + 1], [a, b] = linie.split("-");
    const innen = [a, b].find(x => t.x + NACHBAR[x][0] === n.x && t.y + NACHBAR[x][1] === n.y) || b;
    return `tunnelmund_${innen === a ? b : a}-${innen}`;
  }

  /**
   * Alle Kanten verlegen. platz: Knoten-ID → {x, y, kachel, anker}. Fixierte Wege bleiben,
   * alle anderen werden jedes Mal neu gesucht (das ist schnell und ergibt das Gummiband).
   * wegpunkte: Kanten-ID → Felder, durch die der Weg der Reihe nach laufen muss
   * (so entstehen S-Kurven und U-Formen).
   *
   * Findet eine Kante keinen freien Weg, darf sie im zweiten Anlauf verlegte Gleise überqueren.
   * Das untere Gleis bleibt verlegt, wie es ist; die Felder des oberen tragen `ueber` (die Kante darunter)
   * und stehen in `kreuzungen`. Im Feld liegt dann die Überführung (zwei gerade Gleise), sonst das
   * neuere Gleis allein – das untere ist dort im Bild unterbrochen.
   */
  function verlegeAlle({raster, platz, kanten, seite, fixiert = {}, gesperrt = new Set(), wegpunkte = {}}) {
    const belegt = new Map(), ecken = new Map(), kachelAn = new Map();
    for (const z of gesperrt) belegt.set(z, "frei-gehalten");
    for (const [id, p] of Object.entries(platz)) {
      belegt.set(sl(p.x, p.y), "n:" + id);
      for (const [port, a] of Object.entries(p.anker)) {
        const e = eckpunkt(p.x, p.y, a);
        if (e) ecken.set(e, `p:${id}.${port}`);
      }
    }
    const wege = {}, offen = {}, kreuzungen = [];
    const liste = Object.values(kanten).map(e => {
      const [s, t] = seite[`${e.a.knoten}.${e.a.port}`] === "O" || seite[`${e.b.knoten}.${e.b.port}`] !== "O"
        ? [e.a, e.b] : [e.b, e.a];
      return {e, s, t};
    });
    const spanne = ({s, t}) => platz[s.knoten] && platz[t.knoten]
      ? Math.abs(platz[t.knoten].x - platz[s.knoten].x) + Math.abs(platz[t.knoten].y - platz[s.knoten].y) : 1e9;
    const rang = ({e}) => (e.id in fixiert ? 0 : 2) - (wegpunkte[e.id]?.length ? 1 : 0);
    liste.sort((p, q) => rang(p) - rang(q) || spanne(p) - spanne(q) || p.e.id.localeCompare(q.e.id));

    for (const {e, s, t} of liste) {
      if (!platz[s.knoten] || !platz[t.knoten]) { offen[e.id] = "unplatziert"; continue; }
      let weg = null;
      if (fixiert[e.id] && fixiert[e.id].every(z => !belegt.has(sl(z.x, z.y)))) weg = fixiert[e.id].map(({ueber, ...z}) => z);
      weg ??= sucheWeg({raster, platz, belegt, ecken, s, t, punkte: wegpunkte[e.id] || []});
      weg ??= sucheWeg({raster, platz, belegt, ecken, kachelAn, s, t, punkte: wegpunkte[e.id] || [], kreuzen: true});
      if (!weg) { offen[e.id] = "kein-weg"; continue; }
      weg = weg.map(z => {
        const unter = belegt.get(sl(z.x, z.y));
        if (!unter?.startsWith("k:")) return z;
        const k = {...z, ueber: unter.slice(2)};
        kreuzungen.push({x: z.x, y: z.y, oben: e.id, unten: k.ueber, kachel: ueberfuehrungsKachel(z.kachel, kachelAn.get(sl(z.x, z.y)))});
        return k;
      });
      for (const z of weg) {
        if (z.ueber) continue;
        belegt.set(sl(z.x, z.y), "k:" + e.id);
        kachelAn.set(sl(z.x, z.y), z.kachel);
        for (const a of z.anker) { const ep = eckpunkt(z.x, z.y, a); if (ep && !ecken.has(ep)) ecken.set(ep, "k:" + e.id); }
      }
      wege[e.id] = weg;
    }
    return {wege, offen, kreuzungen};
  }

  /** Kleiner Binärheap für die Wegsuche (nach f). */
  class Heap {
    constructor() { this.a = []; }
    get size() { return this.a.length; }
    push(x) {
      const a = this.a;
      a.push(x);
      for (let i = a.length - 1; i > 0;) {
        const p = (i - 1) >> 1;
        if (a[p].f <= a[i].f) break;
        [a[p], a[i]] = [a[i], a[p]];
        i = p;
      }
    }
    pop() {
      const a = this.a, oben = a[0], letzt = a.pop();
      if (a.length) {
        a[0] = letzt;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < a.length && a[l].f < a[m].f) m = l;
          if (r < a.length && a[r].f < a[m].f) m = r;
          if (m === i) break;
          [a[m], a[i]] = [a[i], a[m]];
          i = m;
        }
      }
      return oben;
    }
  }

  /**
   * A* über (Feld, Eintrittsanker, erreichte Wegpunkte). Jeder Schritt legt eine Gleiskachel;
   * Geraden sind billig, Knicke teurer, 90°-Bögen am teuersten – so entstehen Umwege und
   * U-Formen nur dort, wo es nicht anders geht oder Wegpunkte es verlangen.
   */
  function sucheWeg({raster, platz, belegt, ecken, kachelAn = new Map(), s, t, punkte = [], kreuzen = false}) {
    const ps = platz[s.knoten], pt = platz[t.knoten];
    const sa = ps.anker[s.port], ta = pt.anker[t.port];
    if (!NACHBAR[sa] || !NACHBAR[ta]) return null;
    const erlaubt = new Set([`p:${s.knoten}.${s.port}`, `p:${t.knoten}.${t.port}`]);
    const eckeFrei = e => !e || !ecken.has(e) || erlaubt.has(ecken.get(e)) || (kreuzen && ecken.get(e).startsWith("k:"));
    const n = punkte.length;
    const schaetzung = (x, y, stufe) => {
      let d = 0, cx = x, cy = y;
      for (let i = stufe; i < n; i++) {
        d += Math.max(Math.abs(punkte[i].x - cx), Math.abs(punkte[i].y - cy));
        cx = punkte[i].x;
        cy = punkte[i].y;
      }
      return d + Math.max(0, Math.max(Math.abs(pt.x - cx), Math.abs(pt.y - cy)) - 1);
    };
    const [dx, dy, ein0] = NACHBAR[sa];
    const heap = new Heap(), besteKosten = new Map();
    const start = {x: ps.x + dx, y: ps.y + dy, ein: ein0, stufe: 0, g: 0, vor: null};
    start.f = schaetzung(start.x, start.y, 0);
    heap.push(start);
    besteKosten.set(`${start.x},${start.y},${start.ein},0`, 0);
    let runden = 0;
    while (heap.size && runden++ < 200000) {
      const z = heap.pop();
      if (besteKosten.get(`${z.x},${z.y},${z.ein},${z.stufe}`) < z.g) continue;
      if (z.x === pt.x && z.y === pt.y && z.ein === ta && z.stufe === n) return wegAus(z);
      if (z.x < 0 || z.y < 0 || z.x >= raster.spalten || z.y >= raster.zeilen) continue;
      const besetzer = belegt.get(sl(z.x, z.y));
      if (besetzer && !(kreuzen && besetzer.startsWith("k:"))) continue;
      const unten = besetzer ? kachelAn.get(sl(z.x, z.y)) : null;
      const stufe = z.stufe + (z.stufe < n && punkte[z.stufe].x === z.x && punkte[z.stufe].y === z.y ? 1 : 0);
      for (const u of UEBERGANG[z.ein] || []) {
        if (!eckeFrei(eckpunkt(z.x, z.y, z.ein)) || !eckeFrei(eckpunkt(z.x, z.y, u.aus))) continue;
        if (unten === u.kachel) continue;                   // nie auf demselben Gleis entlang
        const aufschlag = besetzer ? (ueberfuehrungsKachel(u.kachel, unten) ? UEBERQUEREN.ueberfuehrung : UEBERQUEREN.sonst) : 0;
        const [ddx, ddy, ein] = NACHBAR[u.aus];
        const neu = {x: z.x + ddx, y: z.y + ddy, ein, stufe, g: z.g + u.kosten + aufschlag, vor: z,
                     kachel: u.kachel, anker: [z.ein, u.aus]};
        const schluessel = `${neu.x},${neu.y},${ein},${stufe}`;
        if (besteKosten.has(schluessel) && besteKosten.get(schluessel) <= neu.g) continue;
        besteKosten.set(schluessel, neu.g);
        neu.f = neu.g + schaetzung(neu.x, neu.y, stufe);
        heap.push(neu);
      }
    }
    return null;
  }

  /** Weg aus der Kette der Zustände; ein Weg, der ein Feld zweimal braucht, gilt nicht. */
  function wegAus(z) {
    const weg = [];
    for (let k = z; k.vor; k = k.vor) weg.unshift({x: k.vor.x, y: k.vor.y, kachel: k.kachel, anker: k.anker});
    const felder = new Set(weg.map(w => sl(w.x, w.y)));
    return felder.size === weg.length ? weg : null;
  }

  // ================================================================ 6. Startvorschlag
  const DY_AUS = {O: 0, NO: -1, SO: 1}, DY_EIN = {W: 0, SW: -1, NW: 1};

  /**
   * Spalten aus dem längsten Weg, Zeilen gierig entlang der Gleise. Ein Vorschlag zum
   * Nacharbeiten, kein fertiger Spurplan.
   */
  function vorschlagAnordnung(topo, seite, wahl, {erstzeile = 1} = {}) {
    const aus = {}, ein = {};
    for (const id of Object.keys(topo.knoten)) { aus[id] = []; ein[id] = []; }
    for (const e of Object.values(topo.kanten)) {
      const [s, t] = seite[`${e.a.knoten}.${e.a.port}`] === "O" ? [e.a, e.b] : [e.b, e.a];
      aus[s.knoten].push({s, t, e});
      ein[t.knoten].push({s, t, e});
    }
    // topologische Reihenfolge (Kahn); Kreise darf es nach den Schnitten nicht mehr geben
    const grad = Object.fromEntries(Object.keys(topo.knoten).map(id => [id, ein[id].length]));
    const reihe = Object.keys(grad).filter(id => grad[id] === 0).sort();
    for (let i = 0; i < reihe.length; i++) {
      for (const {t} of aus[reihe[i]]) if (--grad[t.knoten] === 0) reihe.push(t.knoten);
    }
    for (const id of Object.keys(grad)) if (!reihe.includes(id)) reihe.push(id);

    const spalte = {}, zeile = {}, belegt = new Set();
    const anker = (id, port) => wahl[id]?.anker[port];
    for (const id of reihe) {
      let s = 0;
      for (const {s: q, t, e} of ein[id]) {
        s = Math.max(s, (spalte[q.knoten] ?? 0) + (e.laenge > 0 || anker(q.knoten, q.port) !== "O" ? 2 : 1));
        void t;
      }
      spalte[id] = s;
    }
    let naechsteFreieZeile = erstzeile;
    for (const id of reihe) {
      let gewuenscht = null;
      for (const {s: q, t} of ein[id]) {
        if (zeile[q.knoten] === undefined) continue;
        gewuenscht = zeile[q.knoten] + (DY_AUS[anker(q.knoten, q.port)] ?? 0) + (DY_EIN[anker(t.knoten, t.port)] ?? 0);
        break;
      }
      if (gewuenscht === null) gewuenscht = naechsteFreieZeile;
      gewuenscht = Math.max(erstzeile, gewuenscht);
      let z = gewuenscht;
      for (let d = 0; belegt.has(sl(spalte[id], z)); d++) z = gewuenscht + (d % 2 ? -(d + 1) / 2 : (d + 2) / 2);
      zeile[id] = Math.max(erstzeile, z);
      belegt.add(sl(spalte[id], zeile[id]));
      naechsteFreieZeile = Math.max(naechsteFreieZeile, zeile[id] + 2);
    }
    // Spalten so weit auseinander, dass der Router die Höhenwechsel schafft
    for (const id of reihe) {
      for (const {s: q, t, e} of ein[id]) {
        const spurAus = zeile[q.knoten] + (DY_AUS[anker(q.knoten, q.port)] ?? 0);
        const spurEin = zeile[id] + (DY_EIN[anker(t.knoten, t.port)] ?? 0);
        const noetig = (spalte[q.knoten] ?? 0) + 1 + Math.abs(spurEin - spurAus) +
          (Math.abs(spurEin - spurAus) || e.laenge > 0 ? 1 : 0);
        spalte[id] = Math.max(spalte[id], noetig);
      }
    }
    // doppelt belegte Felder nach rechts schieben
    const besetzt = new Set();
    for (const id of reihe) {
      while (besetzt.has(sl(spalte[id], zeile[id]))) spalte[id]++;
      besetzt.add(sl(spalte[id], zeile[id]));
    }
    const platz = {};
    for (const id of reihe) platz[id] = {x: spalte[id] + 1, y: zeile[id]};
    return platz;
  }

  // ================================================================ 7. Spurplan
  /** Begriff des Planers → Begriff des Stelltischs (Sh 0 ist dort der Halt eines Sperrsignals). */
  const PLANER_BEGRIFF = {hp0: "Hp0", sh0: "Hp0", hp1: "Hp1", ks1: "Hp1", ks2: "Hp1", hp2: "Hp2", sh1: "Sh1",
                          vr0: "Vr0", vr1: "Vr1", vr2: "Vr2", zs1: "Zs1"};
  /** Hauptsperrsignal (Ausfahrsignal), Sperrsignal, Vorsignal oder Hauptsignal. */
  const signalFamilie = typ => /^hp-sh/.test(typ) ? "hp-sh" : /^ls/.test(typ) ? "ls" : /^vr/.test(typ) ? "vr" : "hp";
  const mitVorsignal = typ => /^vr|-vr/.test(typ);

  /** Was eine Signalform am Stelltisch zeigen kann – die Auswahl für die Decoder-Belegung. */
  function formBegriffe(typ) {
    const haupt = {hp: ["Hp0", "Hp1", "Hp2", "Zs1"], "hp-sh": ["Hp0", "Hp1", "Hp2", "Sh1", "Zs1"], ls: ["Hp0", "Sh1"], vr: []};
    return [...haupt[signalFamilie(typ)], ...(mitVorsignal(typ) ? ["Vr0", "Vr1", "Vr2"] : [])];
  }

  /**
   * Decoder-Belegung: Platz i → Adresse ⌊i/2⌋ (die eingetragene oder fortlaufend ab der ersten), rot bei
   * geradem i, grün bei ungeradem. "" lässt einen Platz frei. Standard wie bei Märklin: Halt und Fahrt auf
   * der ersten Adresse; beim Ausfahrsignal (Hauptsperrsignal) Sh 1 rot und Hp 2 grün auf der zweiten,
   * beim Hauptsignal Hp 2 grün auf der zweiten; ein Vorsignal am Mast auf den Adressen danach.
   */
  function signalBelegung(k) {
    const typ = signaltyp(k), familie = signalFamilie(typ);
    const vr = ["Vr0", "Vr1", "", "Vr2"];
    if (familie === "vr") return vr;
    if (familie === "ls") return ["Hp0", "Sh1"];
    const hp2 = planerBelegung(k).includes("Hp2");
    const haupt = familie === "hp-sh" ? ["Hp0", "Hp1", "Sh1", "Hp2"] : hp2 ? ["Hp0", "Hp1", "", "Hp2"] : ["Hp0", "Hp1"];
    return mitVorsignal(typ) ? [...haupt, ...(haupt.length === 2 ? ["", ""] : []), ...vr] : haupt;
  }

  /** Die Begriffe in der Reihenfolge des Planers – so hat der Stelltisch sie früher belegt. */
  const planerBelegung = k => (k.signal?.begriffe || []).map(b => PLANER_BEGRIFF[String(b).toLowerCase()] || "");

  /** Adresse -1 = virtuell: das Gerät gibt es nur im Stellwerk (kein Decoder, keine Befehle). */
  const istVirtuell = adressen => adressen?.[0] === -1;

  /** Die j-te Adresse eines Decoders: wie eingetragen, sonst fortlaufend ab der ersten. */
  const decoderAdresse = (adressen, j) => adressen[j] ?? (adressen[0] ? adressen[0] + j : null);

  /** Begriff → Stellbefehle [[protokoll, adresse, 0 rot | 1 grün]] nach der Decoder-Belegung. */
  function signalBegriffe(k, protokoll, belegung = signalBelegung(k)) {
    const begriffe = {};
    belegung.forEach((b, i) => {
      const adr = decoderAdresse(k.adressen, Math.floor(i / 2));
      if (b && adr && !begriffe[b]) begriffe[b] = [[protokoll, adr, i % 2]];
    });
    return begriffe;
  }

  /** Rot und Grün tauschen – für eine Weiche, deren Antrieb andersherum angeschlossen ist. */
  const umpolen = befehle => Object.fromEntries(Object.entries(befehle).map(([lage, liste]) =>
    [lage, liste.map(([p, adr, st]) => [p, adr, st ? 0 : 1])]));

  /**
   * Was ein Knoten schaltet: eine Weiche je Lage (umgepolt: Rot und Grün getauscht), ein Signal je Begriff
   * (nach der Decoder-Belegung). Der Editor zeigt und testet damit genau, was der Stelltisch sendet.
   */
  function stellbefehle(k, lageZuZustand, {protokoll = "mm", umgepolt = false, belegung = null} = {}) {
    if (istVirtuell(k.adressen)) return {};          // Adresse -1: nur im Stellwerk, es wird nichts gesendet
    if (k.typ === "signal") return signalBegriffe(k, protokoll, belegung || signalBelegung(k));
    if (!["weiche", "dreiweg", "dkw", "ekw"].includes(k.typ)) return {};
    const befehle = weichenBefehle(k, lageZuZustand, protokoll);
    return umgepolt ? umpolen(befehle) : befehle;
  }

  /** Märklin-Zählweise: gerade = grün (1), abzweigend = rot (0). Dreiweg: zwei Antriebe. */
  function weichenBefehle(k, lageZuZustand, protokoll) {
    const adr = k.adressen[0];
    if (!adr) return {};
    const befehle = {};
    for (const [lage, zustand] of Object.entries(lageZuZustand)) {
      if (k.typ === "dreiweg") {
        const zweite = decoderAdresse(k.adressen, 1);
        const route = k.routen.find(r => r.zustand === zustand);
        if (lage === "gerade" || Math.abs(route?.winkel ?? 0) < 1) befehle[lage] = [[protokoll, adr, 1], [protokoll, zweite, 1]];
        else befehle[lage] = (route.winkel < 0) ? [[protokoll, adr, 0]] : [[protokoll, zweite, 0]];
      } else if (lage.startsWith("abzweig-")) {
        // Y-Weiche: kein gerader Strang – die Grundstellung des Planers ist grün
        befehle[lage] = [[protokoll, adr, zustand === k.standard ? 1 : 0]];
      } else {
        // Märklin: im Planer gerade = grün – auch wenn der Stelltisch die Stränge getauscht zeichnet
        const gerade = planerGerade(k), route = k.routen.find(r => r.zustand === zustand);
        befehle[lage] = [[protokoll, adr, (gerade.size ? gerade.has(route) : lage === "gerade") ? 1 : 0]];
      }
    }
    return befehle;
  }

  /**
   * Spurplan für den Stelltisch. zustand: {topo (mit Schnitten), platz (mit kachel/anker),
   * wege, namen, protokolle, standardProtokoll, umgepolt, belegungen, verhalten ({Knoten: Angaben fürs Stellwerk, z. B. durchrutschweg}), raster, bahnsteige, beschriftungen, name,
   * anzeiger (Ausstattung gerader Gleisfelder), feldnamen, ohneFreimeldung (Kanten), kacheln,
   * melder ({"k:<Kante>" | "n:<Knoten>": ["ADRESSE/Kanal", …]} – Gleismelder je Gleisabschnitt der Topologie)}
   * farben ({Feld: Feldfarbe}), nurImPlan ({Feld: true} – Gruppentastenfeld, das nicht in die Leiste wandert)
   * Gleisfelder tragen `kante`; Gleisabschnitte mit Meldern stehen in `gleisabschnitte`, nicht als Felder.
   */
  function alsSpurplan(z) {
    const felder = [], elemente = {};
    for (const [id, p] of Object.entries(z.platz)) {
      const k = z.topo.knoten[id];
      if (!k) continue;
      const name = z.namen?.[id] || standardName(k);
      const wie = {protokoll: z.protokolle?.[id] || z.standardProtokoll || "mm",
                   umgepolt: (z.umgepolt || []).includes(id), belegung: z.belegungen?.[id]};
      felder.push({x: p.x, y: p.y, k: p.kachel, id});
      if (["weiche", "dreiweg", "dkw", "ekw"].includes(k.typ)) {
        elemente[id] = {art: k.typ, name, ...(istVirtuell(k.adressen) ? {virtuell: true} : {}),
                        befehle: stellbefehle(k, p.lageZuZustand || {}, wie),
                        langsam: langsameLagen(k, p.lageZuZustand || {}),
                        zustaende: p.lageZuZustand || {}, quelle: k.quelle};
      } else if (k.typ === "signal") {
        elemente[id] = {art: "signal", name, ...(istVirtuell(k.adressen) ? {virtuell: true} : {}),
                        begriffe: stellbefehle(k, {}, wie), quelle: k.quelle};
      } else if (k.typ === "anschluss") {
        elemente[id] = {art: "anschluss", name: k.schnitt.name, schnitt: k.schnitt.kante};
      } else {
        elemente[id] = {art: "ziel", name};
      }
      Object.assign(elemente[id], z.verhalten?.[id]);
    }
    let zielNr = 0;
    const kreuzBei = new Map((z.kreuzungen || []).map(k => [sl(k.x, k.y), k]));
    const ohneGm = new Set(z.ohneFreimeldung || []);
    for (const [kid, weg] of Object.entries(z.wege || {})) {
      for (const [i, t] of weg.entries()) {
        const zelle = sl(t.x, t.y), kr = kreuzBei.get(zelle);
        if (kr) {                                  // Gleise kreuzen sich ohne Verbindung: das Feld gehört dem oberen
          const f = kreuzungsfeld(z.wege, kr, z.obenLiegt);
          if (f.kante === kid) felder.push({x: t.x, y: t.y, k: f.ueberfuehrung || !ohneGm.has(kid) ? f.kachel : ohneFreimeldung(f.kachel),
                                            kanten: [f.kante, f.unten]});
          continue;
        }
        const zt = z.zieltasten?.[zelle], anz = z.anzeiger?.[zelle];
        if (anz && t.kachel === "gleis_W-O") {     // Ausstattung: Zusatzanzeiger, Gleistaste, Erlaubnisfeld, BÜ …
          const meta = z.kacheln?.[anz], name = z.feldnamen?.[zelle] || null;
          if (meta && (MIT_ELEMENT.has(meta.art) || meta.gleistaste)) {
            const id = `A@${zelle}`;
            felder.push({x: t.x, y: t.y, k: anz, id, kante: kid});
            elemente[id] = {art: meta.art, name: name || (meta.art === "ziel" ? `Z${++zielNr}` : "")};
            const adr = z.feldAdressen?.[id]?.[0];
            if (adr === -1 && (meta.art === "gleissperre" || meta.art === "bue")) elemente[id].virtuell = true;
            // Gleissperre, Bahnübergang: ein Decoder (grün = ab / geschlossen)
            if (adr > 0 && (meta.art === "gleissperre" || meta.art === "bue")) elemente[id].adresse = [z.protokolle?.[id] || z.standardProtokoll || "mm", adr];
          } else felder.push({x: t.x, y: t.y, k: anz, kante: kid, ...(name ? {text: name} : {})});
          continue;
        }
        const bau = kunstbauKachel(weg, i, z.kunstbauten);
        if (zt && ZIELTASTE[t.kachel]) {
          const id = `Z@${zelle}`;
          felder.push({x: t.x, y: t.y, k: zielKachel(t.kachel, zt), id, kante: kid});
          elemente[id] = {art: "ziel", name: zt.name || `${zt.rangier ? "R" : "Z"}${++zielNr}`};
        } else if (bau) {
          felder.push({x: t.x, y: t.y, k: bau, kante: kid});
        } else {
          felder.push({x: t.x, y: t.y, k: ohneGm.has(kid) ? ohneFreimeldung(t.kachel) : t.kachel, kante: kid});
        }
      }
    }
    for (const b of z.beschriftungen || []) {
      felder.push({x: b.x, y: b.y, k: "beschriftung", text: b.text, ...(b.breite > 1 ? {breite: b.breite} : {})});
    }
    for (const [zelle, k] of Object.entries(z.tasten || {})) { const [x, y] = zelle.split(",").map(Number); felder.push({x, y, k, ...(z.nurImPlan?.[zelle] ? {imPlan: true} : {})}); }
    const belegt = new Set(felder.map(f => sl(f.x, f.y)));
    // Bahnsteig, Pfeil und Farbe gehören zum Feld; auf leeren (auch von einem Schild verdeckten) Feldern trägt sie eine leere Kachel
    const merkmal = zelle => {
      const m = {};
      if (z.bahnsteige?.[zelle]) m.bahnsteig = z.bahnsteige[zelle];
      if (z.pfeile?.[zelle]) m.pfeil = z.pfeile[zelle];
      if (z.farben?.[zelle]) m.farbe = z.farben[zelle];
      return m;
    };
    for (const f of felder) Object.assign(f, merkmal(sl(f.x, f.y)));
    for (const zelle of new Set([...Object.keys(z.bahnsteige || {}), ...Object.keys(z.pfeile || {}), ...Object.keys(z.farben || {})])) {
      if (belegt.has(zelle)) continue;
      const [x, y] = zelle.split(",").map(Number);
      felder.push({x, y, k: "leer", ...merkmal(zelle)});
    }
    // Gleisabschnitte der Topologie mit ihren Gleismeldern – nur, was auf dem Tisch liegt und Freimeldung hat
    const gleisabschnitte = {};
    for (const [teil, kanaele] of Object.entries(z.melder || {})) {
      const ref = teil.slice(2), da = teil.startsWith("k:") ? !!z.wege?.[ref] && !ohneGm.has(ref) : teil.startsWith("n:") && !!z.platz[ref];
      if (da && kanaele?.length) gleisabschnitte[teil] = {name: teilName(z, teil), melder: [...kanaele]};
    }
    return {format: 1, name: z.name || "Spurplan", raster: z.raster, felder, elemente,
            ...(Object.keys(gleisabschnitte).length ? {gleisabschnitte} : {})};
  }

  const TEILART = {weiche: "Weiche", dreiweg: "Weiche", dkw: "DKW", ekw: "EKW", kreuzung: "Kreuzung", signal: "Signal",
                   prellbock: "Gleisende", ende: "Gleisende", anschluss: "Strecke"};
  /** Name eines Gleisabschnitts: „Gleis A ↔ 3“ für eine Verbindung, „Weiche 3“ für einen Knoten. */
  function teilName(z, teil) {
    const ref = teil.slice(2), knotenName = id => z.namen?.[id] || standardName(z.topo.knoten[id] || {id});
    if (teil.startsWith("k:")) {
      const e = z.topo.kanten?.[ref];
      return e ? `Gleis ${knotenName(e.a.knoten)} ↔ ${knotenName(e.b.knoten)}` : ref;
    }
    const k = z.topo.knoten[ref];
    return k ? `${TEILART[k.typ] || k.typ} ${knotenName(ref)}` : ref;
  }

  /** Gleiskacheln, die eine Zieltaste tragen können, und ihre Form mit Taste. */
  const ZIELTASTE = {"gleis_W-O": "zieltaste_W-O", "gleis_NW-SO": "zieltaste_NW-SO", "gleis_SW-NO": "zieltaste_SW-NO",
                     "gleis_N-S": "zieltaste_N-S"};
  /** Dasselbe als Rangierziel: graue Taste ohne Punkt, dort enden nur Rangierstraßen. */
  const RANGIERZIEL = Object.fromEntries(Object.entries(ZIELTASTE).map(([g, z]) => [g, z.replace("zieltaste", "rangierziel")]));
  /** Kachel einer Zieltaste auf dem Gleisstück `kachel` (oder undefined, wenn keine passt). */
  /** Kachel der Zieltaste auf einem Gleis; beim Rangierziel mit Seite (`oben`) und Richtung (`gegen`) der Ra 10. */
  const zielKachel = (kachel, zt) => {
    const n = (zt?.rangier ? RANGIERZIEL : ZIELTASTE)[kachel];
    if (!n || !zt?.rangier) return n;
    const [stamm, ri] = n.split("_");
    return `${stamm}${zt.oben ? "-oben" : ""}_${zt.gegen ? ri.split("-").reverse().join("-") : ri}`;
  };

  /** Dieselbe Gleiskachel ohne Gleismelder (Kettenband) – für Verbindungen, die keine Gleisfreimeldung haben. */
  const ohneFreimeldung = kachel => /^(gleis|knick|bogen)_/.test(kachel || "") ? kachel.replace("_", "-ohne-freimeldung_") : kachel;

  /** Ausstattung eines geraden Gleisfeldes, die ein Element braucht (Taste, Lage, Begriff). */
  const MIT_ELEMENT = new Set(["ziel", "gleissperre", "bue", "erlaubnis"]);

  function standardName(k) {
    if (k.typ === "anschluss") return k.schnitt?.name || "Strecke";
    return k.id;
  }

  const Topologie = {importiereOmrp, mitSchnitten, orientiere, wendeKanten, vorschlagSchnitte, typSchluessel, bauform, abzweigSeite, drehVariante, drehAnker,
                     langsameLagen, planerGerade, portGruppen, kachelVarianten,
                     gespiegelt, signaltyp, signalformen, SIGNALTYPEN, verlegeAlle, eckpunkt, vorschlagAnordnung, alsSpurplan,
                     signalBegriffe, signalBelegung, planerBelegung, formBegriffe, signalFamilie, stellbefehle,
                     weichenBefehle, decoderAdresse, istVirtuell, kantenId, ZIELTASTE, RANGIERZIEL, zielKachel, ohneFreimeldung, kunstbauKachel, kreuzungsfeld, GERADE,
                     teilName};
  if (typeof module !== "undefined" && module.exports) module.exports = Topologie;
  else wurzel.Topologie = Topologie;
})(typeof globalThis !== "undefined" ? globalThis : this);
