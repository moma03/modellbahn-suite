// Aufruf: node --test app/test/   (aus dem Ordner software)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../planer.js");
const T = require("../topologie.js");

const KACHELN = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "kacheln", "kacheln.json"), "utf8")).kacheln;
const ERSTER_KREIS = fs.readFileSync(path.join(__dirname, "daten", "FirstCircle.omrp"));

/** Kleiner Plan von Hand: Weiche, Gerade mit Signal, Prellbock, Flexgleis, ein Stoß ohne Verbindung. */
function kleinerPlan() {
  const stueck = (uid, def, x, y, angle, extra = {}) => ({uid, def, placement: {x, y, z: 0, angle}, state: null, address: null, ...extra});
  return {
    formatVersion: 6,
    pieces: [
      stueck("w1", "t/weiche", 0, 0, 0, {state: "straight", address: 7}),
      stueck("g1", "t/gerade", 100, 0, 0),
      stueck("pb", "t/prellbock", 200, 0, 0),
      stueck("f1", "t/flex", 136.81, 24.12, 20, {flex: {to: {x: 200, y: 0, angle: 0}, bowFrom: 0.35, bowTo: 0.35}}),
      stueck("g2", "t/gerade", -100, 0, 0),
    ],
    connections: [
      {a: {piece: "w1", port: "b"}, b: {piece: "g1", port: "a"}},
      {a: {piece: "g1", port: "b"}, b: {piece: "pb", port: "a"}},
      {a: {piece: "w1", port: "c"}, b: {piece: "f1", port: "a"}},
    ],
    accessories: [
      {uid: "s1", def: "db/hp", piece: "g1", atMm: 30, at: null, side: "right", facing: true, addresses: [21]},
      {uid: "s2", def: "db/hp", piece: "w1", atMm: 10, at: null, side: "right", facing: false, addresses: []},
      {uid: "s3", def: "db/hp", piece: null, atMm: 0, at: {x: 0, y: 0, angle: 0}, side: "left", facing: true, addresses: []},
    ],
    definitions: {
      "t/gerade": {id: "t/gerade", system: "maerklin-c", article: "1", name: {de: "Gerade"}, kind: "straight", origin: "a",
                   paths: [{from: "a", to: "b", state: null, segments: [{line: 100}]}]},
      "t/weiche": {id: "t/weiche", system: "maerklin-c", article: "2", name: {de: "Weiche rechts"}, kind: "turnout", origin: "a",
                   states: ["straight", "diverging"], defaultState: "straight",
                   paths: [{from: "a", to: "b", state: "straight", segments: [{line: 100}]},
                           {from: "a", to: "c", state: "diverging", segments: [{arc: {radius: 400, sweep: 20}}]}]},
      "t/prellbock": {id: "t/prellbock", system: "maerklin-c", article: "3", name: {de: "Prellbock"}, kind: "end", feature: "buffer",
                      origin: "a", paths: [{from: "a", to: "b", state: null, segments: [{line: 20}]}]},
      "t/flex": {id: "t/flex", system: "maerklin-c", article: "4", name: {de: "Flexgleis"}, kind: "flex", origin: "a",
                 paths: [{from: "a", to: "b", state: null, segments: [{line: 300}]}]},
    },
    signalDefinitions: {"db/hp": {kind: "home", form: "light", name: {de: "Hauptsignal"}, aspects: [{id: "hp0"}, {id: "hp1"}]}},
  };
}

test("Planer-Datei: .omrp (Zip) wird gelesen und zur Topologie", async () => {
  const t = await P.alsTopologie(ERSTER_KREIS);
  assert.equal(t.format, "omrp-topology");
  const arten = t.nodes.map(n => n.type + (n.end ? "/" + n.end : "")).sort();
  assert.deepEqual(arten, ["end/open", "end/open", ...Array(6).fill("turnout")]);
  assert.equal(t.edges.length, 10);
  const direkt = t.edges.find(e => e.id === "p13.a~p17.a");
  assert.equal(direkt.lengthMm, 0, "zwei Weichen Spitze an Spitze: Kante ohne Gleis");
  for (const e of t.edges) assert.equal(e.id, [`${e.from.node}.${e.from.port}`, `${e.to.node}.${e.to.port}`].sort().join("~"));
});

test("Planer-Datei: ein blankes layout.json geht auch, fremde Dateien nicht", async () => {
  const roh = new TextEncoder().encode(JSON.stringify(kleinerPlan()));
  assert.equal((await P.alsTopologie(roh)).format, "omrp-topology");
  await assert.rejects(P.alsTopologie(new TextEncoder().encode('{"foo": 1}')), /weder Planer-Datei/);
});

test("Layout → Topologie: Knoten, Längen, Flexgleis und ein Stoß ohne Verbindung", () => {
  const t = P.layoutZuTopologie(kleinerPlan());
  const knoten = Object.fromEntries(t.nodes.map(n => [n.id, n]));
  assert.equal(knoten.w1.type, "turnout");
  assert.deepEqual(knoten.w1.addresses, [7]);
  assert.equal(knoten.pb.type, "end");
  assert.equal(knoten.pb.end, "buffer");
  assert.deepEqual(knoten.pb.ports.map(p => p.name), ["a"], "der Prellbock hat nur den Anschluss zum Gleis");
  const kante = id => t.edges.find(e => e.id === id);
  assert.equal(kante("pb.a~w1.b").lengthMm, 100);
  assert.ok(Math.abs(kante("offen-f1-b.a~w1.c")?.lengthMm - 200) < 1, "Flexgleis: Länge aus der Biegung, nicht aus der Packung");
  assert.equal(kante("offen-g2-a.a~w1.a")?.lengthMm, 100, "g2 liegt an w1 an, ist aber nicht verbunden");
  assert.ok(t.hinweise.some(h => /Stoß/.test(h)));
  const abzweig = knoten.w1.routes.find(r => r.state === "diverging");
  assert.equal(abzweig.turnDeg, 20);
});

test("Layout → Topologie: Signale auf der Kante, in der richtigen Richtung", () => {
  const t = P.layoutZuTopologie(kleinerPlan());
  const s = Object.fromEntries(t.signals.map(x => [x.id, x]));
  // s1: 30 mm hinter dem Ursprung von g1 (x = 130), gilt vom Ursprung weg = nach Osten.
  // Die Kante läuft von pb.a (Osten) nach w1.b (Westen) – nach Osten ist also „backward“.
  assert.deepEqual(s.s1.location, {edge: "pb.a~w1.b", atMm: 70, direction: "backward", side: "right"});
  assert.deepEqual(s.s1.addresses, [21]);
  assert.deepEqual(s.s1.aspects, ["hp0", "hp1"]);
  // s2 steht auf der Weiche an der Spitze und gilt zur Spitze hin: auf der Kante davor, von der Weiche weg
  assert.deepEqual(s.s2.location, {edge: "offen-g2-a.a~w1.a", atMm: 100, direction: "backward", side: "right"});
  assert.equal(s.s3.location, null);
  const basis = T.importiereOmrp(t);
  assert.equal(basis.knoten.s1.typ, "signal");
  assert.ok(basis.hinweise.some(h => /s3/.test(h)), "das Signal ohne Gleis wird gemeldet");
});

test("Bogenweichen bekommen eine Kachel – der Außenbogen ist die gerade Lage", async () => {
  const basis = T.importiereOmrp(await P.alsTopologie(ERSTER_KREIS));
  const topo = T.mitSchnitten(basis, T.vorschlagSchnitte(basis).schnitte);
  const o = T.orientiere(topo);
  for (const k of Object.values(topo.knoten)) {
    assert.ok(T.kachelVarianten(k, o.seite, KACHELN).length, `${k.id} (${k.quelle.name}) ohne Kachel`);
  }
  const bogen = T.kachelVarianten(topo.knoten.p1, o.seite, KACHELN)[0];
  assert.equal(bogen.lageZuZustand.gerade, "outer");
  assert.equal(bogen.lageZuZustand.abzweig, "inner");
});
