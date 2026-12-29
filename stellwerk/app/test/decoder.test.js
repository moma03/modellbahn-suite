const test = require("node:test");
const assert = require("node:assert");
const D = require("../decoder.js");

const ein = e => e.schalter.map((v, i) => v ? i + 1 : 0).filter(Boolean);
const k83 = a => D.einstellung("k83", a, {protokoll: "mm"});

test("k83: belegte Zeilen der Märklin-Tabelle", () => {
  const zeilen = [[1, [2, 3, 5, 7]], [4, [2, 3, 5, 7]], [5, [3, 5, 7]], [8, [3, 5, 7]], [9, [1, 4, 5, 7]],
    [13, [2, 4, 5, 7]], [17, [4, 5, 7]], [177, [1, 3, 8]], [180, [1, 3, 8]], [253, [2, 3, 6]], [256, [2, 3, 6]], [145, [2, 3, 6, 8]]];
  for (const [a, soll] of zeilen) {
    const e = k83(a);
    assert.deepStrictEqual(ein(e), soll, "Adresse " + a);
    assert.ok(e.bestaetigt, "bestätigt " + a);
    assert.deepStrictEqual(e.warnungen, []);
  }
});

test("k83: Adresse 10 → Decoder 3, Ausgang 2", () => {
  const e = k83(10);
  assert.strictEqual(e.decoderNr, 3);
  assert.strictEqual(e.ausgang, 2);
  assert.deepStrictEqual(e.adressenVonBis, [9, 12]);
});

test("k83: über 256 ist berechnet, nicht bestätigt", () => {
  const e = k83(257);
  assert.strictEqual(e.bestaetigt, false);
  assert.ok(e.warnungen.some(w => /nicht von Märklin bestätigt/.test(w)));
  assert.strictEqual(e.schalter.length, 8);
  assert.ok(!e.schalter.includes(null));
});

test("Bereichsprüfung: Warnungen statt Ausnahmen", () => {
  assert.ok(k83(321).warnungen.some(w => /bis 320/.test(w)));
  assert.ok(D.einstellung("k83", 10, {protokoll: "dcc"}).warnungen.some(w => /kein DCC/.test(w)));
  assert.ok(D.einstellung("m84", 321, {protokoll: "mm"}).warnungen.length > 0);
  assert.strictEqual(D.einstellung("m84", 321, {protokoll: "dcc"}).warnungen.length, 0);
  assert.ok(D.einstellung("m84", 2049, {protokoll: "dcc"}).warnungen.length > 0);
  assert.ok(k83(0).warnungen.length > 0);
  assert.ok(k83(1.5).warnungen.length > 0);
  assert.ok(D.einstellung("gibtsnicht", 1).warnungen.length > 0);
});

test("m84: Gruppe 12 → Adressen 45–48, Schalter 3 und 4", () => {
  const e = D.einstellung("m84", 45, {protokoll: "mm"});
  assert.strictEqual(e.gruppe, 12);
  assert.deepStrictEqual(e.adressenVonBis, [45, 48]);
  assert.deepStrictEqual(ein(e), [3, 4]);
  assert.strictEqual(e.schalter.length, 10);
  assert.strictEqual(e.schalter[9], false);
  assert.strictEqual(D.einstellung("m84", 48, {protokoll: "dcc"}).schalter[9], true);
  assert.strictEqual(D.einstellung("m84", 47, {}).ausgang, 3);
});

test("m84: CV-Beispiel Gruppe 207 → 825–828, CV1 15, CV9 3", () => {
  const e = D.einstellung("m84", 826, {protokoll: "dcc"});
  assert.strictEqual(e.gruppe, 207);
  assert.deepStrictEqual(e.adressenVonBis, [825, 828]);
  assert.deepStrictEqual(e.cv, {cv1: 15, cv9: 3});
  assert.deepStrictEqual(ein(e).filter(i => i <= 9), [1, 2, 3, 4, 7, 8]);
});

test("m83 gleiches Schema wie m84", () => {
  assert.deepStrictEqual(D.einstellung("m83", 45, {}).schalter, D.einstellung("m84", 45, {}).schalter);
});

test("C-Gleis 74462: Zeilen aus der Märklin-Anleitung (Schalter = Adresse, keine Vierergruppen)", () => {
  const zeilen = [[1, [1]], [2, [2]], [3, [1, 2]], [10, [2, 4]], [45, [1, 3, 4, 6]], [100, [3, 6, 7]], [147, [1, 2, 5, 8]],
    [255, [1, 2, 3, 4, 5, 6, 7, 8]], [256, [9]], [320, [7, 9]]];
  for (const [a, soll] of zeilen) {
    const e = D.einstellung("c-typ4", a, {protokoll: "mm"});
    assert.deepStrictEqual(ein(e), soll, "Adresse " + a);
    assert.strictEqual(e.schalter[9], false);
    assert.ok(e.bestaetigt);
    assert.strictEqual(e.ausgang, null);
  }
  const dcc = D.einstellung("c-typ4", 511, {protokoll: "dcc"});
  assert.deepStrictEqual(ein(dcc), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepStrictEqual(dcc.cv, {cv1: 255, cv9: 1});
});

test("C-Gleis 74462: CV-Beispiel 1044 der Anleitung, Grenzen", () => {
  const e = D.einstellung("c-typ4", 1044, {protokoll: "dcc"});
  assert.deepStrictEqual(e.cv, {cv1: 20, cv9: 4});
  assert.ok(e.warnungen.some(w => /bis 511/.test(w)));
  assert.strictEqual(e.bestaetigt, false);
  assert.ok(D.einstellung("c-typ4", 2045, {protokoll: "dcc"}).warnungen.some(w => /bis 2044/.test(w)));
  assert.ok(D.einstellung("c-typ4", 321, {protokoll: "mm"}).warnungen.some(w => /bis 320/.test(w)));
});

test("C-Gleis 74466: Dreiwegweiche belegt die Folgeadresse", () => {
  const e = D.einstellung("c-74466", 10, {protokoll: "mm"});
  assert.deepStrictEqual(ein(e), [2, 4]);
  assert.deepStrictEqual(e.adressenVonBis, [10, 11]);
  assert.ok(e.schritte.some(s => /Folgeadresse 11/.test(s)));
});

test("C-Gleis 74460: Schalter 1–8 wie k83, 9/10 wählen den Ausgang", () => {
  const soll = {1: [9, 10], 2: [10], 3: [9], 4: []};
  for (const [a, s] of Object.entries(soll)) {
    const e = D.einstellung("c-74460", Number(a), {});
    assert.deepStrictEqual(ein(e), [2, 3, 5, 7, ...s], "Adresse " + a);
    assert.ok(e.bestaetigt);
  }
});

test("CV-Decoder mit und ohne Versatz 4", () => {
  const a = D.einstellung("cv", 825, {protokoll: "dcc"});
  assert.deepStrictEqual(a.cv, {cv1: 15, cv9: 3});
  const b = D.einstellung("cv", 825, {protokoll: "dcc", versatz: true});
  assert.deepStrictEqual(b.cv, {cv1: 16, cv9: 3});
});

test("Lerntaste: Schritte ohne Schalter", () => {
  const e = D.einstellung("lernen", 7, {});
  assert.strictEqual(e.schalter.length, 0);
  assert.ok(e.schritte.length >= 3);
});

test("zeichneSchalter: SVG mit Beschriftung und unbekannten Schaltern", () => {
  const svg = D.zeichneSchalter({schalter: [false, true, true, false, true, false, true, false, null, null]});
  assert.match(svg, /^<svg /);
  assert.match(svg, /role="img"/);
  assert.match(svg, /ON: 2, 3, 5, 7\./);
  assert.match(svg, /Unbekannt: 9, 10/);
  assert.strictEqual(D.zeichneSchalter(D.einstellung("lernen", 1, {})), "");
});

test("helferHtml: gruppierte Auswahl und Ergebnis", () => {
  const h = D.helferHtml({decoderId: "k83", adresse: 10});
  assert.match(h, /optgroup label="Märklin DIP"/);
  assert.match(h, /optgroup label="Andere"/);
  assert.match(h, /Ausgang <b>2<\/b> von Decoder <b>3<\/b>/);
});

test("alle Decoder liefern für Adresse 1 ohne Ausnahme ein Ergebnis", () => {
  for (const d of D.DECODER) {
    for (const p of ["mm", "dcc"]) assert.doesNotThrow(() => D.einstellung(d.id, 1, {protokoll: p}));
    assert.ok(d.id && d.name && Array.isArray(d.protokolle) && d.methode);
  }
});

test("protokollLage: gemischt und Decoder, die nur MM können", () => {
  const g = (protokoll, decoderId, mehr) => Object.assign({protokoll, decoderId, adressen: [1]}, mehr);
  const a = D.protokollLage([g("mm", "c-74460"), g("dcc", "c-typ4")]);
  assert.strictEqual(a.gemischt, true);
  assert.strictEqual(a.falsch.length, 0);
  assert.strictEqual(D.protokollLage([g("dcc", "c-74460")]).falsch.length, 1);
  const b = D.protokollLage([g("mm", "c-74460"), g("mm", "c-typ4"), g("dcc", "", {virtuell: true}), g("dcc", "", {adressen: []})]);
  assert.strictEqual(b.gemischt, false);
});
