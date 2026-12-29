"use strict";
// Einbetten in den Hub: die gebauten Seiten bringen alles Nötige selbst mit, und rahmen.js hört nur auf die eigene Herkunft
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const app = path.join(__dirname, "..");
for (const seite of ["index.html", "Stelltisch.html", "Stelltisch-Editor.html", "Hilfe.html", "Einstellungen.html"]) {
  test(`Einbettbar: ${seite}`, () => {
    const s = fs.readFileSync(path.join(app, "..", seite), "utf8");
    assert.ok(s.indexOf('classList.add("eingebettet")') > 0);
    assert.ok(s.indexOf('classList.add("eingebettet")') < s.indexOf('<header class="kopf">'), "vor der Kopfleiste, sonst blitzt sie auf");
    assert.ok(s.includes("html.eingebettet .kopf nav"));
    assert.ok(s.includes('modul: "stellwerk"'));
    assert.ok(s.includes('<a class="kopf-zurueck" href="Stelltisch.html">‹ Stelltisch</a>'));
    assert.ok(s.includes(".kopf-zurueck{display:none}"), "allein läuft die Seite wie bisher");
    assert.ok(s.includes("html.eingebettet body:not([data-seite=stelltisch]) .kopf-zurueck{"));
  });
}

test("Thema vom Hub: nur von derselben Herkunft und ohne die gespeicherte Wahl zu ändern", () => {
  const hoerer = {}, gesendet = [], speicher = {"stellwerk-thema": "hell"}, dataset = {};
  const window = {addEventListener: (art, f) => { const alt = art === "load" && hoerer[art]; hoerer[art] = alt ? () => { alt(); f(); } : f; },
    parent: {postMessage: m => gesendet.push(m)}};
  const rahmen = vm.runInNewContext(fs.readFileSync(path.join(app, "rahmen.js"), "utf8") + "\nRahmen", {
    window, URL, location: {protocol: "http:", hostname: "pi.local", origin: "http://pi.local:8080", href: "http://pi.local:8080/"}, document: {documentElement: {dataset}, addEventListener: (art, f) => { hoerer[art] = f; }},
    localStorage: {getItem: k => speicher[k] ?? null, setItem: (k, w) => { speicher[k] = w; }, removeItem: k => { delete speicher[k]; }},
  });
  const schicke = (origin, thema) => hoerer.message({origin, data: {suite: 1, typ: "thema", thema}});
  schicke("http://fremd.example:8090", "dunkel");
  schicke("null", "dunkel");
  schicke("http://pi.local:8090", "dunkel");              // gleicher Rechner, anderer Port: nicht der Hub
  assert.equal(dataset.thema, "hell");
  schicke("http://pi.local:8080", "dunkel");
  assert.equal(dataset.thema, "dunkel");
  schicke("http://pi.local:8080", "auto");
  assert.equal(dataset.thema, undefined);
  assert.equal(rahmen.thema(), "hell");
  assert.deepEqual(speicher, {"stellwerk-thema": "hell"});
  hoerer.load();
  assert.equal(JSON.stringify(gesendet), '[{"suite":1,"typ":"bereit","modul":"stellwerk"}]');
  // Ein Verweis auf den Planer geht an den Hub, alle anderen bleiben Links
  gesendet.length = 0;
  let verhindert = 0;
  const tippe = a => hoerer.click({preventDefault: () => verhindert++, target: {closest: wahl => wahl === "a[data-gleisplaner]" ? a : null}});
  tippe({href: "http://pi.local:8080/gleisplan/"});
  tippe(null);
  assert.equal(verhindert, 1);
  assert.equal(JSON.stringify(gesendet), '[{"suite":1,"typ":"oeffnen","modul":"gleisplan","pfad":""}]');
});

test("Verweise auf den Planer nur, wenn die Suite das Modul hat", async () => {
  for (const gleisplaner of [true, false]) {
    const klassen = new Set();
    const hoerer = {}, window = {addEventListener: (art, f) => { hoerer[art] = f; }};
    window.parent = window;
    vm.runInNewContext(fs.readFileSync(path.join(app, "rahmen.js"), "utf8"), {
      window,
      location: {protocol: "http:"}, localStorage: {getItem: () => null},
      document: {addEventListener: () => {}, documentElement: {dataset: {}, classList: {toggle: (k, an) => klassen[an ? "add" : "delete"](k)}}},
      fetch: async () => ({ok: true, json: async () => ({gleisplaner})}),
    });
    hoerer.load();
    await new Promise(fertig => setImmediate(fertig));
    assert.equal(klassen.has("mit-gleisplaner"), gleisplaner);
  }
  for (const seite of ["index.html", "Stelltisch.html", "Stelltisch-Editor.html"]) {
    const s = fs.readFileSync(path.join(app, "..", seite), "utf8");
    assert.ok(s.includes("html:not(.mit-gleisplaner) [data-gleisplaner]{display:none!important}"), seite);
    assert.ok(!s.includes("planer/index.html"), seite);
    for (const a of s.match(/<a [^>]*href="\.\.\/gleisplan\/"[^>]*>/g) || []) assert.match(a, /data-gleisplaner/, seite);
  }
});
