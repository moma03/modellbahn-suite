// Aufruf: node --test app/test/   (aus dem Ordner Stellwerk)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../topologie.js");
const Kern = require("../kern.js");

const STELLWERK = path.join(__dirname, "..", "..");
const KACHELN = JSON.parse(fs.readFileSync(path.join(STELLWERK, "kacheln", "kacheln.json"), "utf8")).kacheln;
const OVAL = JSON.parse(fs.readFileSync(path.join(STELLWERK, "app", "beispiel-oval.topology.json"), "utf8"));
const NACHBAR = {W: [-1, 0, "O"], O: [1, 0, "W"], NW: [-1, -1, "SO"], NO: [1, -1, "SW"], SW: [-1, 1, "NO"], SO: [1, 1, "NW"],
                 N: [0, -1, "S"], S: [0, 1, "N"]};

/** Der ganze Weg vom Import bis zum Spurplan, wie ihn der Editor geht. */
function baue(daten) {
  const basis = T.importiereOmrp(daten);
  const {schnitte} = T.vorschlagSchnitte(basis);
  const topo = T.mitSchnitten(basis, schnitte);
  const o = T.orientiere(topo);
  const wahl = {};
  for (const k of Object.values(topo.knoten)) wahl[k.id] = T.kachelVarianten(k, o.seite, KACHELN)[0];
  const lage = T.vorschlagAnordnung(topo, o.seite, wahl);
  const platz = {};
  let spalten = 0, zeilen = 0;
  for (const [id, p] of Object.entries(lage)) {
    platz[id] = {...p, ...wahl[id]};
    spalten = Math.max(spalten, p.x + 2);
    zeilen = Math.max(zeilen, p.y + 2);
  }
  const raster = {spalten, zeilen};
  const {wege, offen} = T.verlegeAlle({raster, platz, kanten: topo.kanten, seite: o.seite});
  const plan = T.alsSpurplan({topo, platz, wege, raster, standardProtokoll: "mm"});
  return {basis, schnitte, topo, o, wahl, platz, wege, offen, plan};
}

test("Import: Signale werden zu Knoten auf ihrer Kante, ein Signal ohne Ort fällt mit Hinweis heraus", () => {
  const t = T.importiereOmrp(OVAL);
  assert.equal(Object.keys(t.knoten).length, 5);            // 2 Weichen + 3 gestellte Signale
  assert.equal(Object.keys(t.kanten).length, 6);            // Ring, Gleis 1 dreigeteilt, Gleis 2 zweigeteilt
  assert.equal(t.knoten.p1.typ, "weiche");
  assert.equal(t.knoten.s1.typ, "signal");
  assert.match(t.hinweise.join(), /s4/);
  const laenge = Object.values(t.kanten).filter(e => e.id.includes("s1") || e.id.includes("s3"))
    .reduce((s, e) => s + e.laenge, 0);
  assert.ok(Math.abs(laenge - 736.6) < 0.01, "Gleis 1 behält seine Länge");
});

test("Import: fremde Formate und unbekannte Versionen werden abgelehnt", () => {
  assert.throws(() => T.importiereOmrp({format: "irgendwas"}), /omrp-topology/);
  assert.throws(() => T.importiereOmrp({...OVAL, formatVersion: 99}), /Formatversion 99/);
});

test("Ein Oval braucht genau einen Schnitt, und der liegt auf dem langen Rückweg", () => {
  const t = T.importiereOmrp(OVAL);
  const {schnitte, orientierung} = T.vorschlagSchnitte(t);
  assert.equal(schnitte.length, 1);
  assert.equal(schnitte[0].kante, "p1.a~p6.a");
  assert.equal(schnitte[0].art, "kreis");
  assert.equal(orientierung.konflikt, null);
});

test("Orientierung folgt der Platte: links bleibt links", () => {
  const {o} = baue(OVAL);
  assert.equal(o.seite["p1.a"], "W");       // Spitze der linken Weiche zeigt nach links
  assert.equal(o.seite["p6.a"], "O");       // Spitze der rechten Weiche nach rechts
});

test("Kachelwahl: Abzweig auf der Seite, auf der er auf der Platte liegt, Signale in Fahrtrichtung", () => {
  const {wahl} = baue(OVAL);
  assert.equal(wahl.p1.kachel, "weiche_W-O-SO");
  assert.deepEqual(wahl.p1.lageZuZustand, {gerade: "straight", abzweig: "diverging"});
  assert.equal(wahl.p6.kachel, "weiche_O-W-SW");
  assert.equal(wahl.s1.kachel, "signal-hp_O");     // forward: von p1 nach p6, also nach Osten
  assert.equal(wahl.s3.kachel, "signal-hp_W");     // backward
  for (const [id, w] of Object.entries(wahl).filter(([id]) => id.startsWith("S:"))) {
    assert.doesNotMatch(w.kachel, /-ziel/, `Streckenanschluss ${id} ohne Zieltaste, solange keiner sie wählt`);
    assert.match(w.kachel, /^anschluss-ende_/, "ohne Pfeil: schlichtes Ende");
  }
});

test("Streckenanschluss: Pfeil nur auf Wunsch am Schnitt (pfeil: true), sonst das schlichte Ende", () => {
  const {basis, schnitte, o} = baue(OVAL);
  const ids = pfeil => {
    const topo = T.mitSchnitten(basis, schnitte.map(s => ({...s, ...(pfeil ? {pfeil: true} : {})})));
    return Object.values(topo.knoten).filter(k => k.typ === "anschluss")
      .map(k => T.kachelVarianten(k, o.seite, KACHELN).map(v => v.kachel));
  };
  for (const liste of ids(false)) {
    assert.ok(liste.length && liste.every(n => /^anschluss-ende(-ziel)?_/.test(n)), "nur schlichte Enden zur Wahl");
    assert.match(liste[0], /^anschluss-ende_/);
  }
  for (const liste of ids(true)) {
    assert.ok(liste.length && liste.every(n => /^anschluss(-zu|-beide)?(-ziel)?_/.test(n)), "nur Pfeil-Kacheln zur Wahl");
    assert.match(liste[0], /^anschluss(-zu|-beide)?_/);
  }
  const ende = Object.values(KACHELN).filter(m => m.art === "anschluss" && m.pfeil === "ende");
  assert.equal(ende.length, 24, "alle Lagen, mit und ohne Zieltaste");
});

test("Startvorschlag und Router verlegen das ganze Oval, und jeder Anschluss passt zum Nachbarn", () => {
  const {offen, plan} = baue(OVAL);
  assert.deepEqual(offen, {});
  const felder = new Map(plan.felder.map(f => [`${f.x},${f.y}`, f]));
  for (const f of plan.felder) {
    const m = KACHELN[f.k];
    for (const v of m.verbindungen) {
      for (const anker of [v.a, v.b]) {
        if (!anker) continue;
        const [dx, dy, gegen] = NACHBAR[anker];
        const n = felder.get(`${f.x + dx},${f.y + dy}`);
        assert.ok(n, `${f.k} bei ${f.x},${f.y}: kein Nachbar an ${anker}`);
        const nm = KACHELN[n.k];
        assert.ok(nm.verbindungen.some(w => w.a === gegen || w.b === gegen),
                  `${f.k} bei ${f.x},${f.y} → ${n.k}: Anschluss ${gegen} fehlt`);
      }
    }
  }
});

test("Spurplan: Weichen und Signale bekommen Befehle nach der Märklin-Zählweise", () => {
  const {plan} = baue(OVAL);
  assert.deepEqual(plan.elemente.p1.befehle, {gerade: [["mm", 1, 1]], abzweig: [["mm", 1, 0]]});
  // Hauptsignal mit Hp 2 (Märklin): Hp 0 rot und Hp 1 grün auf der ersten Adresse, Hp 2 grün auf der zweiten
  assert.deepEqual(plan.elemente.s1.begriffe, {Hp0: [["mm", 21, 0]], Hp1: [["mm", 21, 1]], Hp2: [["mm", 22, 1]]});
  const anschluesse = Object.values(plan.elemente).filter(e => e.art === "anschluss");
  assert.equal(anschluesse.length, 2);
  assert.equal(anschluesse[0].schnitt, anschluesse[1].schnitt);
});

// Weiche w: Spitze a an ein Gleisende, beide Stränge b und c miteinander verbunden
const KEHRSCHLEIFE = {
    format: "omrp-topology", formatVersion: 1, name: "Kehrschleife",
    nodes: [
      {type: "turnout", id: "w", piece: "x/1", article: "1", name: "Weiche", states: ["straight", "diverging"],
       defaultState: "straight", addresses: [3],
       ports: [{name: "a", at: {x: 0, y: 0, angle: 180}}, {name: "b", at: {x: 188, y: 0, angle: 0}},
               {name: "c", at: {x: 180, y: 39, angle: 24}}],
       routes: [{from: "a", to: "b", state: "straight", lengthMm: 188, turnDeg: 0},
                {from: "a", to: "c", state: "diverging", lengthMm: 185, turnDeg: 24}]},
      {type: "end", id: "e", end: "open", piece: null, ports: [{name: "a", at: {x: -500, y: 0, angle: 0}}]},
    ],
    edges: [
      {id: "e.a~w.a", from: {node: "e", port: "a"}, to: {node: "w", port: "a"}, lengthMm: 500, pieces: []},
      {id: "w.b~w.c", from: {node: "w", port: "b"}, to: {node: "w", port: "c"}, lengthMm: 2400, pieces: []},
    ],
    signals: [], features: [],
};

test("Eine Kehrschleife wird als Widerspruch erkannt und geschnitten", () => {
  const t = T.importiereOmrp(KEHRSCHLEIFE);
  const {schnitte, orientierung} = T.vorschlagSchnitte(t);
  assert.equal(schnitte.length, 1);
  assert.equal(schnitte[0].kante, "w.b~w.c");
  assert.equal(schnitte[0].art, "kehrschleife");
  assert.equal(orientierung.konflikt, null);
});

/** Prüft, dass ein Weg lückenlos von Anschluss zu Anschluss läuft. */
function pruefeWeg(weg, start, ziel) {
  let [x, y] = [start.x, start.y], aus = start.anker;
  for (const t of weg) {
    const [dx, dy, ein] = NACHBAR[aus];
    assert.deepEqual([t.x, t.y], [x + dx, y + dy], "Weg springt");
    assert.equal(t.anker[0], ein, `falscher Eintritt bei ${t.x},${t.y}`);
    const m = KACHELN[t.kachel];
    assert.ok(m.verbindungen.some(v => [v.a, v.b].sort().join() === [...t.anker].sort().join()), `${t.kachel} passt nicht`);
    [x, y, aus] = [t.x, t.y, t.anker[1]];
  }
  const [dx, dy, ein] = NACHBAR[aus];
  assert.deepEqual([x + dx, y + dy, ein], [ziel.x, ziel.y, ziel.anker], "kommt nicht am Ziel an");
}

const kante = {k: {id: "k", a: {knoten: "u", port: "o"}, b: {knoten: "v", port: "w"}, laenge: 100}};
const seite = {"u.o": "O", "v.w": "W"};

test("Router: gerade Strecke, und ein zugestelltes Feld wird umfahren", () => {
  const raster = {spalten: 10, zeilen: 5};
  const platz = {u: {x: 1, y: 2, anker: {o: "O"}}, v: {x: 6, y: 2, anker: {w: "W"}}};
  const frei = T.verlegeAlle({raster, platz, kanten: kante, seite});
  assert.equal(frei.wege.k.length, 4);
  assert.ok(frei.wege.k.every(z => z.y === 2 && z.kachel === "gleis_W-O"));

  const umweg = T.verlegeAlle({raster, platz, kanten: kante, seite, gesperrt: new Set(["4,2"])});
  assert.ok(!umweg.wege.k.some(z => z.x === 4 && z.y === 2));
  pruefeWeg(umweg.wege.k, {x: 1, y: 2, anker: "O"}, {x: 6, y: 2, anker: "W"});
});

test("Router: ein Wegpunkt macht aus der Geraden eine S-Kurve", () => {
  const raster = {spalten: 12, zeilen: 5};
  const platz = {u: {x: 1, y: 2, anker: {o: "O"}}, v: {x: 9, y: 2, anker: {w: "W"}}};
  const {wege} = T.verlegeAlle({raster, platz, kanten: kante, seite, wegpunkte: {k: [{x: 5, y: 0}]}});
  assert.ok(wege.k.some(z => z.x === 5 && z.y === 0), "läuft durch den Wegpunkt");
  assert.ok(wege.k.every(z => !z.kachel.startsWith("bogen")), "ohne 90°-Bögen");
  pruefeWeg(wege.k, {x: 1, y: 2, anker: "O"}, {x: 9, y: 2, anker: "W"});
});

test("Router: liegt das Ziel links, läuft das Gleis in U-Bögen herum – ohne Platz geht es nicht", () => {
  const platz = {u: {x: 6, y: 1, anker: {o: "O"}}, v: {x: 2, y: 1, anker: {w: "W"}}};
  const {wege} = T.verlegeAlle({raster: {spalten: 10, zeilen: 5}, platz, kanten: kante, seite});
  assert.ok(wege.k.filter(z => z.kachel.startsWith("bogen")).length >= 4, "zwei U-Bögen");
  pruefeWeg(wege.k, {x: 6, y: 1, anker: "O"}, {x: 2, y: 1, anker: "W"});

  const eng = T.verlegeAlle({raster: {spalten: 10, zeilen: 1}, platz: {u: {...platz.u, y: 0}, v: {...platz.v, y: 0}}, kanten: kante, seite});
  assert.equal(eng.offen.k, "kein-weg");
});

test("Kehrschleife als liegendes U statt Schnitt", () => {
  const daten = JSON.parse(JSON.stringify(KEHRSCHLEIFE));
  const t = T.importiereOmrp(daten);
  const o = T.orientiere(t, {}, new Set(["w.b~w.c"]));
  assert.equal(o.konflikt, null);
  assert.equal(o.seite["w.b"], o.seite["w.c"], "beide Stränge zeigen zur selben Seite");
  const wahl = {};
  for (const k of Object.values(t.knoten)) wahl[k.id] = T.kachelVarianten(k, o.seite, KACHELN)[0];
  const platz = {w: {x: 3, y: 1, ...wahl.w}, e: {x: 1, y: 1, ...wahl.e}};
  const {wege, offen} = T.verlegeAlle({raster: {spalten: 9, zeilen: 5}, platz, kanten: t.kanten, seite: o.seite});
  assert.deepEqual(offen, {});
  assert.ok(wege["w.b~w.c"].some(z => z.kachel.startsWith("bogen")), "die Schleife braucht Bögen");
});

test("Drehen: ein gedrehter Knoten wird in der Gegenrichtung durchfahren, an den Nachbarn entstehen U-Bögen", () => {
  const ende = (id, x, angle) => ({type: "end", id, end: "open", piece: null, ports: [{name: "a", at: {x, y: 0, angle}}]});
  const daten = {format: "omrp-topology", formatVersion: 1, name: "Gerade mit Signal",
                 nodes: [ende("e1", 0, 0), ende("e2", 300, 180)],     // Endanschlüsse zeigen ins Gleis
                 edges: [{id: "e1.a~e2.a", from: {node: "e1", port: "a"}, to: {node: "e2", port: "a"}, lengthMm: 300, pieces: []}],
                 signals: [{id: "s", signal: "db/hp", name: "Hp", kind: "home", form: "light", aspects: ["hp0", "hp1"], addresses: [],
                            location: {edge: "e1.a~e2.a", atMm: 150, direction: "forward", side: "right"}}]};
  const t = T.importiereOmrp(daten);
  const normal = T.orientiere(t, {}, T.wendeKanten(t, [], []));
  assert.equal(T.kachelVarianten(t.knoten.s, normal.seite, KACHELN)[0].kachel, "signal-hp_O");

  const wende = T.wendeKanten(t, [], ["s"]);
  assert.deepEqual([...wende].sort(), ["e1.a~s.a", "e2.a~s.b"], "beide Kanten am gedrehten Signal laufen als U");
  const o = T.orientiere(t, {}, wende);
  assert.equal(o.konflikt, null);
  assert.notEqual(o.seite["s.a"], normal.seite["s.a"], "das Signal zeigt jetzt andersherum");
  const wahl = Object.fromEntries(Object.values(t.knoten).map(k => [k.id, T.kachelVarianten(k, o.seite, KACHELN)[0]]));
  assert.equal(wahl.s.kachel, "signal-hp_W", "gilt weiter für dieselbe Fahrt – auf dem Rückweg also nach links");
  assert.equal(T.wendeKanten(t, ["e1.a~s.a"], ["s"]).has("e1.a~s.a"), false, "gedreht und Kehrschleife heben sich auf");

  // Das Signal liegt auf dem Rückweg eines U: unten, die Enden oben
  const platz = {e1: {x: 1, y: 1, ...wahl.e1}, e2: {x: 7, y: 1, ...wahl.e2}, s: {x: 4, y: 4, ...wahl.s}};
  const {wege, offen} = T.verlegeAlle({raster: {spalten: 10, zeilen: 6}, platz, kanten: t.kanten, seite: o.seite});
  assert.deepEqual(offen, {});
  for (const [kid, weg] of Object.entries(wege)) {
    assert.ok(weg.filter(z => z.kachel.startsWith("bogen")).length >= 2, `${kid} läuft im Bogen hinunter`);
  }
});

test("Spurplan: Pfeile, Bahnsteige, Gruppentasten, Zieltasten und breite Beschriftungen kommen mit", () => {
  const {topo, platz, wege, plan: _} = baue(OVAL);
  const gleis = Object.values(wege).flat().find(t => t.kachel === "gleis_W-O");
  const zelle = `${gleis.x},${gleis.y}`;
  const plan = T.alsSpurplan({topo, platz, wege, raster: {spalten: 20, zeilen: 8}, standardProtokoll: "mm",
    pfeile: {[zelle]: {richtung: "O", lage: "oben"}, "0,7": {richtung: "WO", lage: "mitte"}},
    bahnsteige: {"1,7": "unten"}, tasten: {"5,6": "gt_WGT"}, zieltasten: {[zelle]: {name: "Z9"}},
    beschriftungen: [{x: 2, y: 6, text: "Bf\nAltdorf", breite: 3}]});
  const bei = (x, y) => plan.felder.filter(f => f.x === x && f.y === y);
  assert.deepEqual(bei(gleis.x, gleis.y).map(f => [f.k, f.pfeil?.richtung]), [["zieltaste_W-O", "O"]]);
  assert.equal(plan.elemente[`Z@${zelle}`].name, "Z9");
  assert.deepEqual(bei(0, 7), [{x: 0, y: 7, k: "leer", pfeil: {richtung: "WO", lage: "mitte"}}]);
  assert.deepEqual(bei(1, 7), [{x: 1, y: 7, k: "leer", bahnsteig: "unten"}]);
  assert.deepEqual(bei(5, 6), [{x: 5, y: 6, k: "gt_WGT"}]);
  assert.deepEqual(bei(2, 6), [{x: 2, y: 6, k: "beschriftung", text: "Bf\nAltdorf", breite: 3}]);
});

test("Router: ohne freien Weg führt ein Gleis über ein verlegtes – im Feld liegt die Überführung, das neuere oben", () => {
  const kanten = {
    k1: {id: "k1", a: {knoten: "u1", port: "o"}, b: {knoten: "v1", port: "w"}, laenge: 100},
    k2: {id: "k2", a: {knoten: "u2", port: "o"}, b: {knoten: "v2", port: "w"}, laenge: 100},
  };
  const seite = {"u1.o": "O", "v1.w": "W", "u2.o": "O", "v2.w": "W"};
  // k1 sperrt Zeile 2 von Rand zu Rand – k2 muss von oben nach unten darüber
  const platz = {u1: {x: 0, y: 2, anker: {o: "O"}}, v1: {x: 6, y: 2, anker: {w: "W"}},
                 u2: {x: 2, y: 0, anker: {o: "SO"}}, v2: {x: 6, y: 4, anker: {w: "NW"}}};
  const raster = {spalten: 7, zeilen: 5};
  const r = T.verlegeAlle({raster, platz, kanten, seite});
  assert.deepEqual(r.offen, {});
  assert.ok(r.wege.k1.every(z => z.y === 2 && z.kachel === "gleis_W-O"), "das untere Gleis bleibt verlegt, wie es war");
  assert.equal(r.kreuzungen.length, 1);
  const k = r.kreuzungen[0];
  assert.deepEqual([k.oben, k.unten, k.kachel], ["k2", "k1", "ueberfuehrung_NW-SO_W-O"]);
  assert.ok(KACHELN[k.kachel], "die Kachel gibt es");
  assert.equal(r.wege.k2.find(z => z.x === k.x && z.y === k.y).ueber, "k1");

  const topo = {knoten: {}, kanten};
  const plan = T.alsSpurplan({topo, platz: {}, wege: r.wege, kreuzungen: r.kreuzungen, raster});
  const imFeld = plan.felder.filter(f => f.x === k.x && f.y === k.y);
  assert.deepEqual(imFeld.map(f => f.k), ["ueberfuehrung_NW-SO_W-O"], "ein Feld, eine Kachel – nie beide Gleise übereinander");

  // Wer oben liegt, lässt sich je Feld umdrehen
  const obenLiegt = {[`${k.x},${k.y}`]: "k1"};
  assert.deepEqual(T.kreuzungsfeld(r.wege, k, obenLiegt), {kante: "k1", unten: "k2", kachel: "ueberfuehrung_W-O_NW-SO", ueberfuehrung: true});
  const plan2 = T.alsSpurplan({topo, platz: {}, wege: r.wege, kreuzungen: r.kreuzungen, raster, obenLiegt});
  assert.deepEqual(plan2.felder.filter(f => f.x === k.x && f.y === k.y).map(f => f.k), ["ueberfuehrung_W-O_NW-SO"]);

  // Senkrecht und waagerecht ergeben auch eine Überführung
  const senkrecht = {u1: platz.u1, v1: platz.v1, u2: {x: 3, y: 0, anker: {o: "S"}}, v2: {x: 3, y: 4, anker: {w: "N"}}};
  const r2 = T.verlegeAlle({raster, platz: senkrecht, kanten, seite});
  assert.deepEqual(r2.offen, {});
  assert.match(r2.kreuzungen[0].kachel, /^ueberfuehrung_(N-S_W-O|W-O_N-S)$/);
});

test("Kreuzung ohne passende Überführung: das neuere Gleis ersetzt im Feld das untere", () => {
  const kanten = {
    k1: {id: "k1", a: {knoten: "u1", port: "o"}, b: {knoten: "v1", port: "w"}, laenge: 100},
    k2: {id: "k2", a: {knoten: "u2", port: "o"}, b: {knoten: "v2", port: "w"}, laenge: 100},
  };
  const wege = {
    k1: [0, 1, 2, 3, 4].map(x => ({x, y: 2, kachel: "gleis_W-O", anker: ["W", "O"]})),
    k2: [{x: 1, y: 1, kachel: "gleis_W-O", anker: ["W", "O"]}, {x: 2, y: 1, kachel: "knick_W-SO", anker: ["W", "SO"]},
         {x: 3, y: 2, kachel: "knick_O-NW", anker: ["NW", "O"], ueber: "k1"}],
  };
  const kreuzungen = [{x: 3, y: 2, oben: "k2", unten: "k1", kachel: null}];
  const plan = T.alsSpurplan({topo: {knoten: {}, kanten}, platz: {}, wege, kreuzungen, raster: {spalten: 6, zeilen: 4}});
  assert.deepEqual(plan.felder.filter(f => f.x === 3 && f.y === 2).map(f => f.k), ["knick_O-NW"]);
  assert.deepEqual(plan.felder.filter(f => f.y === 2).map(f => f.x).sort(), [0, 1, 2, 3, 4], "die anderen Felder bleiben");
  // umgedreht: das ältere Gleis bleibt ganz, das neuere ist unterbrochen
  const plan2 = T.alsSpurplan({topo: {knoten: {}, kanten}, platz: {}, wege, kreuzungen, raster: {spalten: 6, zeilen: 4}, obenLiegt: {"3,2": "k1"}});
  assert.deepEqual(plan2.felder.filter(f => f.x === 3 && f.y === 2).map(f => f.k), ["gleis_W-O"]);
});

test("Kunstbauten: Brücke, Tunnel mit Mündern an den Enden, kurzer Tunnel – nur auf geraden Feldern", () => {
  const weg = [0, 1, 2, 3, 4].map(x => ({x, y: 0, kachel: "gleis_W-O", anker: ["W", "O"]}));
  const tunnel = {"1,0": "tunnel", "2,0": "tunnel", "3,0": "tunnel"};
  assert.deepEqual(weg.map((_, i) => T.kunstbauKachel(weg, i, tunnel)),
                   [null, "tunnelmund_W-O", "tunnel_W-O", "tunnelmund_O-W", null]);
  // dieselbe Strecke von rechts nach links verlegt: die Münder bleiben an denselben Enden
  const rueck = weg.slice().reverse().map(t => ({...t, anker: ["O", "W"]}));
  assert.deepEqual(rueck.map((_, i) => T.kunstbauKachel(rueck, i, tunnel)).reverse(),
                   [null, "tunnelmund_W-O", "tunnel_W-O", "tunnelmund_O-W", null]);
  assert.equal(T.kunstbauKachel(weg, 2, {"2,0": "tunnel"}), "tunnel-kurz_W-O");
  assert.equal(T.kunstbauKachel(weg, 2, {"2,0": "bruecke"}), "bruecke_W-O");
  const schraeg = [0, 1, 2].map(i => ({x: i, y: i, kachel: "gleis_NW-SO"}));
  assert.equal(T.kunstbauKachel(schraeg, 1, {"0,0": "tunnel", "1,1": "tunnel"}), "tunnelmund_SO-NW");
  assert.equal(T.kunstbauKachel([{x: 0, y: 0, kachel: "knick_W-SO"}], 0, {"0,0": "bruecke"}), null);
  for (const linie of Object.values(T.GERADE)) {
    const [a, b] = linie.split("-");
    for (const n of [`bruecke_${linie}`, `tunnel_${linie}`, `tunnel-kurz_${linie}`, `tunnelmund_${a}-${b}`, `tunnelmund_${b}-${a}`]) {
      assert.ok(KACHELN[n], n);
    }
    for (const unten of Object.values(T.GERADE)) if (unten !== linie) assert.ok(KACHELN[`ueberfuehrung_${linie}_${unten}`]);
  }
  // im Spurplan
  const plan = T.alsSpurplan({topo: {knoten: {}, kanten: {}}, platz: {}, wege: {k: weg}, raster: {spalten: 5, zeilen: 1}, kunstbauten: tunnel});
  assert.deepEqual(plan.felder.map(f => f.k), ["gleis_W-O", "tunnelmund_W-O", "tunnel_W-O", "tunnelmund_O-W", "gleis_W-O"]);
});

test("Kachelwahl: eine Y-Weiche bekommt die Y-Kachel, eine gewöhnliche Weiche nie", () => {
  const port = (name, x, y, angle) => ({name, at: {x, y, angle}});
  const weiche = (id, routen) => ({type: "turnout", id, piece: "t/w", article: "1", name: "W", states: ["links", "rechts"],
    defaultState: "links", addresses: [9], ports: [port("a", 0, 0, 180), port("b", 100, -20, -12), port("c", 100, 20, 12)], routes: routen});
  const r = (to, state, turnDeg) => ({from: "a", to, state, lengthMm: 100, turnDeg});
  const ende = (id, x, y) => ({type: "end", id, end: "open", piece: null, ports: [port("a", x, y, 180)]});
  const daten = {format: "omrp-topology", formatVersion: 1, nodes: [weiche("y", [r("b", "links", -12), r("c", "rechts", 12)]),
                 ende("e1", -100, 0), ende("e2", 200, -40), ende("e3", 200, 40)],
                 edges: [{id: "e1.a~y.a", from: {node: "e1", port: "a"}, to: {node: "y", port: "a"}, lengthMm: 100, pieces: []},
                         {id: "e2.a~y.b", from: {node: "e2", port: "a"}, to: {node: "y", port: "b"}, lengthMm: 100, pieces: []},
                         {id: "e3.a~y.c", from: {node: "e3", port: "a"}, to: {node: "y", port: "c"}, lengthMm: 100, pieces: []}]};
  const t = T.importiereOmrp(daten);
  const o = T.orientiere(t);
  const v = T.kachelVarianten(t.knoten.y, o.seite, KACHELN);
  assert.match(v[0].kachel, /^weiche-y_/);
  const befehle = T.weichenBefehle(t.knoten.y, v[0].lageZuZustand, "mm");
  assert.deepEqual(Object.values(befehle).map(b => b[0][2]).sort(), [0, 1], "eine Lage grün, eine rot");

  const normal = T.importiereOmrp({...daten, nodes: [weiche("y", [r("b", "links", 0), r("c", "rechts", 24)]), ...daten.nodes.slice(1)]});
  const vn = T.kachelVarianten(normal.knoten.y, T.orientiere(normal).seite, KACHELN);
  assert.ok(!/^weiche-y/.test(vn[0].kachel) && !/steil|_N$|_S$/.test(vn[0].kachel), `gewöhnliche Weiche: ${vn[0].kachel}`);
});

test("Signale: Form aus den Begriffen des Planers, links- oder rechtsstehend, alle SMF-Formen im Kachelsatz", () => {
  const sig = (art, begriffe, seite = "right") => ({id: "s", typ: "signal", ports: {a: {at: null}, b: {at: null}}, adressen: [],
    routen: [{von: "a", nach: "b", zustand: null, winkel: 0, laenge: 0}], signal: {art, begriffe, vorwaerts: true, seite}});
  assert.equal(T.signaltyp(sig("home", ["hp0", "hp1", "hp2"])), "hp");
  assert.equal(T.signaltyp(sig("home", ["hp0", "hp1", "vr0", "vr1"])), "hp-vr");
  assert.equal(T.signaltyp(sig("home", ["hp0", "hp1", "sh1"])), "hp-sh");
  assert.equal(T.signaltyp(sig("home", ["hp0", "hp1", "sh1", "vr0", "vr1"])), "hp-sh-vr");
  assert.equal(T.signaltyp(sig("combined", ["hp0", "ks1", "ks2"])), "hp-vr");
  assert.equal(T.signaltyp(sig("distant", ["vr0", "vr1"])), "vr");
  assert.equal(T.signaltyp(sig("shunting", ["sh0", "sh1"])), "ls");

  const seite = {"s.a": "W", "s.b": "O"};
  assert.equal(T.kachelVarianten(sig("home", ["hp0", "hp1"], "left"), seite, KACHELN)[0].kachel, "signal-hp-links_O");
  assert.equal(T.kachelVarianten(sig("home", ["hp0", "hp1"], "right"), seite, KACHELN)[0].kachel, "signal-hp_O");
  assert.equal(T.kachelVarianten(sig("home", ["hp0", "sh1"], "left"), seite, KACHELN)[0].kachel, "signal-hp-sh_O",
    "ohne linksstehende Bauform bleibt es beim gewöhnlichen Feld");

  const formen = T.signalformen(KACHELN).map(f => f.typ);
  for (const typ of ["hp", "hp-vr", "hp-vr-zl", "hp-sh", "hp-sh-kl", "hp-sh-mv", "sb", "zb", "zb-vr", "vr", "vr-wh", "vr-zl",
                     "ls", "ls-2t", "ls-2r", "ls-kl", "ls-ff", "ls-gr", "ls-ogm-2t", "ls-knick", "zds"]) {
    assert.ok(formen.includes(typ), `Signalform ${typ} fehlt`);
  }
  assert.equal(KACHELN["signal-ls-2r"].richtung, "beide");
  assert.equal(KACHELN["signal-hp-vr_W"].vr, true);
  assert.equal(KACHELN["anzeiger-zs3_O"].art, "anzeiger");
});

test("Drehen in 45°-Schritten: Weichen, Signale und Gleisenden haben eine Kachel in jeder Lage", () => {
  const {topo, wahl} = baue(OVAL);
  const dreh = (id, n) => T.drehVariante(topo.knoten[id], wahl[id], n, KACHELN);
  assert.equal(wahl.p1.kachel, "weiche_W-O-SO");
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(n => dreh("p1", n)?.kachel),
    ["weiche_NW-SO-S", "weiche_N-S-SW", "weiche_NO-SW-W", "weiche_O-W-NW", "weiche_SO-NW-N", "weiche_S-N-NO", "weiche_SW-NO-O"]);
  assert.deepEqual(dreh("p1", 2).lageZuZustand, wahl.p1.lageZuZustand, "Lagen bleiben bei ihren Stellungen");
  assert.equal(dreh("p1", 8), wahl.p1);

  const signal = Object.keys(topo.knoten).find(id => topo.knoten[id].typ === "signal" && /_O$/.test(wahl[id].kachel));
  assert.equal(dreh(signal, 1).kachel, wahl[signal].kachel.replace(/_O$/, "_SO"));
  assert.equal(dreh(signal, 2).kachel, wahl[signal].kachel.replace(/_O$/, "_S"));
  assert.equal(KACHELN[dreh(signal, 6).kachel].richtung, "N");

  for (const id of Object.keys(topo.knoten).filter(id => topo.knoten[id].typ === "anschluss")) {
    for (let n = 1; n < 8; n++) assert.ok(dreh(id, n), `${wahl[id].kachel} um ${n * 45}°`);
  }
});

test("Stränge tauschen: der Abzweig wird gerade gezeichnet, Befehle und Hp 2 folgen weiter dem Planer", () => {
  const {topo, o, wahl} = baue(OVAL);
  const k = topo.knoten.p1, gerade = wahl.p1.lageZuZustand.gerade, abzweig = wahl.p1.lageZuZustand.abzweig;
  const getauscht = T.kachelVarianten({...k, getauscht: true}, o.seite, KACHELN)[0];
  assert.deepEqual(getauscht.lageZuZustand, {gerade: abzweig, abzweig: gerade});
  const k2 = {...k, adressen: [5]};
  const befehle = T.weichenBefehle(k2, getauscht.lageZuZustand, "mm");
  assert.deepEqual(befehle.gerade, [["mm", 5, 0]], "gezeichnet gerade, im Planer abzweigend: rot");
  assert.deepEqual(befehle.abzweig, [["mm", 5, 1]]);
  assert.deepEqual(T.langsameLagen(k2, getauscht.lageZuZustand), ["gerade"]);
  assert.deepEqual(T.langsameLagen(k2, wahl.p1.lageZuZustand), ["abzweig"]);
});

test("Decoder-Belegung: Märklin-Standard je Signalform, eigene Belegung, Adressen fortlaufend", () => {
  const sig = (typ, adressen, begriffe = ["hp0", "hp1", "hp2"]) => ({id: "s", typ: "signal", kachelTyp: typ, adressen,
    ports: {a: {at: null}, b: {at: null}}, routen: [], signal: {art: "home", begriffe, vorwaerts: true}});
  // Märklin-Ausfahrsignal wie an der eigenen Anlage: Hp 00, Hp 1 | Sh 1, Hp 2
  assert.deepEqual(T.signalBelegung(sig("hp-sh", [17])), ["Hp0", "Hp1", "Sh1", "Hp2"]);
  assert.deepEqual(T.stellbefehle(sig("hp-sh", [17]), {}),
    {Hp0: [["mm", 17, 0]], Hp1: [["mm", 17, 1]], Sh1: [["mm", 18, 0]], Hp2: [["mm", 18, 1]]}, "zweite Adresse fortlaufend");
  assert.deepEqual(T.stellbefehle(sig("hp-sh", [17, 30]), {}, {protokoll: "dcc"}).Hp2, [["dcc", 30, 1]], "eingetragene zweite Adresse");
  assert.deepEqual(T.stellbefehle(sig("ls", [21]), {}), {Hp0: [["mm", 21, 0]], Sh1: [["mm", 21, 1]]}, "Sperrsignal: Sh 0 rot, Sh 1 grün");
  assert.deepEqual(T.signalBelegung(sig("hp", [5], ["hp0", "hp1"])), ["Hp0", "Hp1"], "Blocksignal: eine Adresse");
  assert.deepEqual(T.signalBelegung(sig("hp-vr", [5], ["hp0", "hp1"])), ["Hp0", "Hp1", "", "", "Vr0", "Vr1", "", "Vr2"]);
  assert.deepEqual(T.signalBelegung(sig("vr", [5])), ["Vr0", "Vr1", "", "Vr2"]);
  assert.deepEqual(T.stellbefehle(sig("hp-sh", []), {}), {}, "ohne Adresse nichts");
  // eigene Belegung und die Reihenfolge des Planers
  assert.deepEqual(T.stellbefehle(sig("hp-sh", [17]), {}, {belegung: ["Hp0", "Hp1", "Hp2", "Sh1"]}).Sh1, [["mm", 18, 1]]);
  assert.deepEqual(T.planerBelegung(sig("hp", [1], ["hp0", "hp1", "sh1", "hp2"])), ["Hp0", "Hp1", "Sh1", "Hp2"]);
  assert.deepEqual(T.formBegriffe("ls-kl-2t"), ["Hp0", "Sh1"]);
  assert.deepEqual(T.formBegriffe("hp-sh-vr"), ["Hp0", "Hp1", "Hp2", "Sh1", "Zs1", "Vr0", "Vr1", "Vr2"]);
});

test("Umgepolt: Rot und Grün getauscht – im Spurplan und bei der Dreiwegweiche für beide Antriebe", () => {
  const {topo, platz, wege} = baue(OVAL);
  const plan = T.alsSpurplan({topo, platz, wege, raster: {spalten: 20, zeilen: 8}, standardProtokoll: "mm", umgepolt: ["p1"],
                              belegungen: {s1: ["Hp0", "Hp1", "Sh1", "Hp2"]}});
  assert.deepEqual(plan.elemente.p1.befehle, {gerade: [["mm", 1, 0]], abzweig: [["mm", 1, 1]]});
  assert.deepEqual(plan.elemente.p6.befehle, {gerade: [["mm", 2, 1]], abzweig: [["mm", 2, 0]]}, "die andere Weiche bleibt");
  assert.deepEqual(plan.elemente.s1.begriffe.Sh1, [["mm", 22, 0]]);
  const drei = {id: "d", typ: "dreiweg", adressen: [7], routen: [{von: "a", nach: "b", zustand: "l", winkel: -20},
    {von: "a", nach: "c", zustand: "g", winkel: 0}, {von: "a", nach: "d", zustand: "r", winkel: 20}]};
  const lagen = {links: "l", gerade: "g", rechts: "r"};
  assert.deepEqual(T.stellbefehle(drei, lagen), {links: [["mm", 7, 0]], gerade: [["mm", 7, 1], ["mm", 8, 1]], rechts: [["mm", 8, 0]]});
  assert.deepEqual(T.stellbefehle(drei, lagen, {umgepolt: true}),
    {links: [["mm", 7, 1]], gerade: [["mm", 7, 0], ["mm", 8, 0]], rechts: [["mm", 8, 1]]});
});

test("Alle Felder: jede Gleiskachel des Routers hat eine Form ohne Gleismelder, Sonderformen kommen zuletzt", () => {
  const router = Object.keys(KACHELN).filter(n => /^(gleis|knick|bogen)_/.test(n));
  for (const n of router) assert.ok(KACHELN[T.ohneFreimeldung(n)], `${n} ohne Gleismelder fehlt`);
  assert.equal(T.ohneFreimeldung("weiche_W-O-SO"), "weiche_W-O-SO", "nur Gleise");
  for (const n of ["gleistaste_W-O", "erlaubnis_W-O", "dkw_NW-SO_SW-NO", "kreuzung_NW-SO_SW-NO", "weiche-ogm_W-O-SO",
                   "schluesselweiche_W-O-SO", "awanst_W-O-SO", "gleissperre-abzweigend-ogm_W-O", "bue-schranke2_W-O",
                   "relaisblock-eingleisig_W-O", "pfeil-eingleisig-vr_W-O", "gt_Bft", "gt_Zp9", "gt_EaGT", "zugnummer"]) {
    assert.ok(KACHELN[n], `${n} fehlt`);
  }
  const {topo, o} = baue(OVAL);
  const v = T.kachelVarianten(topo.knoten.p1, o.seite, KACHELN);
  assert.equal(v[0].kachel, "weiche_W-O-SO", "die gewöhnliche Weiche bleibt die erste Wahl");
  assert.ok(v.some(x => x.kachel.startsWith("weiche-ogm_")) && KACHELN[v.at(-1).kachel].sonderform);
});

test("Router: zwei Diagonalen kreuzen sich auf einer Überführung", () => {
  const kanten = {
    k1: {id: "k1", a: {knoten: "u1", port: "o"}, b: {knoten: "v1", port: "w"}, laenge: 100},
    k2: {id: "k2", a: {knoten: "u2", port: "o"}, b: {knoten: "v2", port: "w"}, laenge: 100},
  };
  const seite = {"u1.o": "O", "v1.w": "W", "u2.o": "O", "v2.w": "W"};
  const platz = {u1: {x: 0, y: 0, kachel: "x", anker: {o: "SO"}}, v1: {x: 4, y: 4, kachel: "x", anker: {w: "NW"}},
                 u2: {x: 0, y: 4, kachel: "x", anker: {o: "NO"}}, v2: {x: 4, y: 0, kachel: "x", anker: {w: "SW"}}};
  const r = T.verlegeAlle({raster: {spalten: 5, zeilen: 5}, platz, kanten, seite});
  assert.ok(r.kreuzungen.some(k => /^ueberfuehrung_(NW-SO_SW-NO|SW-NO_NW-SO)$/.test(k.kachel)), JSON.stringify(r.kreuzungen));
});

test("Ausstattung gerader Gleisfelder: Element und Name im Spurplan, Kanten ohne Gleisfreimeldung als Kettenband", () => {
  const {topo, platz, wege} = baue(OVAL);
  const kid = Object.keys(wege).find(k => wege[k].filter(t => t.kachel === "gleis_W-O").length >= 2);
  const [a, b] = wege[kid].filter(t => t.kachel === "gleis_W-O");
  const plan = T.alsSpurplan({topo, platz, wege, raster: {spalten: 20, zeilen: 8}, kacheln: KACHELN,
    anzeiger: {[`${a.x},${a.y}`]: "gleistaste_W-O", [`${b.x},${b.y}`]: "gleisbezeichnung_W-O"},
    feldnamen: {[`${a.x},${a.y}`]: "G1", [`${b.x},${b.y}`]: "Gleis 3"}});
  const bei = t => plan.felder.find(f => f.x === t.x && f.y === t.y);
  assert.deepEqual(bei(a), {x: a.x, y: a.y, k: "gleistaste_W-O", id: `A@${a.x},${a.y}`, kante: kid});
  assert.deepEqual(plan.elemente[`A@${a.x},${a.y}`], {art: "gleis", name: "G1"});
  assert.equal(bei(b).text, "Gleis 3", "ohne Element trägt das Feld den Namen als Text");
  const ohne = T.alsSpurplan({topo, platz, wege, raster: {spalten: 20, zeilen: 8}, ohneFreimeldung: [kid]});
  assert.ok(ohne.felder.filter(f => wege[kid].some(t => t.x === f.x && t.y === f.y)).every(f => /ohne-freimeldung/.test(f.k)));
});

test("Gleissperre auf einem Gleisfeld: Adresse und Protokoll aus dem Editor gehen ins Element", () => {
  const {topo, platz, wege} = baue(OVAL);
  const kid = Object.keys(wege).find(k => wege[k].some(t => t.kachel === "gleis_W-O"));
  const a = wege[kid].find(t => t.kachel === "gleis_W-O"), id = `A@${a.x},${a.y}`;
  const plan = T.alsSpurplan({topo, platz, wege, raster: {spalten: 20, zeilen: 8}, kacheln: KACHELN, standardProtokoll: "mm",
    anzeiger: {[`${a.x},${a.y}`]: "gleissperre_W-O"}, feldAdressen: {[id]: [17]}, protokolle: {[id]: "dcc"}});
  assert.deepEqual(plan.elemente[id].adresse, ["dcc", 17]);
  const ohne = T.alsSpurplan({topo, platz, wege, raster: {spalten: 20, zeilen: 8}, kacheln: KACHELN, anzeiger: {[`${a.x},${a.y}`]: "gleissperre_W-O"}});
  assert.equal(ohne.elemente[id].adresse, undefined);
});

test("Signalform: Vorsignalbegriffe und Sh 1 auch als Teil eines Begriffs (hp1-vr0, hp0-sh1)", () => {
  const typ = b => T.signaltyp({signal: {art: "home", begriffe: b}});
  assert.equal(typ(["hp0", "hp1", "hp1-vr0", "hp1-vr1"]), "hp-vr");
  assert.equal(typ(["hp0", "hp1", "hp2", "sh1"]), "hp-sh");
  assert.equal(typ(["hp0", "hp1", "hp1-vr0", "sh1"]), "hp-sh-vr");
  assert.equal(typ(["hp0", "hp1", "hp2"]), "hp");
});

test("Virtuelle Adresse -1: Spurplan trägt das Flag und keine Stellbefehle", () => {
  const {topo, platz, wege, raster} = baue(OVAL);
  const weiche = Object.values(topo.knoten).find(k => k.typ === "weiche"), signal = Object.values(topo.knoten).find(k => k.typ === "signal");
  assert.ok(Object.keys(T.stellbefehle({...weiche, adressen: [5]}, platz[weiche.id].lageZuZustand || {})).length, "mit Adresse gibt es Befehle");
  const virt = id => ({...topo.knoten[id], adressen: [-1]});
  const z = {topo: {...topo, knoten: {...topo.knoten, [weiche.id]: virt(weiche.id), [signal.id]: virt(signal.id)}}, platz, wege, raster, standardProtokoll: "mm"};
  const plan = T.alsSpurplan(z);
  assert.equal(plan.elemente[weiche.id].virtuell, true);
  assert.deepEqual(plan.elemente[weiche.id].befehle, {});
  assert.equal(plan.elemente[signal.id].virtuell, true);
  assert.deepEqual(plan.elemente[signal.id].begriffe, {});
  const echt = T.alsSpurplan({...z, topo});
  assert.ok(!Object.values(echt.elemente).some(e => e.virtuell));
});

test("Feldfarben und „nur im Spurplan“ kommen in den Spurplan, auch auf leeren und verdeckten Feldern", () => {
  const plan = T.alsSpurplan({topo: {knoten: {}, kanten: {}}, platz: {}, wege: {}, raster: {spalten: 6, zeilen: 2},
    beschriftungen: [{x: 0, y: 0, text: "Nord", breite: 2}], tasten: {"3,1": "gt_WGT", "4,1": "gt_LM"}, nurImPlan: {"3,1": true},
    farben: {"0,0": "gelb", "1,0": "gelb", "5,1": "blau", "4,1": "rot"}});
  const bei = Kern.felderLesen(plan, KACHELN);
  assert.equal(bei.get("0,0").farbe, "gelb");
  assert.equal(bei.get("1,0").farbe, "gelb");
  assert.equal(bei.get("1,0").k, "leer");
  assert.equal(bei.get("5,1").farbe, "blau");
  assert.equal(bei.get("3,1").imPlan, true);
  assert.equal(bei.get("4,1").imPlan, false);
  assert.equal(Kern.feldKlasse("rot", KACHELN.gt_LM), "feld gtf-rot");
  assert.equal(Kern.feldKlasse(null, KACHELN.gt_LM), KACHELN.gt_LM.feld);
  assert.equal(Kern.feldKlasse("quatsch", null), "feld");
});

test("Weichentyp: gedreht derselbe, gespiegelt ein anderer; die Seite des Abzweigs stimmt", () => {
  assert.equal(T.abzweigSeite(KACHELN["weiche_W-O-SO"]), "rechts");
  assert.equal(T.abzweigSeite(KACHELN["weiche_W-O-NO"]), "links");
  assert.equal(T.abzweigSeite(KACHELN["weiche_O-W-NW"]), "rechts");
  assert.equal(T.abzweigSeite(KACHELN["weiche_N-S-SO"]), "links");
  assert.equal(T.abzweigSeite(KACHELN["weiche-y_W-NO-SO"]), null);
  const typ = (kachel, a, b, c) => T.typSchluessel({kachel, anker: {a, b, c}});
  const rechts = typ("weiche_W-O-SO", "W", "O", "SO");
  assert.equal(typ("weiche_O-W-NW", "O", "W", "NW"), rechts);
  assert.equal(typ("weiche-ogm_W-O-SO", "W", "O", "SO"), rechts, "ohne Gleismelder ist kein eigener Typ");
  assert.notEqual(typ("weiche_W-O-NO", "W", "O", "NO"), rechts);
  assert.equal(typ("schluesselweiche_W-O-SO", "W", "O", "SO"), rechts, "die Ausführung auch nicht");
});

test("Weichen: jede Bauform gibt es in jeder Lage mit jeder Ausführung, mit und ohne Gleismelder", () => {
  const grund = Object.keys(KACHELN).filter(n => /^(weiche|weiche-steil|weiche-y|dreiweg)_/.test(n));
  assert.equal(grund.length, 32);
  for (const n of grund) {
    const form = n.split("_")[0], gleich = Object.entries(KACHELN).filter(([q, m]) => T.bauform(q) === form &&
      JSON.stringify(m.verbindungen) === JSON.stringify(KACHELN[n].verbindungen)).map(([, m]) => m);
    assert.equal(new Set(gleich.map(m => `${m.ausfuehrung || ""}/${m.freimeldung !== false}`)).size, 8, n);
    assert.equal(gleich.length, 8, n);
  }
});

test("Angaben zum Betrieb (Durchrutschweg …) stehen beim Element im Spurplan", () => {
  const {topo, platz, wege} = baue(OVAL), id = Object.keys(topo.knoten).find(k => topo.knoten[k].typ === "signal");
  const plan = T.alsSpurplan({topo, platz, wege, raster: {spalten: 20, zeilen: 8}, verhalten: {[id]: {durchrutschweg: 3}, weg: {schluessel: true}}});
  assert.equal(plan.elemente[id].durchrutschweg, 3);
  assert.equal(plan.elemente.weg, undefined, "für verschwundene Knoten nichts");
});
