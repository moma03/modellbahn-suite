"use strict";
// Störungstöne (ton.js): wann Wecker und Hupe läuten und wann sie schweigen.
const test = require("node:test");
const assert = require("node:assert/strict");
const Ton = require("../ton.js");

function aufbau(an = true) {
  let jetzt = 1000, plan = null;
  const toene = [];
  const uhr = {jetzt: () => jetzt, setTimeout: (f, ms) => (plan = {f, zu: jetzt + ms}, 1), clearTimeout: () => { plan = null; }};
  const w = Ton.waechter({spiele: k => toene.push(k), stille: () => toene.push("-"), uhr, an});
  return {w, vor(ms) {
    const ende = jetzt + ms;
    while (plan && plan.zu <= ende) { const p = plan; plan = null; jetzt = p.zu; p.f(); }
    jetzt = ende;
  }, hole: () => toene.splice(0).join("")};
}
const RUHE = {W: false, S: false}, W = {W: true, S: false}, S = {W: false, S: true}, BEIDE = {W: true, S: true};

test("Läutet bei einer neuen Störung, bis quittiert ist", () => {
  const t = aufbau();
  t.w.stand(RUHE); t.w.stand(W);
  t.vor(4000);
  assert.equal(t.hole(), "WWW");
  t.w.stand(W);
  assert.equal(t.hole(), "", "derselbe Stand stößt nichts neu an");
  t.w.stand(RUHE); t.vor(9000);
  assert.equal(t.hole(), "-");
  t.w.stand(S);
  assert.equal(t.hole(), "S");
});

test("Zwei Störungen: wird eine quittiert, bleibt nur die andere", () => {
  const t = aufbau();
  t.w.stand(RUHE); t.w.stand(BEIDE);
  assert.equal(t.hole(), "WS");
  t.w.stand(S); t.vor(2000);
  assert.equal(t.hole(), "-SS");
});

test("Eine alte Störung läutet beim Laden nicht, eine neue danach schon", () => {
  const t = aufbau();
  t.w.stand(null); t.w.stand(W); t.vor(5000);
  assert.equal(t.hole(), "");
  t.w.stand(BEIDE);
  assert.equal(t.hole(), "S");
});

test("Ausgeschaltet, ohne Verbindung und nach einer Minute ist Ruhe", () => {
  const aus = aufbau(false);
  aus.w.stand(RUHE); aus.w.stand(W); aus.vor(3000);
  assert.equal(aus.hole(), "");
  aus.w.setze(true);
  assert.equal(aus.hole(), "W");
  aus.w.setze(false); aus.vor(3000);
  assert.equal(aus.hole(), "-");
  const t = aufbau();
  t.w.stand(RUHE); t.w.stand(W); t.w.stand(W, true); t.vor(3000);
  assert.equal(t.hole(), "W-");
  t.w.stand(W);
  assert.equal(t.hole(), "W", "Verbindung wieder da");
  t.vor(120000);
  assert.ok(t.hole().length <= 30);
  t.vor(10000);
  assert.equal(t.hole(), "");
});
