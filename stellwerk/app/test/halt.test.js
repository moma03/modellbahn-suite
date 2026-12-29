// Halt als Zustand der Zentrale (Z21): Strom ist an, aber bis GO fährt nichts – das zeigen die Lampen.
// Aufruf: node --test app/test/
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Stellwerk = require("../stellwerk.js");

const WURZEL = path.join(__dirname, "..", "..");
const KACHELN = JSON.parse(fs.readFileSync(path.join(WURZEL, "kacheln", "kacheln.json"), "utf8")).kacheln;
const DEMO = JSON.parse(fs.readFileSync(path.join(WURZEL, "app", "demo-spurplan.json"), "utf8"));

test("angehalten kommt aus Meldung und Stand, und GO geht trotz vorhandenem Strom hinaus", () => {
  const ausgabe = [], w = Stellwerk.erzeuge(DEMO, KACHELN, {ausgabe: b => ausgabe.push(b)});
  w.stand({gleisspannung: true, angehalten: true});
  assert.equal(w.Z.angehalten, true);
  assert.equal(w.schnappschuss().angehalten ?? w.Z.angehalten, true);
  w.taste({gt: "GO"});
  assert.deepEqual(ausgabe.at(-1), {typ: "gleisspannung", ein: true});
  assert.equal(w.Z.angehalten, true, "erst die Meldung der Anlage hebt den Halt auf");
  w.extern({typ: "gleisspannung", ein: true, angehalten: false});
  assert.equal(w.Z.angehalten, false);
  w.extern({typ: "gleisspannung", ein: true, angehalten: true});
  assert.equal(w.Z.angehalten, true);
  w.stand({gleisspannung: true});
  assert.equal(w.Z.angehalten, false, "fehlt das Feld, gilt: kein Halt");
});
