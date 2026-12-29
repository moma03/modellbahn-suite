// Aufruf: node --test app/test/   (aus dem Ordner software)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Stellwerk = require("../stellwerk.js");

const WURZEL = path.join(__dirname, "..", "..");
const KACHELN = JSON.parse(fs.readFileSync(path.join(WURZEL, "kacheln", "kacheln.json"), "utf8")).kacheln;
const DEMO = JSON.parse(fs.readFileSync(path.join(WURZEL, "app", "demo-spurplan.json"), "utf8"));
DEMO.elemente.B1.schliesszeit = 0;            // das Warten auf den Bahnübergang prüft zusatztasten.test.js

/** Uhr zum Vorspulen: Zeitgeber laufen erst mit `vor(ms)`. */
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
        geplant.delete(id);
        jetzt = p.zu;
        p.f();
      }
      jetzt = ende;
    },
  };
}

/** Demo-Spurplan „Altdorf“ mit Testuhr; `drueck("A")` drückt die Signal-/Zieltaste, `gt("HaGT")` eine Gruppentaste. */
function stellwerk(einstellungen = {}) {
  const uhr = testuhr(), protokoll = [], ausgabe = [];
  const w = Stellwerk.erzeuge(DEMO, KACHELN, {uhr, einstellungen, log: (text, _r, art) => protokoll.push((art === "fehler" ? "! " : "") + text),
                                              ausgabe: b => ausgabe.push(b)});
  const feld = id => [...w.felder.values()].find(f => f.id === id);
  const key = id => `${feld(id).x},${feld(id).y}`;
  const drueck = (id, rolle) => w.taste({feld: key(id), rolle: rolle || (feld(id).meta.lagen ? "wt" : feld(id).meta.tasten?.includes("zt") || feld(id).meta.art !== "signal" ? "zt" : "rt")});
  const gt = kz => w.taste({gt: kz});
  const fehler = () => protokoll.filter(t => t.startsWith("! "));
  return {w, uhr, protokoll, ausgabe, feld, drueck, gt, fehler, el: id => w.elemente[id]};
}

test("Zugstraße: Start + Ziel, die Weichen laufen, nach der Festlegung geht das Signal auf Fahrt", () => {
  const s = stellwerk();
  s.drueck("A"); s.drueck("P2");
  assert.equal(s.w.Z.fahrstrassen.length, 1);
  assert.equal(s.el("A").begriff, "Hp0", "vor der Festlegung Halt");
  s.uhr.vor(1500);
  assert.ok(s.w.Z.fahrstrassen[0].festgelegt);
  assert.match(s.el("A").begriff, /^Hp[12]$/);
  assert.ok(s.ausgabe.some(b => b.adresse === 21 || b.adresse === 22), "Signal A geschaltet");
  assert.deepEqual(s.fehler(), []);
});

test("Gruppentaste und Elementtaste in beliebiger Reihenfolge – Signal zuerst, dann HaGT", () => {
  const s = stellwerk();
  s.drueck("A"); s.drueck("P2"); s.uhr.vor(1500);
  s.drueck("A"); s.gt("HaGT");
  assert.equal(s.el("A").begriff, "Hp0");
  assert.equal(s.w.Z.fahrstrassen.length, 1, "die Fahrstraße bleibt festgelegt");
  s.drueck("A"); s.drueck("P2");                     // erneut Start + Ziel: wieder Fahrt
  assert.match(s.el("A").begriff, /^Hp[12]$/);
  s.drueck("W1"); s.gt("WGT");                       // Weichentaste zuerst
  assert.ok(s.fehler().some(t => /verschlossen/.test(t)), "Weiche in der Fahrstraße bleibt verschlossen");
});

test("FHT erst, wenn das Signal Halt zeigt – dann löst sie auf und zählt", () => {
  const s = stellwerk();
  s.drueck("A"); s.drueck("P2"); s.uhr.vor(1500);
  s.gt("FHT"); s.drueck("A");
  assert.equal(s.w.Z.fahrstrassen.length, 1);
  assert.match(s.fehler().at(-1), /erst HaGT/);
  assert.equal(s.w.Z.zaehler.FHT, 0, "abgelehnt zählt nicht");
  s.gt("FRT"); s.drueck("A");
  assert.match(s.fehler().at(-1), /festgelegt – FRT geht nur vorher/);
  s.gt("HaGT"); s.drueck("A");
  s.gt("FHT"); s.drueck("P2");                       // auch mit der Zieltaste
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  assert.equal(s.w.Z.zaehler.FHT, 1);
  assert.ok(!s.el("W1").verschlossen && !s.el("W2").verschlossen);
});

test("Ohne die Regel geht FHT sofort und stellt das Signal selbst auf Halt", () => {
  const s = stellwerk({haltVorAufloesen: false});
  s.drueck("A"); s.drueck("P2"); s.uhr.vor(1500);
  s.gt("FHT"); s.drueck("A");
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  assert.equal(s.el("A").begriff, "Hp0");
});

test("Ohne Gleisspannung ist der Tisch gesperrt – nur STOP/GO, LM und Lage zeigen", () => {
  const s = stellwerk();
  s.gt("STOP");
  assert.equal(s.w.Z.gleisspannung, false);
  assert.ok(s.w.gesperrt());
  s.drueck("A"); s.drueck("P2");
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  assert.match(s.fehler().at(-1), /Gleisspannung aus/);
  s.gt("WGT"); s.drueck("W1");
  assert.equal(s.el("W1").lauf, undefined);
  s.drueck("W1");                                    // allein: Lage zeigen geht
  assert.match(s.protokoll.at(-1), /liegt/);
  s.gt("LM");
  assert.equal(s.w.Z.lagemeldungDauernd, false);
  s.gt("GO");
  s.gt("WGT"); s.drueck("W1");
  assert.equal(s.el("W1").lauf, "abzweig");
  // abgeschaltet: der Tisch stellt auch ohne Gleisspannung
  const t = stellwerk({sperreOhneGleisspannung: false});
  t.gt("STOP"); t.gt("WGT"); t.drueck("W1");
  assert.equal(t.el("W1").lauf, "abzweig");
});

test("Ohne Gleisfreimeldung: nach der Zeit löst die Fahrstraße auf, das Signal bleibt auf Fahrt bis zur Starttaste", () => {
  const s = stellwerk({zeitAufloesung: 10});
  s.drueck("A"); s.drueck("P2"); s.uhr.vor(1500);
  assert.match(s.el("A").begriff, /^Hp[12]$/);
  s.uhr.vor(8000);                                   // festgelegt nach 0,35 s, also 9,5 s danach
  assert.equal(s.w.Z.fahrstrassen.length, 1, "nach 9,5 s noch da");
  s.uhr.vor(1000);
  assert.equal(s.w.Z.fahrstrassen.length, 0, "aufgelöst: keine Ausleuchtung mehr");
  assert.ok(!s.el("W1").verschlossen && !s.el("W2").verschlossen, "Weichen frei");
  assert.ok(!s.el("A").festgelegt, "Festlegemelder aus");
  assert.match(s.el("A").begriff, /^Hp[12]$/, "das Signal bleibt auf Fahrt");
  assert.match(s.protokoll.at(-1), /nach 10 s als befahren .* bleibt auf Fahrt/);
  const gesendet = s.ausgabe.length;
  s.drueck("A");                                     // eine Taste genügt
  assert.equal(s.el("A").begriff, "Hp0");
  assert.equal(s.w.Z.auswahl, null, "keine zweite Taste nötig");
  assert.deepEqual(s.ausgabe.slice(gesendet).map(b => [b.adresse, b.stellung]), [[21, 0]], "Hp 0 an den Decoder");
  s.drueck("A");                                     // jetzt Halt: die Taste beginnt wie sonst eine Fahrstraße
  assert.equal(s.w.Z.auswahl?.rolle, "zt");
  s.drueck("P2"); s.uhr.vor(1500);
  assert.equal(s.w.Z.fahrstrassen.length, 1);
  // HaGT geht weiterhin
  s.uhr.vor(10000);
  assert.match(s.el("A").begriff, /^Hp[12]$/);
  s.gt("HaGT"); s.drueck("A");
  assert.equal(s.el("A").begriff, "Hp0");
  assert.equal(s.w.Z.auswahl, null);
});

test("Ohne Gleisfreimeldung: ohne Gleisspannung wartet die Auflösung, und die Starttaste ist gesperrt", () => {
  const s = stellwerk({zeitAufloesung: 10});
  s.drueck("A"); s.drueck("P2"); s.uhr.vor(1500);
  s.gt("STOP"); s.uhr.vor(30000);
  assert.equal(s.w.Z.fahrstrassen.length, 1, "wartet auf Strom");
  s.gt("GO"); s.uhr.vor(1000);
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  s.gt("STOP"); s.drueck("A");
  assert.match(s.el("A").begriff, /^Hp[12]$/, "gesperrt: bleibt auf Fahrt");
  assert.match(s.fehler().at(-1), /Gleisspannung aus/);
  s.gt("GO"); s.drueck("A");
  assert.equal(s.el("A").begriff, "Hp0");
});

test("FHT + Weichentaste löst nur diese Weiche (Teilauflösung)", () => {
  const s = stellwerk();
  s.drueck("A"); s.drueck("P2"); s.uhr.vor(1500);
  s.gt("HaGT"); s.drueck("A");
  s.drueck("W1"); s.gt("FHT");
  assert.ok(!s.el("W1").verschlossen && s.el("W2").verschlossen);
  assert.equal(s.w.Z.fahrstrassen.length, 1);
  assert.equal(s.w.Z.zaehler.FHT, 1);
});

test("Die zweite Taste muss im Zeitfenster kommen", () => {
  const s = stellwerk({zeitfenster: 3});
  s.gt("WGT"); s.uhr.vor(3500); s.drueck("W1");
  assert.equal(s.el("W1").lauf, undefined);
  assert.match(s.fehler().at(-1), /WGT: keine zweite Taste innerhalb 3 s/);
  assert.equal(s.w.Z.auswahl?.feld, `${s.feld("W1").x},${s.feld("W1").y}`, "die Weichentaste wartet jetzt selbst");
  s.gt("WGT");
  assert.equal(s.el("W1").lauf, "abzweig");
  s.gt("WHT"); s.gt("WHT");
  assert.equal(s.w.Z.auswahl, null, "zweimal dieselbe Gruppentaste nimmt sie zurück");
});

test("Ersatzsignal: nur bei Halt, gezählt, erlischt nach der eingestellten Zeit oder mit HaGT", () => {
  const s = stellwerk({ersatzsignalDauer: 60});
  s.gt("ErsGT"); s.drueck("P2");
  assert.equal(s.w.Z.zaehler.ErsGT, 1);
  assert.ok(s.el("P2").ersatzBis > s.uhr.jetzt());
  s.uhr.vor(61000);
  assert.ok(!(s.el("P2").ersatzBis > s.uhr.jetzt()));
  s.gt("ErsGT"); s.drueck("P2"); s.gt("HaGT"); s.drueck("P2");
  assert.equal(s.el("P2").ersatzBis, 0);
  s.gt("ErsGT"); s.drueck("Ls2");
  assert.match(s.fehler().at(-1), /kein Ersatzsignal/, "ein Sperrsignal hat keinen Ersatzsignalmelder");
});

test("Meldungen von außen: Lage und Begriff aus den Stellungen ablesen, Gleisspannung übernehmen", () => {
  const s = stellwerk();
  s.w.extern({typ: "zubehoer", protokoll: "mm", adresse: 1, stellung: 0});
  assert.equal(s.el("W1").lage, "abzweig");
  s.w.extern({typ: "zubehoer", protokoll: "dcc", adresse: 102, stellung: 0});
  assert.equal(s.el("N1").begriff, "Sh1");
  s.w.extern({typ: "gleisspannung", ein: false});
  assert.ok(s.w.gesperrt());
});

test("Gleistaste: FHT + Gleistaste löst nur diesen Abschnitt, der Gleisverschlussmelder gehört zur Fahrstraße", () => {
  const plan = JSON.parse(JSON.stringify(DEMO));
  const gleis = plan.felder.find(f => f.y === 2 && f.x <= 6 && (f.bis ?? f.x) >= 6 && f.k === "gleis_W-O");
  plan.felder.push({...gleis, x: 6, bis: undefined, k: "gleistaste_W-O"});
  if (gleis.x === 6 && (gleis.bis ?? 6) === 6) plan.felder.splice(plan.felder.indexOf(gleis), 1);
  else gleis.x = 7;
  const uhr = testuhr(), protokoll = [];
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, log: t => protokoll.push(t)});
  const key = id => { const f = [...w.felder.values()].find(f => f.id === id); return `${f.x},${f.y}`; };
  w.taste({feld: key("A"), rolle: "zt"}); w.taste({feld: key("P2"), rolle: "zt"}); uhr.vor(1500);
  const fs = w.Z.fahrstrassen[0];
  assert.ok(fs.weg.some(s => s.key === "6,2" && !s.frei), "die Fahrstraße läuft über die Gleistaste");
  w.taste({feld: key("A"), rolle: "zt"}); w.taste({gt: "HaGT"});
  w.taste({gt: "FHT"}); w.taste({feld: "6,2", rolle: "glt"});
  assert.ok(fs.weg.find(s => s.key === "6,2").frei);
  assert.equal(w.Z.fahrstrassen.length, 1, "der Rest bleibt eingestellt");
  assert.equal(w.Z.zaehler.FHT, 1);
  assert.match(protokoll.at(-1), /Feld 7\/3 aus .* hilfsweise aufgelöst/);
});

test("Erlaubnisfeld: EaGT + EaT gibt die Erlaubnis ab und holt sie im Simulator zurück", () => {
  const plan = JSON.parse(JSON.stringify(DEMO));
  plan.felder.push({x: 20, y: 6, k: "erlaubnis_W-O", id: "E1"});
  plan.elemente.E1 = {art: "erlaubnis", name: "Strecke Ost"};
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr: testuhr()});
  w.taste({gt: "EaGT"}); w.taste({feld: "20,6", rolle: "eat"});
  assert.equal(w.elemente.E1.erlaubnis, "abgegeben");
  w.taste({feld: "20,6", rolle: "eat"}); w.taste({gt: "EaGT"});
  assert.equal(w.elemente.E1.erlaubnis, "hier");
});

test("Überführung: Fahrstraßen auf beiden Ebenen zugleich, auf derselben Ebene nicht", () => {
  const hp = a => ({art: "signal", name: "", begriffe: {Hp0: [["mm", a, 0]], Hp1: [["mm", a, 1]], Hp2: [["mm", a + 1, 1]]}});
  const plan = {format: 1, name: "Überführung", raster: {spalten: 6, zeilen: 3},
    felder: [
      {x: 0, y: 0, k: "streckenende_W", id: "Z3"}, {x: 1, y: 0, k: "signal-hp_O", id: "B"}, {x: 2, y: 0, k: "knick_W-SO"},
      {x: 0, y: 1, k: "streckenende_W", id: "Z1"}, {x: 1, y: 1, k: "signal-hp_O", id: "A"}, {x: 2, y: 1, k: "gleis_W-O"},
      {x: 3, y: 1, k: "ueberfuehrung_W-O_NW-SO"}, {x: 4, y: 1, k: "gleis_W-O"}, {x: 5, y: 1, k: "streckenende_O", id: "Z2"},
      {x: 4, y: 2, k: "knick_O-NW"}, {x: 5, y: 2, k: "streckenende_O", id: "Z4"},
    ],
    elemente: {A: {...hp(1), name: "A"}, B: {...hp(3), name: "B"},
               Z1: {art: "ziel", name: "Z1"}, Z2: {art: "ziel", name: "Z2"}, Z3: {art: "ziel", name: "Z3"}, Z4: {art: "ziel", name: "Z4"}}};
  const uhr = testuhr(), protokoll = [];
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, log: (text, _r, art) => protokoll.push((art === "fehler" ? "! " : "") + text)});
  const taste = id => { const f = [...w.felder.values()].find(q => q.id === id); w.taste({feld: `${f.x},${f.y}`, rolle: "zt"}); };
  taste("A"); taste("Z2");
  taste("B"); taste("Z4");
  uhr.vor(2000);
  assert.deepEqual(protokoll.filter(t => t.startsWith("! ")), []);
  assert.equal(w.Z.fahrstrassen.length, 2);
  const ebenen = w.Z.fahrstrassen.map(fs => fs.weg.find(s => s.key === "3,1").v).sort();
  assert.deepEqual(ebenen, [0, 1], "oben und unten");
  assert.ok(w.Z.fahrstrassen.every(fs => fs.festgelegt));
});

/** Demo mit einem zusätzlichen Signal in Feld 6,2 (zwischen A und P2) und 16,2 (hinter P2), beide nach Osten. */
function mitSignalen(k6, k16 = null) {
  const plan = {...DEMO, elemente: {...DEMO.elemente, X6: {art: "signal", name: "X6", begriffe: {}}, X16: {art: "signal", name: "X16", begriffe: {}}},
    felder: DEMO.felder.map(f => f.y === 2 && f.x === 6 ? {x: 6, y: 2, k: k6, id: "X6"} :
      f.y === 2 && f.x === 16 && k16 ? {x: 16, y: 2, k: k16, id: "X16"} : f)};
  const uhr = testuhr(), protokoll = [];
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, log: (text, _r, art) => protokoll.push((art === "fehler" ? "! " : "") + text)});
  const feld = id => [...w.felder.values()].find(f => f.id === id);
  const drueck = (id, rolle) => w.taste({feld: `${feld(id).x},${feld(id).y}`, rolle});
  return {w, uhr, protokoll, drueck, el: id => w.elemente[id], fehler: () => protokoll.filter(t => t.startsWith("! "))};
}

test("Zugstraße endet am nächsten Hauptsignal – über ein Hauptsignal hinweg gibt es keine", () => {
  const s = mitSignalen("signal-hp_O");
  s.drueck("A", "zt"); s.drueck("P2", "zt");
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  assert.match(s.fehler()[0], /endet am nächsten Hauptsignal – erst bis Signal X6/);
  s.drueck("A", "zt"); s.drueck("X6", "zt");
  s.uhr.vor(1500);
  assert.equal(s.w.Z.fahrstrassen.length, 1);
  assert.match(s.el("A").begriff, /^Hp[12]$/);
});

test("Sperrsignal in einer Zugstraße zeigt Sh 1 und fällt mit der Auflösung zurück", () => {
  const s = mitSignalen("signal-ls_O");
  s.drueck("A", "zt"); s.drueck("P2", "zt");
  assert.equal(s.el("X6").begriff, "Hp0", "vor der Festlegung Halt");
  s.uhr.vor(1500);
  assert.deepEqual(s.fehler(), []);
  assert.match(s.el("A").begriff, /^Hp[12]$/);
  assert.equal(s.el("X6").begriff, "Sh1");
  s.w.taste({gt: "HaGT"}); s.drueck("A", "zt");
  s.w.taste({gt: "FHT"}); s.drueck("A", "zt");
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  assert.equal(s.el("X6").begriff, "Hp0");
});

test("Sperrsignal gegen die Fahrtrichtung bleibt in der Zugstraße auf Halt", () => {
  const s = mitSignalen("signal-ls_W");
  s.drueck("A", "zt"); s.drueck("P2", "zt");
  s.uhr.vor(1500);
  assert.deepEqual(s.fehler(), []);
  assert.equal(s.el("X6").begriff, "Hp0");
});

test("Rangierstraße geht über Sperrsignale hinweg, sie zeigen dabei Sh 1 (Überdrücken, S. 134)", () => {
  const s = mitSignalen("signal-ls_O", "signal-ls_O");
  s.drueck("P2", "rt"); s.drueck("Z2", "zt");
  s.uhr.vor(1500);
  assert.deepEqual([s.el("P2").begriff, s.el("X16").begriff], ["Sh1", "Sh1"]);
  for (const gt of ["HaGT", "FRT"]) { s.w.taste({gt}); s.drueck("P2", "zt"); }
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  assert.equal(s.el("X16").begriff, "Hp0");
  s.drueck("P2", "rt"); s.drueck("X16", "rt");
  s.uhr.vor(1500);
  assert.equal(s.el("P2").begriff, "Sh1");
});

test("Vorsignal ohne Zuordnung folgt dem nächsten Hauptsignal in seiner Richtung", () => {
  const s = mitSignalen("signal-vr_O");
  assert.equal(s.el("X6").vr, "Vr0", "Halt erwarten, solange P2 Halt zeigt");
  s.drueck("P2", "zt"); s.drueck("Z2", "zt");
  s.uhr.vor(1500);
  assert.match(s.el("P2").begriff, /^Hp[12]$/);
  assert.match(s.el("X6").vr, /^Vr[12]$/, s.protokoll.join("\n"));
});

test("Vorsignal f im Demo folgt F auch ohne `zu`", () => {
  const plan = JSON.parse(JSON.stringify(DEMO));
  delete plan.elemente.f.zu;
  const uhr = testuhr(), protokoll = [];
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, log: t => protokoll.push(t)});
  const feld = id => [...w.felder.values()].find(f => f.id === id);
  const drueck = (id, rolle) => w.taste({feld: `${feld(id).x},${feld(id).y}`, rolle});
  drueck("F", "zt"); drueck("N1", "zt");
  uhr.vor(1500);
  assert.match(w.elemente.F.begriff || "", /^Hp[12]$/, protokoll.join("\n"));
  assert.match(w.elemente.f.vr, /^Vr[12]$/);
});

test("Rangierziel auf dem Gleis: Rangierstraße endet dort, Zugstraße nicht", () => {
  const plan = {name: "t", raster: {spalten: 6, zeilen: 4},
    elemente: {H: {art: "signal", name: "H", begriffe: {}}, R: {art: "ziel", name: "R1"}},
    felder: [{x: 0, y: 0, k: "signal-hp-sh_O", id: "H"}, {x: 1, y: 0, k: "knick_W-SO"}, {x: 2, y: 1, k: "rangierziel_NW-SO", id: "R"},
             {x: 3, y: 2, k: "gleis_NW-SO"}]};
  const uhr = testuhr(), protokoll = [];
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, log: (t, _r, art) => protokoll.push((art === "fehler" ? "! " : "") + t)});
  w.taste({feld: "0,0", rolle: "zt"}); w.taste({feld: "2,1", rolle: "rt"});
  assert.equal(w.Z.fahrstrassen.length, 0);
  assert.match(protokoll.at(-1), /nur Ziel für Rangierstraßen/);
  w.taste({feld: "0,0", rolle: "rt"}); w.taste({feld: "2,1", rolle: "rt"});
  uhr.vor(1500);
  assert.equal(w.Z.fahrstrassen.length, 1, protokoll.join("\n"));
  assert.equal(w.elemente.H.begriff, "Sh1");
});

test("Flankenschutz: Gleissperre und Weiche neben der Fahrstraße werden gestellt und verschlossen", () => {
  const s = stellwerk();
  s.drueck("P3"); s.drueck("Z2");
  s.uhr.vor(1500);
  assert.equal(s.el("Gs1").lage, "auf", "die Gleissperre liegt auf");
  assert.equal(s.el("Gs1").flankeLage, "auf");
  assert.ok(s.el("W4").flanke?.size, "Weiche 4 sichert die Flanke");
  s.drueck("Gs1"); s.gt("WGT");
  assert.match(s.fehler().at(-1), /sichert die Flanke/);
  s.gt("HaGT"); s.drueck("P3"); s.gt("FHT"); s.drueck("P3");
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  assert.equal(s.el("Gs1").flanke.size, 0, "mit der Fahrstraße frei");
});

test("Flankenschutz abschaltbar", () => {
  const s = stellwerk({flankenschutz: false});
  s.drueck("P3"); s.drueck("Z2"); s.uhr.vor(1500);
  assert.notEqual(s.el("Gs1").lage, "auf");
  assert.ok(!s.el("Gs1").flanke?.size);
});

test("Fahrstraße sendet auch die Befehle der Weichen, die schon richtig liegen", () => {
  const s = stellwerk();
  s.drueck("A"); s.drueck("P2");
  assert.ok(s.ausgabe.some(b => b.adresse === 1) && s.ausgabe.some(b => b.adresse === 2), "Weichen 1 und 2 noch einmal gestellt");
});

test("Grundstellung: nur ohne Fahrstraße, stellt alles zurück und sendet jeden Befehl", () => {
  const s = stellwerk();
  s.drueck("P3"); s.drueck("Z2"); s.uhr.vor(1500);
  assert.equal(s.w.grundstellung(), false);
  assert.match(s.fehler().at(-1), /erst alle Fahrstraßen auflösen/);
  s.gt("HaGT"); s.drueck("P3"); s.gt("FHT"); s.drueck("P3");
  s.uhr.vor(1500);
  s.ausgabe.length = 0;
  assert.equal(s.w.grundstellung(), true);
  s.uhr.vor(1500);
  assert.equal(s.el("W3").lage, "gerade");
  assert.equal(s.el("P3").begriff, "Hp0");
  assert.ok(s.ausgabe.some(b => b.adresse === 1), "auch Weiche 1, die schon gerade lag");
});

test("Virtuelle Geräte (Adresse -1): Fahrstraße ohne Befehle und ohne Laufzeit", () => {
  const plan = JSON.parse(JSON.stringify(DEMO));
  for (const e of Object.values(plan.elemente)) {
    if (e.art === "weiche") Object.assign(e, {virtuell: true, befehle: {}});
    if (e.art === "signal" || e.art === "vorsignal") Object.assign(e, {virtuell: true, begriffe: {}});
    if (e.art === "bue" || e.art === "gleissperre") { e.virtuell = true; delete e.adresse; }
  }
  const uhr = testuhr(), ausgabe = [], protokoll = [];
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, log: (text, _r, art) => protokoll.push((art === "fehler" ? "! " : "") + text), ausgabe: b => ausgabe.push(b)});
  const feld = id => [...w.felder.values()].find(f => f.id === id), key = id => `${feld(id).x},${feld(id).y}`;
  w.taste({feld: key("A"), rolle: "zt"}); w.taste({feld: key("P2"), rolle: "zt"});
  assert.ok(Object.values(w.elemente).filter(e => e.feld.meta.lagen).every(e => !e.lauf), "keine Weiche wartet auf ihre Laufzeit");
  uhr.vor(1500);
  assert.ok(w.Z.fahrstrassen[0].festgelegt);
  assert.match(w.elemente.A.begriff, /^Hp[12]$/, "virtuelles Signal zeigt Fahrt");
  assert.deepEqual(ausgabe.filter(b => b.typ === "zubehoer"), [], "nichts gesendet");
  assert.deepEqual(protokoll.filter(t => t.startsWith("! ")), []);
});
