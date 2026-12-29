"use strict";
// STOPP im Hub (direkt an die Anlage, Alarm ohne Bestätigung, auch über der Demo) und Ereignisstrom verborgener Tabs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const app = path.join(__dirname, "..");
const lies = name => fs.readFileSync(path.join(app, name), "utf8");
const warte = () => new Promise(f => setImmediate(f));

/** Ein Element, das sich nur merkt, was die Seite mit ihm tut. */
function element() {
  const klassen = new Set();
  const el = {
    open: false, textContent: "", title: "", value: "", checked: false, dataset: {}, style: {}, kinder: [], children: [], hoerer: {},
    classList: {add: k => klassen.add(k), remove: k => klassen.delete(k), contains: k => klassen.has(k),
                toggle: (k, an = !klassen.has(k)) => { if (an) klassen.add(k); else klassen.delete(k); return an; }},
    append: (...k) => el.kinder.push(...k), prepend() {}, remove() {}, close() { el.open = false; }, showModal() { el.open = true; },
    setAttribute() {}, getAttribute: () => "", addEventListener: (art, f) => { el.hoerer[art] = f; }, hidePopover() {}, click() {},
  };
  el.firstChild = {textContent: ""};
  return el;
}

function rahmen(antworten) {
  const rufe = [], angehaengt = [], hoerer = {}, knopf = element();
  const window = {parent: null, addEventListener() {}};
  window.parent = window;
  const R = vm.runInNewContext(lies("rahmen.js") + "\nRahmen", {
    window, location: {protocol: "http:"}, localStorage: {getItem: () => null}, AbortController, clearTimeout, clearInterval, setInterval: () => 1,
    setTimeout: (f, ms) => ms <= 1500 ? setTimeout(f, 10) : 0,            // die 1,5 s der Anfrage im Zeitraffer
    fetch: (pfad, o) => { rufe.push([pfad, o.method, o.body]); return antworten.shift()(o); },
    document: {documentElement: {dataset: {}}, body: {dataset: {seite: "editor"}, append: (...k) => angehaengt.push(...k)},
      createElement: element, addEventListener: (art, f) => { hoerer[art] = f; }, getElementById: id => id === "kopf-stop" ? knopf : null,
      querySelector: () => null, querySelectorAll: () => []},
  });
  return {R, rufe, knopf, hoerer, alarm: () => angehaengt.find(e => e.className === "stopp-alarm")};
}

const gut = async () => ({ok: true, json: async () => ({ok: true})});
const schlecht = async () => ({ok: false, status: 502, json: async () => ({fehler: "STOPP nicht bestätigt – Netzteil ziehen. Keine Antwort vom Bus"})});
const haengt = o => new Promise((_, nein) => o.signal.addEventListener("abort", () => nein(new Error("abgebrochen"))));

test("STOPP geht direkt an den Hub; ohne Bestätigung bleibt ein lauter Alarm mit „Nochmal“", async () => {
  const s = rahmen([schlecht, haengt, gut]);
  assert.equal(await s.R.stopp(), false);
  assert.deepEqual(s.rufe[0], ["../api/gleisspannung", "POST", '{"ein":false}']);
  const alarm = s.alarm(), [titel, grund, nochmal] = alarm.kinder;
  assert.ok(alarm.open);
  assert.equal(titel.textContent, "STOPP nicht bestätigt – Netzteil ziehen");
  assert.equal(grund.textContent, "Keine Antwort vom Bus");
  let gehalten = false;
  alarm.hoerer.cancel({preventDefault: () => { gehalten = true; }});
  assert.ok(gehalten, "Esc räumt den Alarm nicht weg");
  assert.equal(await s.R.stopp(), false, "schweigt der Hub, ist nach 1,5 s Schluss");
  assert.equal(grund.textContent, "Der Hub antwortet nicht.");
  assert.ok(alarm.open);
  nochmal.onclick();
  await warte(); await warte();
  assert.equal(s.rufe.length, 3);
  assert.equal(alarm.open, false);
});

test("Allein: der STOP in der Kopfleiste schaltet ab; im Hub ist er ausgeblendet", async () => {
  const s = rahmen([gut]);
  s.hoerer.DOMContentLoaded();
  s.knopf.onclick();
  assert.equal(s.rufe.length, 1);
  for (const seite of ["index.html", "Stelltisch-Editor.html", "Einstellungen.html"]) {
    const html = fs.readFileSync(path.join(app, "..", seite), "utf8");
    assert.match(html, /<button type="button" class="stopp nur-allein" id="kopf-stop"/, seite);
  }
});

/** Das Skript des Stelltischs mit nachgestellter Umgebung; plan: gespeicherter Spurplan oder null (dann zeigt er die Demo). */
async function stelltisch(plan, modus = "browser") {
  const elemente = {}, getan = [], stoppe = [];
  const $ = id => elemente[id] ||= element();
  let optionen = null, strom = null, offen = null;
  const tisch = new Proxy({leistenFelder: 0}, {get: (o, k) => k in o ? o[k] : k === "then" ? undefined : (...a) => {
    if (k === "taste") getan.push(a[0].gt);
  }});
  const nichts = new Proxy(function () {}, {get: (_, k) => k === "then" ? undefined : nichts, apply: () => nichts});
  const skript = lies("stelltisch.html").split("<script>").at(-1).split("</script>")[0].replace("/*{{PLAN}}*/null", '{"name": "Demo"}');
  vm.runInNewContext(skript, {
    document: {getElementById: $, addEventListener() {}, body: element(), documentElement: element(), createElement: element},
    addEventListener() {}, setTimeout: () => 0, clearTimeout() {}, console,
    Rahmen: {amPi: true, merke: {lies: () => null, setze() {}}, icon: () => "", stopp: async () => { stoppe.push(1); }},
    Ton: {klang: () => nichts, waechter: () => nichts}, Erklaerung: nichts, Kern: {esc: t => t}, KACHELN: {},
    Stellwerk: {EINSTELLUNGEN: {}},
    Stelltisch: {erzeuge: (_svg, _plan, _k, o) => { optionen = o; o.aenderung({gleisspannung: true}); return tisch; }, cansend: () => ""},
    Anzeige: {gesten: () => nichts, tastenleiste: () => nichts, strom: (f, _t, _r, o) => { strom = f; offen = o; },
              holeJson: async pfad => pfad === "api/info" ? {name: "stellwerk", spurplan: !!plan, stellwerk: modus} : null},
    fetch: async () => plan ? {ok: true, status: 200, text: async () => JSON.stringify(plan)} : {ok: false, status: 404},
  });
  for (let i = 0; i < 10; i++) await warte();
  const stand = ein => strom({typ: "stand", gleisspannung: ein, verbindung: {anbindung: {verbunden: true}, bus: {ok: true}}});
  return {$, getan, stoppe, stand, strom: () => strom, offen: () => offen(), optionen: () => optionen};
}

test("Demo im Hub: STOP trifft die echte Anlage, die Lampe zeigt sie, und die Demo ist als Simulation markiert", async () => {
  const s = await stelltisch(null);
  s.stand(true);
  s.$("stop").onclick();
  assert.deepEqual([s.stoppe.length, s.getan], [1, []]);
  assert.equal(s.$("l-gleis").firstChild.textContent, "Gleis EIN");
  assert.equal(s.$("demo-marke").classList.contains("versteckt"), false);
  s.strom()({typ: "gleisspannung", ein: false});
  assert.equal(s.$("l-gleis").firstChild.textContent, "Gleis AUS");
  assert.equal(s.$("stop").textContent, "STOP", "die Demo schaltet die echte Anlage nie ein");
  assert.equal(s.optionen().stopp(), true, "die STOP-Taste im Plan: abschalten und mitsimulieren");
  assert.equal(s.stoppe.length, 2);
});

test("Echter Spurplan: STOP geht direkt hinaus, GO weiter über den Tisch", async () => {
  const s = await stelltisch({name: "Meine", raster: {}, felder: []});
  s.stand(true);
  s.$("stop").onclick();
  assert.deepEqual([s.stoppe.length, s.getan], [1, []]);
  assert.equal(s.$("demo-marke").classList.contains("versteckt"), true);
  assert.equal(s.optionen().stopp(), false);
  s.stand(false);
  s.strom()({typ: "gleisspannung", ein: false});
  s.$("stop").onclick();
  assert.deepEqual(s.getan, ["GO"]);
  // die STOP-Taste im Plan fragt stopp(), bevor der Tisch oder der Server sie bekommt
  assert.match(lies("stelltisch.js"), /function tasteDruecken\(t\) \{\s*if \(t\.gt === "STOP" && stopp && !stopp\(\)\) return;/);
});

test("Ein verborgener Tab schließt den Ereignisstrom und holt beim Zurückkommen nach, ohne „getrennt“", () => {
  const stroeme = [], hoerer = {}, meldungen = [];
  let getrennt = 0, zurueck = 0;
  const document = {hidden: false, addEventListener: (art, f) => { hoerer[art] = f; }, removeEventListener() {}};
  class EventSource {
    constructor() { this.zu = false; stroeme.push(this); }
    close() { this.zu = true; }
  }
  const A = vm.runInNewContext(lies("anzeige.js") + "\nAnzeige", {document, EventSource, location: {protocol: "http:"}});
  A.strom(m => meldungen.push(m.typ), () => getrennt++, () => zurueck++);
  document.hidden = true; hoerer.visibilitychange();
  assert.deepEqual([stroeme.length, stroeme[0].zu], [1, true]);
  document.hidden = false; hoerer.visibilitychange(); hoerer.visibilitychange();
  assert.deepEqual([stroeme.length, stroeme[1].zu, zurueck, getrennt], [2, false, 1, 0]);
  stroeme[1].onmessage({data: '{"typ":"stand"}'});
  assert.deepEqual(meldungen, ["stand"]);
  assert.doesNotMatch(lies("editor.js"), /new EventSource/, "auch der Editor geht über Anzeige.strom");
});

test("Verborgen bleibt der Strom nur offen, wo der Tab selbst das Stellwerk ist (Browser-Modus)", async () => {
  const plan = {name: "Meine", raster: {}, felder: []};
  assert.equal((await stelltisch(plan, "browser")).offen(), true);
  assert.equal((await stelltisch(plan, "server")).offen(), false);
  const stroeme = [], hoerer = {};
  const document = {hidden: true, addEventListener: (art, f) => { hoerer[art] = f; }, removeEventListener() {}};
  class EventSource { constructor() { stroeme.push(this); } close() { this.zu = true; } }
  const A = vm.runInNewContext(lies("anzeige.js") + "\nAnzeige", {document, EventSource, location: {protocol: "http:"}});
  A.strom(() => {}, undefined, undefined, () => true);
  hoerer.visibilitychange();
  assert.deepEqual([stroeme.length, !!stroeme[0].zu], [1, false], "auch verborgen geladen und verborgen geblieben: offen");
});

test("Vollbild: eigener STOP in der Statuszeile, mindestens 44 px, auch eingebettet, auf demselben Weg", async () => {
  const s = await stelltisch(null);
  s.$("vb-stop").onclick();
  assert.deepEqual([s.stoppe.length, s.getan], [1, []]);
  const html = fs.readFileSync(path.join(app, "..", "Stelltisch.html"), "utf8");
  const zeile = html.slice(html.indexOf('<div class="statuszeile"'), html.indexOf("</main>"));
  assert.match(zeile, /id="vb-stop"/, "in der Leiste, nicht über dem Plan");
  assert.match(html, /button\.vb-stop\{[^}]*min-height:48px/);
  assert.match(html, /body:not\(\.vollbild\) \.statuszeile>button\.vb-stop\{display:none\}/);
  assert.doesNotMatch(html, /eingebettet[^{}\n]*vb-stop/);
});
