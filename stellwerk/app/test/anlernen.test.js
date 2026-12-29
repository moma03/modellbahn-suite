// Gleismelder anlernen: Warten auf den Kanal, der BELEGT meldet; Zuordnung (BLE-Adresse, Kanal) → Abschnitt.
// Aufruf: node --test app/test/   (aus dem Ordner software)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Anlernen = require("../anlernen.js");
const Topologie = require("../topologie.js");

const M1 = "E1:2A:7C:04:9B:33", M2 = "D4:88:1F:60:A2:05";

function testuhr() {
  let jetzt = 0, nr = 0;
  const geplant = new Map();
  return {
    setTimeout(f, ms) { geplant.set(++nr, {f, zu: jetzt + ms}); return nr; },
    clearTimeout(id) { geplant.delete(id); },
    vor(ms) {
      jetzt += ms;
      for (const [id, p] of [...geplant].sort((a, b) => a[1].zu - b[1].zu)) if (p.zu <= jetzt) { geplant.delete(id); p.f(); }
    },
  };
}

function lerner() {
  const uhr = testuhr(), bescheide = [];
  const l = Anlernen.erzeuge({uhr, bescheid: b => bescheide.push(b)});
  l.stand([{adresse: M1, online: true, kanaele: 2, belegt: [false, false]}, {adresse: M2, online: true, kanaele: 1, belegt: [false]}]);
  return {l, uhr, bescheide, melde: (adresse, kanal, belegt) => l.meldung({adresse, kanal, belegt})};
}

const leer = () => ({melder: {}});

test("Der Kanal, der als erster BELEGT meldet, gehört zum gewählten Abschnitt", () => {
  const s = lerner(), ziel = {abschnitt: null, name: "Gleis 1", teile: ["k:a~b"]};
  s.l.warte(ziel);
  s.melde(M1, 2, true);
  assert.deepEqual(s.bescheide, [], "erst nach dem Sammelfenster");
  s.uhr.vor(400);
  assert.deepEqual(s.bescheide, [{art: "gefunden", kanal: `${M1}/2`, ziel}]);
  assert.equal(s.l.wartetAuf(), null, "fertig – wartet nicht weiter");
});

test("Zwei Kanäle zugleich: noch einmal fragen und weiter warten", () => {
  const s = lerner(), ziel = {abschnitt: null, name: "Weiche 3", teile: ["n:W3"]};
  s.l.warte(ziel);
  s.melde(M1, 1, true);
  s.uhr.vor(150);
  s.melde(M2, 1, true);                       // Wagen steht über der Trennstelle
  s.uhr.vor(400);
  assert.equal(s.bescheide.length, 1);
  assert.equal(s.bescheide[0].art, "mehrdeutig");
  assert.deepEqual(s.bescheide[0].kanaele.sort(), [`${M2}/1`, `${M1}/1`]);
  assert.deepEqual(s.l.wartetAuf(), ziel, "wartet weiter");
  s.melde(M1, 1, false); s.melde(M2, 1, false);
  s.melde(M2, 1, true);
  s.uhr.vor(400);
  assert.deepEqual(s.bescheide.at(-1), {art: "gefunden", kanal: `${M2}/1`, ziel});
});

test("Nur frei → belegt zählt: kein Melder, der sich erstmals meldet, kein unbekannt → belegt, kein Warten ohne Wahl", () => {
  const s = lerner();
  s.melde(M1, 1, true);                       // niemand wartet
  s.uhr.vor(1000);
  s.l.warte({abschnitt: null, name: "x", teile: ["n:x"]});
  s.l.meldung({adresse: "AA:AA:AA:AA:AA:01", kanal: 1, belegt: true});   // neuer Melder, erstes Paket: belegt
  s.melde(M1, 2, null);
  s.melde(M1, 2, true);                       // unbekannt → belegt (Melder kam zurück)
  s.melde(M1, 1, true);                       // schon belegt
  s.uhr.vor(1000);
  assert.deepEqual(s.bescheide, []);
  s.l.abbrechen();
  s.melde(M2, 1, true);
  s.uhr.vor(1000);
  assert.deepEqual(s.bescheide, []);
});

test("Kanalliste und Zustand: offline heißt unbekannt", () => {
  const s = lerner();
  s.melde(M1, 2, true);
  assert.equal(s.l.zustand(`${M1}/2`), true);
  assert.equal(s.l.zustand(`${M1.toLowerCase()}/1`), false);
  s.l.status({adresse: M1, online: false});
  assert.equal(s.l.zustand(`${M1}/2`), null);
  assert.equal(s.l.zustand("00:00:00:00:00:00/1"), null, "nie gehört");
  assert.deepEqual(s.l.kanaele().map(k => [k.schl, k.belegt]), [[`${M2}/1`, false], [`${M1}/1`, null], [`${M1}/2`, null]]);
});

test("Zuordnen: der Kanal hängt an Gleisen und Weichen der Topologie, nicht an Feldern", () => {
  const Z = leer();
  assert.deepEqual(Anlernen.zuordnen(Z, `${M1}/1`, ["k:a~b", "n:W1"]), {art: "zugeordnet", andere: []});
  assert.deepEqual(Z.melder, {"k:a~b": [`${M1}/1`], "n:W1": [`${M1}/1`]});
  assert.deepEqual(Anlernen.teileVon(Z, `${M1}/1`), ["k:a~b", "n:W1"]);
  assert.deepEqual(Anlernen.zuordnen(Z, `${M1}/1`, ["n:W1"]).art, "schon");
  // getauschte Platine: der neue Kanal ersetzt den alten
  assert.deepEqual(Anlernen.zuordnen(Z, `${M2}/1`, ["n:W1"]), {art: "zugeordnet", andere: []});
  assert.deepEqual(Z.melder["n:W1"], [`${M2}/1`]);
  // ein Gleis mit zwei Meldern
  Anlernen.zuordnen(Z, `${M1}/2`, ["k:a~b"], {zusaetzlich: true});
  assert.deepEqual(Z.melder["k:a~b"], [`${M1}/1`, `${M1}/2`]);
  assert.deepEqual(Anlernen.kanaeleIn(Z), [`${M2}/1`, `${M1}/1`, `${M1}/2`].sort());
});

test("Kanal hängt schon woanders: fragen – selbe Melderschiene oder nur noch hier", () => {
  const Z = leer();
  Anlernen.zuordnen(Z, `${M1}/1`, ["k:a~b"]);
  assert.deepEqual(Anlernen.zuordnen(Z, `${M1}/1`, ["n:W1"]), {art: "frage", andere: ["k:a~b"]});
  assert.deepEqual(Z.melder, {"k:a~b": [`${M1}/1`]}, "die Frage ändert nichts");

  const dazu = structuredClone(Z);
  assert.deepEqual(Anlernen.zuordnen(dazu, `${M1}/1`, ["n:W1"], {mitAnderen: true}), {art: "dazu", andere: ["k:a~b"]});
  assert.deepEqual(dazu.melder, {"k:a~b": [`${M1}/1`], "n:W1": [`${M1}/1`]});

  const nur = structuredClone(Z);
  assert.deepEqual(Anlernen.zuordnen(nur, `${M1}/1`, ["n:W1"], {mitAnderen: false}), {art: "umgehaengt", andere: ["k:a~b"]});
  assert.deepEqual(nur.melder, {"n:W1": [`${M1}/1`]}, "das Gleis ohne Kanal fällt heraus");
  Anlernen.loesen(nur, "n:W1", `${M1}/1`);
  assert.deepEqual(nur, leer());
});

test("Spurplan: Gleisabschnitte der Topologie mit ihren Meldern, die Felder nennen nur ihre Kante", () => {
  const topo = {knoten: {P: {id: "P", typ: "prellbock", ports: {}}, Q: {id: "Q", typ: "kreuzung", ports: {}}},
                kanten: {"a~b": {id: "a~b", a: {knoten: "P"}, b: {knoten: "Q"}}, "c~d": {id: "c~d", a: {knoten: "Q"}, b: {knoten: "P"}}}};
  const z = {topo, platz: {P: {x: 3, y: 1, kachel: "prellbock_W"}, Q: {x: 0, y: 1, kachel: "weiche_W-O-NO"}},
             raster: {spalten: 8, zeilen: 3}, namen: {Q: "7"},
             wege: {"a~b": [{x: 1, y: 1, kachel: "gleis_W-O"}, {x: 2, y: 1, kachel: "gleis_W-O"}],
                    "c~d": [{x: 1, y: 2, kachel: "gleis_W-O"}]},
             ohneFreimeldung: ["c~d"],
             melder: {"k:a~b": [`${M1}/1`], "n:Q": [`${M1}/1`], "k:c~d": [`${M1}/2`], "k:weg": [`${M2}/1`], "n:R": [`${M2}/2`]}};
  const plan = Topologie.alsSpurplan(z);
  assert.deepEqual(plan.gleisabschnitte, {"k:a~b": {name: "Gleis P ↔ 7", melder: [`${M1}/1`]},
                                          "n:Q": {name: "Kreuzung 7", melder: [`${M1}/1`]}},
                   "nur, was verlegt ist und Freimeldung hat");
  assert.deepEqual(plan.felder.filter(f => f.y === 1 && f.x >= 1 && f.x <= 2).map(f => f.kante), ["a~b", "a~b"]);
  assert.equal("abschnitte" in plan, false, "keine Feldlisten mehr");
  // Ein neu verlegter Weg: dieselbe Zuordnung, andere Felder
  const neu = Topologie.alsSpurplan({...z, wege: {...z.wege, "a~b": [{x: 1, y: 0, kachel: "gleis_W-O"}]}});
  assert.deepEqual(neu.gleisabschnitte, plan.gleisabschnitte);
  assert.equal(neu.felder.find(f => f.x === 1 && f.y === 0).kante, "a~b");
  const ohne = Topologie.alsSpurplan({topo: {knoten: {}, kanten: {}}, platz: {}, raster: {spalten: 4, zeilen: 2}, wege: {}});
  assert.equal("gleisabschnitte" in ohne, false, "ohne Melder bleibt der Spurplan wie bisher");
});
