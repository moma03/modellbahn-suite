"use strict";
// Signalplan (signalplan.js) und die Zusatzanzeiger: Regelgleis, Gegengleis, fehlende und entbehrliche Signale, Tempo.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Signalplan = require("../signalplan.js");
const Stellwerk = require("../stellwerk.js");
const Kern = require("../kern.js");
const Gleisnetz = require("../gleisnetz.js");
const KACHELN = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "kacheln", "kacheln.json"), "utf8")).kacheln;

const f = (x, y, k, id, mehr) => ({x, y, k, ...(id ? {id} : {}), ...mehr});
const plan = (felder, elemente = {}) => ({raster: {spalten: 12, zeilen: 5}, felder,
  elemente: Object.fromEntries(felder.filter(x => x.id).map(x => [x.id, {name: x.id, ...elemente[x.id]}]))});
const sieh = (...a) => Signalplan.untersuche(plan(...a), KACHELN);
const texte = l => l.map(x => x.text).join("\n");
const netz = (felder, elemente) => {
  const p = plan(felder, elemente), m = Kern.felderLesen(p, KACHELN);
  for (const x of m.values()) x.el = x.id ? {id: x.id, cfg: p.elemente[x.id], feld: x} : null;
  return Gleisnetz.erzeuge(m);
};

// Ausfahrt A auf eine zweigleisige Strecke; unten ist nach rechts das Regelgleis
const AUSFAHRT = [f(0, 1, "signal-hp_O", "A"), f(1, 1, "anzeiger-zs6_O"), f(2, 1, "weiche_W-O-NO", "W1"), f(3, 1, "gleis_W-O"), f(4, 1, "streckenende_O", "Z1"),
  f(3, 0, "knick_O-SW"), f(4, 0, "streckenende_O", "Z2")];

/** Leuchtet der Anzeiger in Feld `key` nach Zugstraße start → ziel? */
function leuchtet(felder, key, start, ziel, elemente) {
  const wecker = [], uhr = {jetzt: () => 0, setTimeout: g => wecker.push(g), clearTimeout() {}};
  const w = Stellwerk.erzeuge(plan(felder, elemente), KACHELN, {uhr, einstellungen: {durchrutschwegZeit: 0}});
  const vorher = w.anzeigerAn(w.felder.get(key));
  assert.equal(vorher, false, "ohne Fahrstraße dunkel");
  for (const id of [start, ziel]) { const x = felder.find(q => q.id === id); w.taste({feld: `${x.x},${x.y}`, rolle: "zt"}); }
  for (let i = 0; i < 20 && w.elemente[start].begriff === "Hp0" && wecker.length; i++) wecker.splice(0).forEach(g => g());
  assert.match(w.elemente[start].begriff, /Hp[12]/, `${start} → ${ziel}`);
  return w.anzeigerAn(w.felder.get(key));
}

test("Zs 6 leuchtet nur bei Fahrt auf das Gegengleis", () => {
  assert.equal(leuchtet(AUSFAHRT, "1,1", "A", "Z1"), false);
  assert.equal(leuchtet(AUSFAHRT, "1,1", "A", "Z2"), true);
});

test("Richtungspfeile gehen vor: eingleisig kennt kein Gegengleis, umgedrehte Pfeile tauschen die Seiten", () => {
  const mit = (unten, oben) => [...AUSFAHRT.filter(x => x.x < 4), f(4, 1, unten), f(4, 0, oben), f(5, 1, "streckenende_O", "Z1"), f(5, 0, "streckenende_O", "Z2")];
  const ein = mit("pfeil-eingleisig_W-O", "pfeil-eingleisig_W-O");
  assert.equal(leuchtet(ein, "1,1", "A", "Z2"), false);
  const links = mit("pfeil-zu_O-W", "pfeil-ab_O-W");           // Linksverkehr
  assert.equal(leuchtet(links, "1,1", "A", "Z1"), true);
  assert.equal(leuchtet(links, "1,1", "A", "Z2"), false);
});

test("Der Anzeiger gehört zu seinem Signal: davor, dahinter, nie in Gegenrichtung", () => {
  const davor = [f(0, 1, "anzeiger-zs6_O"), ...AUSFAHRT.filter(x => x.x !== 1).map(x => ({...x, x: x.x < 1 ? 1 : x.x}))];
  assert.equal(leuchtet(davor, "0,1", "A", "Z2"), true);
  const gegen = AUSFAHRT.map(x => x.x === 1 ? {...x, k: "anzeiger-zs6_W"} : x);
  assert.equal(leuchtet(gegen, "1,1", "A", "Z2"), false);
});

test("Zs 3 leuchtet nur über den Bogen einer Weiche", () => {
  const zs3 = AUSFAHRT.map(x => x.x === 1 ? {...x, k: "anzeiger-zs3_O"} : x);
  assert.equal(leuchtet(zs3, "1,1", "A", "Z1"), false);
  assert.equal(leuchtet(zs3, "1,1", "A", "Z2"), true);
});

test("Streckenenden: in jede Himmelsrichtung ist rechts das Regelgleis; einzeln und zu dritt bleibt es offen", () => {
  const paar = (ri, p, q) => { const n = netz([f(...p, `streckenende_${ri}`, "P"), f(...q, `streckenende_${ri}`, "Q")]); return [p, q].map(z => n.streckenart(z.join(","), "hinaus")); };
  assert.deepEqual(paar("O", [3, 0], [3, 1]), ["gegen", "regel"]);
  assert.deepEqual(paar("W", [3, 0], [3, 1]), ["regel", "gegen"]);
  assert.deepEqual(paar("S", [3, 3], [4, 3]), ["regel", "gegen"]);
  assert.deepEqual(paar("N", [3, 0], [4, 0]), ["gegen", "regel"]);
  assert.deepEqual(paar("SO", [9, 4], [10, 4]), ["regel", "gegen"]);
  assert.equal(netz([f(3, 0, "streckenende_O", "P")]).streckenart("3,0", "hinaus"), null);
  const drei = netz([0, 1, 2].map(y => f(3, y, "streckenende_O", "P" + y)));
  assert.deepEqual([0, 1, 2].map(y => drei.streckenart(`3,${y}`, "hinaus")), [null, null, null]);
});

test("Schnitt: das Gleis behält auf der anderen Seite seine Richtung", () => {
  const p = plan([f(3, 0, "anschluss-ende_O", "a"), f(3, 1, "anschluss-ende_O", "b"), f(6, 3, "anschluss-ende_W", "c")], {a: {schnitt: "1"}, b: {schnitt: "2"}, c: {schnitt: "2"}});
  const m = Kern.felderLesen(p, KACHELN);
  for (const x of m.values()) x.el = {id: x.id, cfg: p.elemente[x.id], feld: x};
  const n = Gleisnetz.erzeuge(m);
  assert.equal(n.streckenart("3,1", "hinaus"), "regel");
  assert.equal(n.streckenart("6,3", "herein"), "regel");
  assert.equal(n.streckenart("6,3", "hinaus"), "gegen");
});

// Strecke von links, Weiche, zwei Bahnsteiggleise
const einfahrt = (...vorn) => [f(0, 0, "streckenende_W", "S1"), ...vorn, f(3, 0, "weiche_W-O-SO", "W1"), f(4, 0, "gleis_W-O"), f(5, 0, "prellbock-ziel_O", "G1"), f(4, 1, "knick_O-NW"), f(5, 1, "prellbock-ziel_O", "G2")];

test("Einfahrsignal: fehlt, nur Sperrsignal, vorhanden", () => {
  assert.match(texte(sieh(einfahrt(f(1, 0, "gleis_W-O"), f(2, 0, "gleis_W-O"))).fehlt), /Strecke|Ziel S1 zu Weiche W1: Kommen hier Züge an, fehlt ein Hauptsignal/);
  assert.match(texte(sieh(einfahrt(f(1, 0, "gleis_W-O"), f(2, 0, "signal-ls_O", "Ls1"))).fehlt), /Signal Ls1 ist nur ein Sperrsignal/);
  const gut = sieh(einfahrt(f(1, 0, "gleis_W-O"), f(2, 0, "signal-hp_O", "A")));
  assert.deepEqual(gut.fehlt, []);
  assert.deepEqual(gut.weg, []);
  assert.match(texte(gut.dazu), /Gleis G1 zu Weiche W1: Ohne Signal kann hier keine Fahrt beginnen/);
});

test("Kann weg: Sperrsignal hinter dem Hauptsignal, Blocksignal", () => {
  assert.match(texte(sieh(einfahrt(f(1, 0, "signal-hp_O", "A"), f(2, 0, "signal-ls_O", "Ls1"))).weg), /Signal Ls1: Signal A deckt Weiche W1 schon/);
  assert.match(texte(sieh(einfahrt(f(1, 0, "signal-hp_O", "B"), f(2, 0, "signal-hp_O", "A"))).weg), /Signal B sichert keine Weiche/);
});

test("Sperrsignal vor einem Rangierziel bleibt: Dort beginnt der Rückweg", () => {
  const p = einfahrt(f(1, 0, "signal-hp_O", "A"), f(2, 0, "rangierziel_O-W", "R1"), f(3, 0, "signal-ls_O", "Ls1")).map((x, i) => i > 3 ? {...x, x: x.x + 1} : x);
  assert.deepEqual(sieh(p).weg, []);
  assert.match(texte(sieh(p.map(x => x.id === "R1" ? f(2, 0, "gleis_W-O") : x)).weg), /Signal Ls1: Signal A deckt/);
});

test("Am Bahnsteig gehört ein Signal vor die Weiche", () => {
  const p = einfahrt(f(1, 0, "gleis_W-O"), f(2, 0, "signal-hp_O", "A")).map(x => x.x === 4 && !x.y ? {...x, bahnsteig: "oben"} : x);
  assert.match(texte(sieh(p).fehlt), /Vom Bahnsteig zu Weiche W1/);
});

test("Gegengleis: Zs 6 vorschlagen, überflüssiges Zs 6 melden", () => {
  assert.match(texte(sieh(AUSFAHRT.map(x => x.x === 1 ? f(1, 1, "gleis_W-O") : x)).dazu), /Signal A: Fahrten bis Ziel Z2 führen auf das Gegengleis/);
  assert.doesNotMatch(texte(sieh(AUSFAHRT).dazu), /Gegengleis. Ein Zs 6/);
  assert.match(texte(sieh(AUSFAHRT.filter(x => x.y)).weg), /Zs 6 in Feld 2\/2 leuchtet nie/);
});

test("Tempo: 40 über normale, 60 über schlanke Weichen, Hinweis ohne Hp 2", () => {
  assert.equal(texte(sieh(AUSFAHRT).tempo), "Signal A: 40 km/h bis Ziel Z2 (über Weiche W1). Freie Fahrt bis Ziel Z1.");
  const schlank = {W1: {langsam: ["abzweig"], quelle: {name: "Schlanke Weiche rechts, R = 1114,6 mm, 12,1°"}}};
  assert.match(texte(sieh(AUSFAHRT, schlank).tempo), /60 km\/h bis Ziel Z2.*Zs 3 und einer 6/);
  assert.match(texte(sieh(AUSFAHRT, {A: {begriffe: {Hp0: [], Hp1: []}}}).tempo), /kennt kein Hp 2/);
  assert.match(texte(sieh(AUSFAHRT, {W1: {langsam: ["gerade", "abzweig"]}}).tempo), /zeigt nie freie Fahrt/);
});

test("Der Demo-Spurplan und ein leerer Plan laufen durch", () => {
  assert.ok(sieh([]).fehlt);
  const demo = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "demo-spurplan.json"), "utf8"));
  assert.ok(Signalplan.untersuche(demo.spurplan || demo, KACHELN).tempo.length);
});

test("Regel- oder Gegengleis am Streckenende eingetragen: geht der Annahme vor, gilt am anderen Schnittende umgekehrt", () => {
  const n = netz(AUSFAHRT, {Z1: {streckengleis: "gegen"}, Z2: {streckengleis: "eingleisig"}});
  assert.deepEqual([n.streckenart("4,1", "hinaus"), n.streckenart("4,1", "herein"), n.streckenart("4,0", "hinaus")], ["gegen", "regel", "eingleisig"]);
  const m = netz([f(0, 0, "anschluss-ende_W", "a"), f(5, 0, "anschluss-ende_O", "b")], {a: {schnitt: "1", streckengleis: "gegen"}, b: {schnitt: "1"}});
  assert.deepEqual([m.streckenart("0,0", "hinaus"), m.streckenart("5,0", "hinaus"), m.streckenart("5,0", "herein")], ["gegen", "regel", "gegen"]);
  assert.equal(leuchtet(AUSFAHRT, "1,1", "A", "Z1", {Z1: {streckengleis: "gegen"}}), true, "das Zs 6 folgt der Angabe");
});

test("Zs 6, dessen Strecke nicht zu erkennen ist: Der Editor sagt es", () => {
  const allein = AUSFAHRT.filter(x => x.y);
  assert.match(texte(sieh(allein).dazu), /nicht zu erkennen/);
  assert.doesNotMatch(texte(sieh(AUSFAHRT).dazu), /nicht zu erkennen/);
});
