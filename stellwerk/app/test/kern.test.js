// Aufruf: node --test app/test/   (aus dem Ordner software)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Kern = require("../kern.js");

test("Fingernähe: es zählt die nächste Taste, weit daneben keine", () => {
  const tasten = [{n: "a", x: 0, y: 0}, {n: "b", x: 40, y: 0}];
  assert.equal(Kern.naechste(tasten, 15, 5, 28).n, "a");
  assert.equal(Kern.naechste(tasten, 25, 5, 28).n, "b");
  assert.equal(Kern.naechste(tasten, 20, 60, 28), null);
  assert.equal(Kern.naechste([], 0, 0, 28), null);
});

test("Fangbereich: fingerbreit, wächst beim Vergrößern, höchstens ein halbes Feld", () => {
  assert.equal(Kern.tastenRadius(1.2), 28);
  assert.equal(Kern.tastenRadius(4), 56);
  assert.equal(Kern.tastenRadius(0.5), Kern.FB / 4);
});
