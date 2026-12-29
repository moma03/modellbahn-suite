/* Suite.stopp() und die Ereignisströme mit einem winzigen Ersatz-Browser; aufgerufen von test_suite_js.py. */
"use strict";
const assert = require("assert");
const knoten = tag => ({tag, kinder: [], attrs: {}, parentNode: null,
  setAttribute(k, w) { this.attrs[k] = w; }, removeAttribute(k) { delete this.attrs[k]; }, addEventListener(t, f) { this["auf_" + t] = f; },
  append(...k) { for (const x of k) { if (typeof x === "object") x.parentNode = this; this.kinder.push(x); } },
  remove() { const p = this.parentNode; if (p) p.kinder.splice(p.kinder.indexOf(this), 1); this.parentNode = null; }});
const text = k => typeof k === "string" ? k : (k.kinder || []).map(text).join(" ");
const horcher = {};
global.window = global;
window.parent = window;
global.document = {visibilityState: "visible", documentElement: {dataset: {}, classList: {add() {}}}, body: knoten("body"),
  createElement: knoten, createElementNS: (_, t) => knoten(t), querySelectorAll: () => [],
  addEventListener: (t, f) => (horcher[t] ||= new Set()).add(f), removeEventListener: (t, f) => horcher[t]?.delete(f)};
global.location = {pathname: "/hub/", origin: "http://x"};
global.addEventListener = global.removeEventListener = () => {};
const stroeme = [];
global.EventSource = class { constructor(url) { this.url = url; this.offen = true; stroeme.push(this); } close() { this.offen = false; } };
const sichtbar = wert => { document.visibilityState = wert; for (const f of horcher.visibilitychange || []) f(); };
const Suite = require(process.argv[2]);
const alarm = () => document.body.kinder.find(k => k.attrs?.class === "stopp-alarm");
const antwort = (status, daten) => async () => ({status, ok: status < 300, json: async () => daten});

(async () => {
  // bestätigt: kein Alarm
  let gerufen;
  global.fetch = async (url, o) => { gerufen = [url, o.body]; return antwort(200, {ok: true})(); };
  assert.strictEqual(await Suite.stopp(), true);
  assert.deepStrictEqual(gerufen, ["/api/gleisspannung", '{"ein":false}']);
  assert.ok(!alarm());
  // abgelehnt: Alarm mit Grund und „Nochmal STOPP“
  global.fetch = antwort(502, {fehler: "STOPP nicht bestätigt – Netzteil ziehen. Bus weg"});
  assert.strictEqual(await Suite.stopp(), false);
  assert.match(text(alarm()), /Netzteil ziehen.*Bus weg.*Nochmal STOPP/);
  // hängt: spätestens nach etwa 1,5 s Alarm
  global.fetch = (url, o) => new Promise((_, nein) => o.signal.addEventListener("abort", () => nein(new Error("abbruch"))));
  Suite.alarmZu();
  const t = Date.now();
  assert.strictEqual(await Suite.stopp(), false);
  assert.ok(Date.now() - t < 2500, "zu spät");
  assert.ok(alarm());
  // ein späterer bestätigter STOPP räumt ihn weg
  global.fetch = antwort(200, {ok: true});
  await Suite.stopp();
  assert.ok(!alarm() && !Suite.alarmOffen());

  // Ereignisströme: verborgen zu, sichtbar neu
  Suite.ereignisse("api/ereignisse", () => {});
  Suite.ereignisse("api/ereignisse", () => {}, null, {name: "fahrpult"});
  await new Promise(r => setTimeout(r, 80));
  const offen = () => stroeme.filter(s => s.offen).length;
  assert.strictEqual(offen(), 2);
  sichtbar("hidden");
  assert.strictEqual(offen(), 0);
  sichtbar("visible");
  assert.strictEqual(offen(), 2);

  // Was die Zentrale kann; ohne Angabe gilt Märklin
  assert.strictEqual(Suite.zentrale(null).ms2, true);
  assert.strictEqual(Suite.kannNicht(undefined, "mfx", 31), null);
  const z21 = {art: "z21", name: "Z21 (nachgebaut)", protokolle: ["mm", "dcc"], funktion_max: 31, funktion_max_je: {mm: 4}, simulation: true, ms2: false};
  assert.strictEqual(Suite.kannNicht(z21, "mfx"), "Z21 (nachgebaut) kann kein mfx.");
  assert.strictEqual(Suite.kannNicht(z21, "mm", 4), null);
  assert.match(Suite.kannNicht(z21, "mm", 5), /nur F0 bis F4/);
  assert.strictEqual(Suite.kannNicht(z21, "dcc", 31), null);
  assert.match(Suite.kannNicht({art: "dccex", name: "DCC-EX", protokolle: ["dcc"], funktion_max: 28}, "dcc", 29), /F0 bis F28/);
  assert.ok(Suite.simulation(z21, "z21:127.0.0.1") && Suite.simulation(null, "simulation"));
  assert.ok(!Suite.simulation({art: "z21", name: "Z21"}, "z21:192.168.0.111"));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
