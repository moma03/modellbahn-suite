// Aufruf: node --test app/test/   (aus dem Ordner Stellwerk)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../topologie.js");
const {gleicheAb} = require("../plan-abgleich.js");

const OVAL = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "beispiel-oval.topology.json"), "utf8"));
const kopie = o => JSON.parse(JSON.stringify(o));

/** Ein Editor-Zustand wie nach dem Import und etwas Handarbeit. */
function zustand(daten) {
  const basis = T.importiereOmrp(daten);
  const z = {version: 1, name: basis.name || "Spurplan", basis, schnitte: T.vorschlagSchnitte(basis).schnitte, platz: {}, ablage: {}, wahlKachel: {},
             signaltyp: {}, namen: {}, adressen: {}, protokolle: {}, standardProtokoll: "mm", umgepolt: [], belegungen: {}, verhalten: {}, bahnsteige: {},
             beschriftungen: [], fixiert: {}, wegpunkte: {}, wende: [], gedreht: [], zieltasten: {}, anzeiger: {}, feldnamen: {},
             ohneFreimeldung: [], tasten: {}, pfeile: {}, kunstbauten: {}, obenLiegt: {}, drehung: {}, getauscht: [], melder: {},
             raster: {spalten: 24, zeilen: 8}, zoom: 1.6, auswahl: null, quelle: "Test"};
  let w = 0, s = 0;
  for (const k of Object.values(basis.knoten)) {
    z.adressen[k.id] = k.adressen.slice();
    z.namen[k.id] = k.typ === "signal" ? "ABCDEFG"[s++] : String(++w);
    z.platz[k.id] = {x: 2 + 3 * (w + s), y: 2};
  }
  return z;
}

test("unveränderter Plan: Anordnung bleibt Zug um Zug gleich", () => {
  const z = zustand(OVAL);
  z.melder["k:p1.a~p6.a"] = ["C0:11:22:33:44:55/1"];
  z.wegpunkte["p1.a~p6.a"] = [{x: 5, y: 4}];
  z.adressen.p1 = [77];
  const {zustand: neu, bericht} = gleicheAb(z, T.importiereOmrp(kopie(OVAL)));
  assert.deepEqual(neu, z);
  assert.deepEqual(bericht.neu, []);
  assert.deepEqual(bericht.entfernt, []);
  assert.deepEqual(bericht.verloren, []);
  assert.equal(bericht.behalten, Object.keys(z.platz).length);
});

test("neues Stück kommt in die Ablage und bekommt einen freien Namen", () => {
  const z = zustand(OVAL);
  const mehr = kopie(OVAL);
  mehr.nodes.push({type: "end", end: "buffer", id: "pX", piece: "maerklin-c/24977", ports: [{name: "a", at: {x: 3000, y: 100, angle: 0}}], addresses: []});
  mehr.nodes.push({...kopie(OVAL.nodes[0]), id: "pY", addresses: [9]});
  const {zustand: neu, bericht} = gleicheAb(z, T.importiereOmrp(mehr));
  assert.deepEqual(bericht.neu.map(k => k.id).sort(), ["pX", "pY"]);
  assert.equal(neu.platz.pX, undefined);
  assert.equal(neu.platz.pY, undefined);
  assert.equal(neu.namen.pY, "3");                   // 1 und 2 sind vergeben, nichts wird umnummeriert
  assert.equal(neu.namen.pX, "Z1");
  assert.deepEqual(neu.adressen.pY, [9]);
  assert.deepEqual(neu.platz.p1, z.platz.p1);
  assert.equal(neu.namen.p1, "1");
});

test("entferntes Stück fällt samt Melder weg, der Bericht nennt ihn", () => {
  const z = zustand(OVAL);
  z.melder["n:s2"] = ["C0:AA:BB:CC:DD:EE/2"];
  z.melder["k:p1.a~p6.a"] = ["C0:AA:BB:CC:DD:EE/1"];
  const weniger = kopie(OVAL);
  weniger.signals = weniger.signals.filter(s => s.id !== "s2");
  const {zustand: neu, bericht} = gleicheAb(z, T.importiereOmrp(weniger));
  assert.equal(neu.platz.s2, undefined);
  assert.equal(neu.namen.s2, undefined);
  assert.deepEqual(Object.keys(neu.melder), ["k:p1.a~p6.a"]);
  assert.deepEqual(bericht.entfernt.map(k => k.id), ["s2"]);
  assert.equal(bericht.verloren.length > 0, true);
  assert.match(bericht.verloren.join("\n"), /Signal C/);
  assert.deepEqual(neu.platz.p1, z.platz.p1);
});

test("wiederverwendete ID mit anderem Stück zählt als entfernt und neu", () => {
  const z = zustand(OVAL);
  z.adressen.p6 = [55];
  const anders = kopie(OVAL);
  anders.nodes.find(n => n.id === "p6").piece = "maerklin-c/99999";
  const {zustand: neu, bericht} = gleicheAb(z, T.importiereOmrp(anders));
  assert.deepEqual(bericht.neu.map(k => k.id), ["p6"]);
  assert.deepEqual(bericht.entfernt.map(k => k.id), ["p6"]);
  assert.equal(neu.platz.p6, undefined);
  assert.deepEqual(neu.adressen.p6, anders.nodes.find(n => n.id === "p6").addresses);
  assert.deepEqual(neu.platz.p1, z.platz.p1);
});

test("Adressen: eigene bleiben, nie angefasste folgen dem neuen Plan", () => {
  const z = zustand(OVAL);
  z.adressen.p1 = [77];                              // vom Nutzer geändert
  const neuer = kopie(OVAL);
  neuer.nodes.find(n => n.id === "p1").addresses = [5];
  neuer.nodes.find(n => n.id === "p6").addresses = [6];
  const {zustand: neu} = gleicheAb(z, T.importiereOmrp(neuer));
  assert.deepEqual(neu.adressen.p1, [77]);
  assert.deepEqual(neu.adressen.p6, [6]);
});

test("Schnitte: bestehende bleiben, ein verschwundener Schnitt wird gemeldet", () => {
  const z = zustand(OVAL);
  const schnitte = z.schnitte.map(s => s.kante);
  const {zustand: neu} = gleicheAb(z, T.importiereOmrp(kopie(OVAL)));
  assert.deepEqual(neu.schnitte.map(s => s.kante), schnitte);
  z.schnitte = [];                                   // bewusst ohne Schnitt: kein neuer Vorschlag
  assert.deepEqual(gleicheAb(z, T.importiereOmrp(kopie(OVAL))).zustand.schnitte, []);
});

test("Signal teilt eine geschnittene Verbindung: der Schnitt zieht um, die Anschlüsse behalten Platz, Form und Drehung", () => {
  const z = zustand(OVAL);
  const kante = z.schnitte[0].kante;                         // p1.a~p6.a, im Kreis vorgeschlagen
  const [s1, s2] = [`S:${kante}:1`, `S:${kante}:2`];
  Object.assign(z.platz, {[s1]: {x: 1, y: 5}, [s2]: {x: 20, y: 5}});
  z.drehung[s1] = 3;
  z.wahlKachel[s2] = "anschluss-ziel_O";
  z.wahlKachel[`${s2}|anker`] = {p: "W"};
  const mehr = kopie(OVAL);
  mehr.signals.push({id: "sN", signal: "db/hp-light", name: "neu", kind: "home", form: "light", aspects: ["hp0", "hp1"], addresses: [],
                     location: {edge: kante, atMm: 1500, direction: "forward", side: "right"}});
  const basis = T.importiereOmrp(mehr);
  assert.equal(basis.kanten[kante], undefined, "das Signal teilt die Kante");
  const {zustand: neu, bericht} = gleicheAb(z, basis);
  assert.deepEqual(bericht.verloren, []);
  assert.equal(neu.schnitte.length, 1);
  assert.equal(neu.schnitte[0].name, z.schnitte[0].name);
  const neueKante = neu.schnitte[0].kante;
  assert.ok(basis.kanten[neueKante]);
  // Anschluss 1 lag am Ende p1.a der alten Kante – dort liegt er weiter
  const ende = id => { const [, k, seite] = /^S:(.+):([12])$/.exec(id); const e = basis.kanten[k]; return seite === "1" ? e.a : e.b; };
  const [n1] = Object.keys(neu.drehung);
  assert.equal(neu.drehung[n1], 3);
  assert.deepEqual(neu.platz[n1], {x: 1, y: 5});
  const n2 = Object.keys(neu.platz).find(id => id.startsWith("S:") && id !== n1);
  assert.deepEqual(neu.platz[n2], {x: 20, y: 5});
  assert.equal(neu.wahlKachel[n2], "anschluss-ziel_O");
  assert.deepEqual(neu.wahlKachel[`${n2}|anker`], {p: "W"});
  assert.equal(ende(n1).knoten, "p1", "Anschluss 1 bleibt an der Seite von p1");
  assert.equal(ende(n2).knoten, "sN", "Anschluss 2 hängt jetzt am neuen Signal");
});
