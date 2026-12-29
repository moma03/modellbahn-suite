// Aufruf: node --test app/test/   (aus dem Ordner software)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Stellwerk = require("../stellwerk.js");
const Zuege = require("../zuege.js");
const T = require("../topologie.js");

const WURZEL = path.join(__dirname, "..", "..");
const KACHELN = JSON.parse(fs.readFileSync(path.join(WURZEL, "kacheln", "kacheln.json"), "utf8")).kacheln;
const DEMO = JSON.parse(fs.readFileSync(path.join(WURZEL, "app", "demo-spurplan.json"), "utf8"));
DEMO.elemente.B1.schliesszeit = 0;            // das Warten auf den Bahnübergang prüft zusatztasten.test.js
const OVAL = JSON.parse(fs.readFileSync(path.join(WURZEL, "app", "beispiel-oval.topology.json"), "utf8"));

function testuhr() {
  let jetzt = 0, nr = 0;
  const geplant = new Map();
  return {
    jetzt: () => jetzt,
    setTimeout(f, ms) { geplant.set(++nr, {f, zu: jetzt + ms}); return nr; },
    clearTimeout(id) { geplant.delete(id); },
    vor(ms) {
      const ende = jetzt + ms;
      for (;;) {
        const [id, p] = [...geplant].filter(([, q]) => q.zu <= ende).sort((a, b) => a[1].zu - b[1].zu)[0] || [];
        if (!id) break;
        geplant.delete(id); jetzt = p.zu; p.f();
      }
      jetzt = ende;
    },
  };
}
/** Wiederholbarer Zufall. */
const wuerfel = saat => () => { saat = (saat * 1103515245 + 12345) & 0x7fffffff; return saat / 0x7fffffff; };

function betrieb(plan, saat = 1) {
  const uhr = testuhr(), protokoll = [];
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, log: (t, _r, art) => protokoll.push((art === "fehler" ? "! " : "") + t)});
  const sim = Zuege.erzeuge(w, {zufall: wuerfel(saat), log: t => protokoll.push(t)});
  const feld = id => [...w.felder.values()].find(f => f.id === id), key = id => `${feld(id).x},${feld(id).y}`;
  const laufe = (s, je = () => {}) => { for (let t = 0; t < s; t += 0.05) { uhr.vor(50); sim.schritt(0.05); je(); } };
  return {w, sim, uhr, protokoll, feld, key, laufe, el: id => w.elemente[id]};
}

function ovalPlan() {
  const basis = T.importiereOmrp(OVAL), topo = T.mitSchnitten(basis, T.vorschlagSchnitte(basis).schnitte), o = T.orientiere(topo), wahl = {};
  for (const [id, k] of Object.entries(topo.knoten)) wahl[id] = T.kachelVarianten(k, o.seite, KACHELN)[0];
  const lage = T.vorschlagAnordnung(topo, o.seite, wahl, {erstzeile: 1}), platz = {};
  const raster = {spalten: 0, zeilen: 0};
  for (const [id, p] of Object.entries(lage)) { platz[id] = {...p, ...wahl[id]}; raster.spalten = Math.max(raster.spalten, p.x + 2); raster.zeilen = Math.max(raster.zeilen, p.y + 2); }
  const {wege} = T.verlegeAlle({raster, platz, kanten: topo.kanten, seite: o.seite});
  return T.alsSpurplan({topo, platz, wege, raster, standardProtokoll: "mm", kacheln: KACHELN});
}

test("Jede Gleiskachel hat für jeden Fahrweg eine Linie von Anschluss zu Anschluss", () => {
  const P = require("../kern.js").ANKERPUNKT;
  for (const [k, m] of Object.entries(KACHELN)) for (const v of m.verbindungen || []) {
    const l = Zuege.linie(m, v.a, v.b);
    assert.deepEqual(l[0], P[v.a], k);
    if (v.b) assert.deepEqual(l.at(-1), P[v.b], k);
    assert.ok(l.flat().every(Number.isFinite), k);
  }
});

test("Ein Zug wartet vor dem Haltsignal, fährt mit der Fahrstraße und löst sie hinter sich auf", () => {
  const b = betrieb(DEMO), zug = b.sim.stelle(b.key("P2"), {wagen: 1});
  assert.equal(typeof zug, "object", String(zug));
  assert.ok(b.w.Z.besetzt.has(b.key("P2")));
  b.laufe(5);
  assert.equal(zug.tempo, 0);
  assert.match(zug.grund, /hält vor Signal P2/);
  assert.ok(b.w.fahrstrasse(b.key("P2"), b.key("Z2"), "zug"));
  b.laufe(4);
  assert.ok(zug.tempo > 0, "fährt los");
  assert.equal(b.el("P2").begriff, "Hp0", "Signalhaltfall hinter der Zugspitze");
  assert.equal(b.w.Z.fahrstrassen.length, 1);
  b.laufe(40);
  assert.equal(b.w.Z.fahrstrassen.length, 0);
  assert.ok(!b.w.Z.besetzt.has(b.key("P2")), "Startgleis ist frei");
  assert.deepEqual([...b.w.Z.besetzt].sort(), [...zug.unter.keys()].sort());
});

test("Zwei Züge stehen nie im selben Feld; ein falsch liegende Weiche und Gleisspannung aus halten sie auf", () => {
  const b = betrieb(DEMO), a = b.sim.stelle(b.key("P2"), {wagen: 1});
  assert.equal(b.sim.stelle(b.key("P2")), "Das Gleis ist schon besetzt");
  b.w.taste({gt: "STOP"});
  b.w.elemente.P2.begriff = "Hp1";
  b.laufe(2);
  assert.equal(a.tempo, 0);
  assert.match(a.grund, /Gleisspannung/);
  b.w.taste({gt: "GO"});
  b.laufe(1);
  assert.ok(a.tempo > 0);
});

test("Wenden: der Zug bleibt liegen, wo er ist, und fährt in die andere Richtung", () => {
  const b = betrieb(DEMO), zug = b.sim.stelle(b.key("P2"), {wagen: 2}), vorher = [...zug.unter.keys()].sort();
  const enden = () => { const s = Zuege.strecke(zug.pfad, zug.s - zug.laenge, zug.s); return [s[0][0], s.at(-1).at(-1)].map(p => p.map(Math.round)); };
  const [h, v] = enden();
  b.sim.wenden(zug);
  assert.deepEqual([...zug.unter.keys()].sort(), vorher);
  assert.deepEqual(enden(), [v, h]);
  b.laufe(30);
  assert.match(zug.grund, /hält vor Signal N2/);
  b.sim.entferne(zug);
  assert.equal(b.w.Z.besetzt.size, 0);
});

for (const [name, plan] of [["Altdorf", DEMO], ["Oval", ovalPlan()]]) {
  test(`Automatik ${name}: Züge fahren zwanzig Minuten ohne Zusammenstoß und ohne hängen zu bleiben`, () => {
    for (const saat of [1, 7, 42]) {
      const b = betrieb(plan, saat);
      assert.ok(b.sim.stelleAuf(2) >= 1);
      b.sim.setzeAutomatik(true);
      const steht = new Map(), felder = new Map();
      let laengste = 0;
      b.laufe(1200, () => {
        const belegt = new Set();
        for (const z of b.sim.zuege) {
          for (const k of z.unter.keys()) { assert.ok(!belegt.has(k), `Saat ${saat}: zwei Züge in ${k}`); belegt.add(k); }
          (felder.get(z) || felder.set(z, new Set()).get(z)).add([...z.unter.keys()].at(-1));
          steht.set(z, z.tempo > 0 ? 0 : (steht.get(z) || 0) + 0.05);
          laengste = Math.max(laengste, steht.get(z));
          assert.ok(Number.isFinite(z.s));
        }
        for (const k of belegt) assert.ok(b.w.Z.besetzt.has(k), `Saat ${saat}: Zug in ${k} nicht gemeldet`);
        for (const k of b.w.Z.besetzt) assert.ok(belegt.has(k), `Saat ${saat}: ${k} besetzt ohne Zug`);
      });
      if (process.env.ZEIG) console.log(name, saat, "längster Halt", laengste.toFixed(0), "Felder", [...felder.values()].map(f => f.size), b.protokoll.filter(t => /^!/.test(t)).slice(0, 5));
      for (const f of felder.values()) assert.ok(f.size > 6, `Saat ${saat}: ein Zug kommt nicht voran`);
      assert.ok(laengste < 90, `Saat ${saat}: ein Zug steht ${laengste.toFixed(0)} s`);
    }
  });
}
