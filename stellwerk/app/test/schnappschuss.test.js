// Schnappschuss und Übernahme: ein mitlesender Tisch zeigt, was der Server rechnet.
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

function testuhr() {
  let jetzt = 0, nr = 0;
  const geplant = new Map();
  return {
    jetzt: () => jetzt, offen: () => geplant.size,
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

function tisch(opt = {}) {
  const uhr = testuhr(), ausgabe = [], gezeichnet = [];
  const w = Stellwerk.erzeuge(DEMO, KACHELN, {uhr, ausgabe: b => ausgabe.push(b), geaendert: f => gezeichnet.push(f), ...opt});
  const feld = id => [...w.felder.values()].find(f => f.id === id);
  const key = id => `${feld(id).x},${feld(id).y}`;
  const drueck = (id, rolle) => w.taste({feld: key(id), rolle: rolle || (feld(id).meta.lagen ? "wt" : "zt")});
  return {w, uhr, ausgabe, gezeichnet, drueck, gt: kz => w.taste({gt: kz})};
}

/** Was die Darstellung (stelltisch.js) von einer Stellwerksinstanz liest – ohne Zeitgeber, Sets als Listen. */
function gelesen(w) {
  const {Z} = w;
  return {
    elemente: Object.fromEntries(Object.entries(w.elemente).map(([id, e]) => [id, {
      lage: e.lage, lauf: e.lauf ?? null, begriff: e.begriff, vr: e.vr, verschlossen: !!e.verschlossen, gesperrt: !!e.gesperrt,
      festgelegt: !!e.festgelegt, festArt: e.festArt, geschlossen: !!e.geschlossen, erlaubnis: e.erlaubnis,
      flanke: !!e.flanke?.size, richtungAktiv: e.richtungAktiv}])),
    fahrstrassen: Z.fahrstrassen.map(fs => ({art: fs.art, festgelegt: fs.festgelegt, start: fs.start.id, ziel: fs.ziel.id,
                                            weg: fs.weg.map(s => [s.key, s.v, !!s.frei])})),
    besetzt: [...Z.besetzt].sort(), zaehler: Z.zaehler, gleisspannung: Z.gleisspannung, komfort: Z.komfort,
    lagemeldungDauernd: Z.lagemeldungDauernd, auswahl: Z.auswahl, auswahlText: w.auswahlText(), gesperrt: w.gesperrt(),
    belegung: [...w.felder.keys()].map(k => w.belegung(k)),
  };
}

test("Schnappschuss ist reines JSON und zählt hoch", () => {
  const a = tisch();
  a.drueck("A"); a.drueck("P2"); a.uhr.vor(1500);
  const s1 = a.w.schnappschuss(), s2 = a.w.schnappschuss();
  assert.deepEqual(JSON.parse(JSON.stringify(s1)), s1, "übersteht JSON ohne Verlust");
  assert.equal(s2.nr, s1.nr + 1);
  assert.equal(s1.fahrstrassen.length, 1);
  assert.ok(s1.fahrstrassen[0].festgelegt);
  assert.ok(s1.fahrstrassen[0].weg.length > 3);
  assert.match(s1.elemente.A.begriff, /^Hp[12]$/);
});

test("Übernahme: der zweite Tisch zeigt dasselbe, sendet nichts und startet keine Zeitgeber", () => {
  const a = tisch();
  a.drueck("A"); a.drueck("P2"); a.uhr.vor(1500);
  a.drueck("W1"); a.gt("WGT");                       // Fehler: verschlossen – bleibt ohne Folgen
  a.drueck("N2");                                    // erste Taste wartet noch
  a.w.besetztUmschalten(a.w.felder.get(a.w.felder.keys().next().value));
  const snap = JSON.parse(JSON.stringify(a.w.schnappschuss()));

  const b = tisch();
  assert.equal(b.w.uebernehme(snap), true);
  assert.deepEqual(gelesen(b.w), gelesen(a.w));
  assert.deepEqual(b.ausgabe, [], "Follower sendet nie");
  assert.equal(b.uhr.offen(), 0, "und startet keine Zeitgeber");
  // das Rückspielen liefert denselben Inhalt (Restzeiten stimmen, solange die Uhren gleich stehen)
  const zurueck = b.w.schnappschuss(), orig = a.w.schnappschuss();
  assert.equal(zurueck.nr > snap.nr, true);
  delete zurueck.nr; delete orig.nr;
  assert.deepEqual(zurueck, orig);
  b.uhr.vor(60000);
  assert.deepEqual(gelesen(b.w).fahrstrassen, gelesen(a.w).fahrstrassen, "auch nach Ablauf der Zeit unverändert");
  assert.ok(b.gezeichnet.includes(null), "zeichnet neu");
});

test("Übernahme: Fahrstraße löst sich auf, Zähler und Gleisspannung folgen", () => {
  const a = tisch(), b = tisch();
  a.drueck("A"); a.drueck("P2"); a.uhr.vor(1500);
  b.w.uebernehme(a.w.schnappschuss());
  assert.equal(b.w.Z.fahrstrassen.length, 1);
  a.gt("HaGT"); a.drueck("A");
  a.gt("FHT"); a.drueck("A");
  a.gt("STOP");
  b.w.uebernehme(a.w.schnappschuss());
  assert.deepEqual(gelesen(b.w), gelesen(a.w));
  assert.equal(b.w.Z.fahrstrassen.length, 0);
  assert.equal(b.w.Z.gleisspannung, false);
  assert.equal(b.w.gesperrt(), true);
  assert.equal(b.w.Z.zaehler.FHT, 1);
});

test("Übernahme: Flankenschutz, Melderkanäle und Restzeiten", () => {
  const a = tisch({gleismelder: true}), b = tisch({gleismelder: true});
  a.drueck("A"); a.drueck("P2"); a.uhr.vor(1500);
  const flankiert = Object.values(a.w.elemente).filter(e => e.flanke?.size);
  b.w.uebernehme(a.w.schnappschuss());
  assert.deepEqual(Object.values(b.w.elemente).filter(e => e.flanke?.size).map(e => e.id), flankiert.map(e => e.id));
  const fb = b.w.Z.fahrstrassen[0], fa = a.w.Z.fahrstrassen[0];
  assert.equal(fb.flanken.length, fa.flanken.length);
  for (const e of Object.values(b.w.elemente)) for (const x of e.flanke || []) assert.ok(b.w.Z.fahrstrassen.includes(x));
  // Ersatzsignal: Restzeit statt absoluter Zeit
  const c = tisch(), d = tisch();
  c.uhr.vor(5000);
  c.drueck("A"); c.gt("ErsGT");
  const snap = c.w.schnappschuss();
  if (snap.elemente.A.ersatzRest) {
    d.uhr.vor(123456);
    d.w.uebernehme(snap);
    assert.equal(d.w.elemente.A.ersatzBis, 123456 + snap.elemente.A.ersatzRest);
  }
});

test("Übernahme: ungültige Schnappschüsse werfen nicht", () => {
  const a = tisch();
  assert.equal(a.w.uebernehme(null), false);
  assert.equal(a.w.uebernehme({fahrstrassen: [{start: "99,99", ziel: "0,0"}], elemente: {gibtsnicht: {}}}), true);
  assert.equal(a.w.Z.fahrstrassen.length, 0);
});
