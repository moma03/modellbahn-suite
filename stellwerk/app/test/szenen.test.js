"use strict";
// Die Lehrszenen der Hilfe: Jede läuft mit dem echten Stellwerk und einer Testuhr, und nach jedem Schritt muss stimmen, was `gilt` nennt.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Stellwerk = require("../stellwerk.js");
const Szenen = require("../szenen.js");
const Hilfe = require("../hilfe.js");

const WURZEL = path.join(__dirname, "..", "..");
const KACHELN = JSON.parse(fs.readFileSync(path.join(WURZEL, "kacheln", "kacheln.json"), "utf8")).kacheln;
const WIKI = Hilfe.modell(fs.readdirSync(path.join(WURZEL, "hilfe")).filter(f => f.endsWith(".md"))
  .map(datei => ({datei, text: fs.readFileSync(path.join(WURZEL, "hilfe", datei), "utf8")})), KACHELN);

function testuhr() {
  let jetzt = 0, nr = 0;
  const geplant = new Map();
  return {jetzt: () => jetzt, setTimeout(f, ms) { geplant.set(++nr, {f, zu: jetzt + ms}); return nr; }, clearTimeout(id) { geplant.delete(id); },
    vor(ms) {
      const ende = jetzt + ms;
      for (;;) {
        const [id, p] = [...geplant].filter(([, q]) => q.zu <= ende).sort((a, b) => a[1].zu - b[1].zu)[0] || [];
        if (!id) break;
        geplant.delete(id); jetzt = p.zu; p.f();
      }
      jetzt = ende;
    }};
}

/** Was ein Schlüssel aus `gilt` im Stellwerk bedeutet. */
function wert(w, k, uhr) {
  const {Z, elemente} = w;
  if (k === "auswahl") return w.auswahlText();
  if (k === "strassen") return Z.fahrstrassen.length;
  if (k === "fest") return Z.fahrstrassen.filter(fs => fs.festgelegt).length;
  if (k === "dwege") return Z.dwege.length;
  if (k === "gleisspannung") return Z.gleisspannung;
  if (k === "lagemeldung") return Z.lagemeldungDauernd;
  if (k === "ersatz") return Object.values(elemente).find(e => e.ersatzBis > uhr.jetzt())?.id ?? null;
  if (k === "nacht" || k === "helligkeit") return Z[k];
  if (k.startsWith("anzeiger ")) return w.anzeigerAn(w.felder.get(k.slice(9)));
  const [a, b] = k.split(".");
  if (a === "stoerung") return Z.stoerung[b];
  return a === "zaehler" ? Z.zaehler[b] : elemente[a][b];
}

for (const [id, s] of Object.entries(Szenen.SZENEN)) {
  test(`Szene ${id}: das Stellwerk tut, was der Text sagt`, () => {
    const uhr = testuhr();
    let fehler = [];
    const w = Stellwerk.erzeuge(Szenen.planZu(id), KACHELN, {uhr, einstellungen: Szenen.einstellungenZu(id), log: (text, _r, art) => art === "fehler" && fehler.push(text)});
    for (const v of s.vorher || []) { Szenen.fuehreAus(w, v); uhr.vor(v.warte || 0); }
    assert.deepEqual(fehler, [], "Vorspiel ohne Fehler");
    s.schritte.forEach((schritt, i) => {
      const wo = `Schritt ${i + 1} „${schritt.text}“`;
      assert.ok(schritt.text, `${wo}: Text fehlt`);
      fehler = [];
      Szenen.fuehreAus(w, schritt);
      // Tastendrücke wirken sofort (Weiche läuft …), alles andere gilt am Ende des Schritts
      if (!schritt.druck) uhr.vor(Szenen.dauer(schritt));
      const {fehler: erwartet, ...gilt} = schritt.gilt || {};
      for (const [k, soll] of Object.entries(gilt)) assert.equal(wert(w, k, uhr) ?? null, soll ?? null, `${wo}: ${k}`);
      if (schritt.druck) uhr.vor(Szenen.dauer(schritt));
      if (erwartet) assert.ok(fehler.some(x => x.includes(erwartet)), `${wo}: Meldung mit „${erwartet}“, war ${JSON.stringify(fehler)}`);
      else if (!["stop-go", "zeitfenster"].includes(id)) assert.deepEqual(fehler, [], `${wo}: unerwartete Meldung`);
    });
  });
}

test("Jede Kachel und jede Taste darauf hat ein Thema", () => {
  for (const [name, meta] of Object.entries(KACHELN)) {
    const tasten = [null, ...[...meta.svg.matchAll(/data-gt="([^"]+)"/g)].map(m => ({gt: m[1]})),
      ...[...meta.svg.matchAll(/class="[^"]*\btaste\b[^"]*" data-rolle="([^"]+)"/g)].filter(m => m[1] !== "gt").map(m => ({rolle: m[1]}))];
    for (const taste of tasten) {
      const t = Szenen.thema({k: name, meta}, taste);
      assert.ok(t.titel && t.wozu && t.seite, `${name} ${JSON.stringify(taste)}: ${JSON.stringify(t)}`);
      pruefeSeite(t.seite, name);
    }
  }
});

function pruefeSeite(seite, wo) {
  const [id, anker] = seite.split("#");
  assert.ok(WIKI.nach[id], `${wo}: Seite „${id}“ fehlt`);
  if (anker) assert.ok(WIKI.abschnitte[id].has(anker), `${wo}: Abschnitt „${anker}“ fehlt auf „${id}“`);
}

test("Themen: Szenen und Wiki-Abschnitte gibt es, und keine Szene bleibt ungezeigt", () => {
  const gezeigt = new Set();
  for (const [id, t] of Object.entries(Szenen.THEMEN)) {
    pruefeSeite(t.seite, id);
    for (const s of t.szenen) { assert.ok(Szenen.SZENEN[s], `${id}: Szene „${s}“ fehlt`); gezeigt.add(s); }
  }
  for (const s of Object.keys(Szenen.SZENEN)) assert.ok(gezeigt.has(s), `Szene „${s}“ zeigt kein Thema`);
  const text = WIKI.seiten.map(s => s.body).join("\n");
  for (const s of Object.keys(Szenen.SZENEN)) assert.ok(text.includes(`(szene:${s})`), `Szene „${s}“ fehlt im Wiki`);
});

const GT_TASTEN = [...new Set(Object.values(KACHELN).flatMap(m => m.art === "gruppentaste" ? m.tasten || [] : []))];

test("Jede Gruppentaste: mit Funktion eine Szene, ohne Funktion Name, Aufgabe und Grund – und das Stellwerk ist derselben Meinung", () => {
  for (const kz of GT_TASTEN) {
    const uhr = testuhr(), log = [];
    const w = Stellwerk.erzeuge({raster: {spalten: 1, zeilen: 1}, elemente: {}, felder: [{x: 0, y: 0, k: "signal-hp_O", id: "A"}]}, KACHELN, {uhr, log: t => log.push(t)});
    w.taste({gt: kz});
    const allein = log.length > 0;
    if (!allein) w.taste({feld: "0,0", rolle: "zt"});
    // „keine Funktion“ kommt auch, wenn nur die Elementart nicht passt; ohne Eintrag sagt das Stellwerk es ausdrücklich
    const ohne = log.some(t => t.includes("ohne Funktion"));
    if (Szenen.THEMEN[kz]) {
      assert.ok(Szenen.THEMEN[kz].szenen.length, `${kz}: Szene fehlt`);
      assert.ok(!ohne, `${kz}: hat eine Erklärung, aber keine Funktion`);
    } else {
      assert.equal(Szenen.NUR_ANZEIGE[kz]?.length, 4, `${kz}: weder erklärt noch als Anzeige beschrieben`);
      assert.ok(ohne, `${kz}: als Anzeige beschrieben, tut aber etwas: ${log}`);
    }
  }
});

test("Kein Feld bekommt einen Allgemeinplatz, und Gleisfelder mit Besonderheit haben einen eigenen Titel", () => {
  const titel = {};
  for (const [name, meta] of Object.entries(KACHELN)) {
    const t = Szenen.thema({k: name, meta});
    assert.notEqual(t.id, "nurAnzeige", name);
    (titel[t.titel] ??= new Set()).add(name.replace(/_.*/, ""));
  }
  assert.deepEqual([...titel.Gleis].filter(k => !/^(gleis|knick|bogen)(-ohne-freimeldung)?$/.test(k)), []);
  for (const k of ["uebergang-r_W-O", "uebergang-zr_W-O"]) assert.equal(Szenen.thema({k, meta: KACHELN[k]}).titel, "Übergangstasten");
});

test("Felder nur zur Ansicht: jede Taste steht auf ihrer Hilfeseite", () => {
  const text = WIKI.nach["tasten-ansicht"].body;
  for (const [k, [name]] of Object.entries(Szenen.NUR_ANZEIGE)) assert.ok(text.includes(name), `${k}: „${name}“ fehlt`);
});

test("Szenen: Kacheln gibt es, Felder überdecken sich nicht", () => {
  for (const id of Object.keys(Szenen.SZENEN)) {
    const p = Szenen.planZu(id), orte = new Set();
    for (const f of p.felder) {
      assert.ok(KACHELN[f.k], `${id}: Kachel ${f.k}`);
      const ort = `${f.x},${f.y}`;
      assert.ok(!orte.has(ort) && f.x < p.raster.spalten && f.y < p.raster.zeilen, `${id}: Feld ${ort}`);
      orte.add(ort);
    }
  }
});

test("Szene im Wiki: Schritte als Text, unbekannte Szene wird gemeldet", () => {
  const h = Hilfe.md("![Umstellen <b>](szene:weiche-umstellen)", WIKI);
  assert.match(h, /^<figure class="szene" data-szene="weiche-umstellen"><figcaption class="szene-titel">Umstellen &lt;b&gt;/);
  assert.match(h, /<li>Tippe WGT\.<\/li>/);
  assert.match(Hilfe.md("![x](szene:gibt-es-nicht)", WIKI), /kachel-fehlt/);
});
