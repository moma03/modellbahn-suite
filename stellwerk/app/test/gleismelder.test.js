// Gleisfreimeldung im Stellwerk: Abschnitte, Melderkanäle, Signalhaltfall, Auflösung hinter dem Zug.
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

const M1 = "AA:BB:CC:DD:EE:01", M2 = "AA:BB:CC:DD:EE:02";

/**
 * Altdorf mit Gleismeldern an den Gleisabschnitten der Topologie (Knoten n:…, Kante k:…), nicht an Feldern.
 * Die Gleisfelder 6,2 … 13,2 zeichnen die Kante „G2“. Fahrstraße A → P2 läuft über 1,2 … 14,2:
 *   Gleisende Z1 und Signal A  – M2 Kanal 1 (eine Melderschiene: hier wartet der Zug)
 *   BÜ 1 und Weiche 1          – M1 Kanal 1, Weiche 2 – M1 Kanal 2
 *   Signal N2 und Gleis 2      – M1 Kanal 3
 *   Weiche 3                   – M2 Kanal 2, außerhalb der Fahrstraße
 * Einmal steht die Adresse klein geschrieben – der Schlüssel gilt trotzdem.
 */
const PLAN = {...DEMO,
  felder: DEMO.felder.map(f => f.y === 2 && (f.x === 6 || f.x === 7) ? {...f, kante: "G2"} : f),
  gleisabschnitte: {
    "n:Z1": {name: "Gleisende Z1", melder: [`${M2}/1`]}, "n:A": {name: "Signal A", melder: [`${M2}/1`]},
    "n:B1": {name: "Einfahrt 1", melder: [`${M1.toLowerCase()}/1`]}, "n:W1": {name: "Weiche 1", melder: [`${M1}/1`]},
    "n:W2": {name: "Einfahrt 2", melder: [`${M1}/2`]},
    "n:N2": {name: "Signal N2", melder: [`${M1}/3`]}, "k:G2": {name: "Gleis 2", melder: [`${M1}/3`]},
    "n:W3": {name: "Weiche 3", melder: [`${M2}/2`]}, "k:ohne": {name: "ohne Melder", melder: []},
  },
};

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

function stellwerk({einstellungen = {}, gleismelder, plan = PLAN} = {}) {
  const uhr = testuhr(), protokoll = [], ausgabe = [];
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, einstellungen, gleismelder,
    log: (text, _r, art) => protokoll.push((art === "fehler" ? "! " : "") + text), ausgabe: b => ausgabe.push(b)});
  const feld = id => [...w.felder.values()].find(f => f.id === id);
  const key = id => `${feld(id).x},${feld(id).y}`;
  const drueck = (id, rolle = "zt") => w.taste({feld: key(id), rolle});
  const melde = (adresse, kanal, belegt) => w.extern({typ: "melder", adresse, kanal, belegt});
  /** Alle Melder online und frei – wie der erste „stand“ vom Server. */
  const allesFrei = () => w.stand({melder: [{adresse: M1, online: true, belegt: [false, false, false]},
                                           {adresse: M2, online: true, belegt: [false, false]}]});
  const fehler = () => protokoll.filter(t => t.startsWith("! "));
  /** A → P2 einstellen und festlegen lassen. */
  const fahrstrasse = () => { drueck("A"); drueck("P2"); uhr.vor(1500); return w.Z.fahrstrassen[0]; };
  return {w, uhr, protokoll, ausgabe, drueck, melde, allesFrei, fehler, fahrstrasse, el: id => w.elemente[id],
          gt: kz => w.taste({gt: kz}), signalBefehle: () => ausgabe.filter(b => b.adresse === 21 || b.adresse === 22)};
}

test("Bis zur ersten Meldung sind die Abschnitte unbekannt – das gilt als besetzt", () => {
  const s = stellwerk();
  assert.equal(s.w.belegung("3,2"), null, "Weiche 1 unbekannt");
  assert.equal(s.w.besetzt("3,2"), true);
  assert.equal(s.w.belegung("9,2"), null, "Gleisfeld der Kante G2 unbekannt");
  assert.equal(s.w.belegung("16,2"), false, "Gleis ohne Melder bleibt frei");
  s.drueck("A"); s.drueck("P2");
  s.uhr.vor(1500);
  assert.equal(s.w.Z.fahrstrassen[0].festgelegt, false, "läuft ein, wird aber nicht festgelegt (S. 113)");
  assert.equal(s.el("A").begriff, "Hp0");
  assert.match(s.fehler().at(-1), /nicht festgelegt – Fahrweg besetzt oder unbekannt/);
  assert.deepEqual(s.w.melderUebersicht(), {kanaele: 5, unbekannt: 5, besetzt: 0, abschnitte: 5});
  assert.deepEqual(Object.values(s.w.abschnitte).map(a => a.name).sort(),
                   ["Einfahrt 1, Weiche 1", "Einfahrt 2", "Gleisende Z1, Signal A", "Signal N2, Gleis 2", "Weiche 3"],
                   "Teile an derselben Melderschiene sind ein Abschnitt");
});

test("Der Stand vom Server meldet still; ein besetzter Abschnitt sperrt die Zugstraße", () => {
  const s = stellwerk();
  s.w.stand({melder: [{adresse: M1, online: true, belegt: [false, false, true]}, {adresse: M2, online: true, belegt: [true, false]}]});
  assert.deepEqual(s.protokoll, [], "beim Verbinden kein Protokolleintrag");
  assert.equal(s.w.belegung("9,2"), true);
  assert.equal(s.w.belegung("3,2"), false);
  s.fahrstrasse();
  assert.equal(s.el("A").begriff, "Hp0");
  assert.match(s.fehler().at(-1), /nicht festgelegt – Fahrweg besetzt oder unbekannt/);
  s.melde(M1, 3, false);
  s.fahrstrasse();
  assert.match(s.el("A").begriff, /^Hp[12]$/, "der wartende Zug vor A (Abschnitt V) stört nicht");
  // Ein Melder, der im Stand fehlt oder offline ist, bleibt unbekannt
  s.w.stand({melder: [{adresse: M1, online: false, belegt: [false, false, false]}]});
  assert.equal(s.w.belegung("3,2"), null);
  assert.equal(s.w.belegung("1,2"), null);
});

test("Signalhaltfall und Auflösung hinter dem Zug, Abschnitt für Abschnitt", () => {
  const s = stellwerk();
  s.allesFrei();
  s.melde(M2, 1, true);                       // der Zug wartet vor A
  const fs = s.fahrstrasse();
  assert.ok(fs.festgelegt);
  assert.match(s.el("A").begriff, /^Hp[12]$/);
  assert.equal(s.el("W1").verschlossen, true);

  s.melde(M1, 1, true);                       // am Signal vorbei
  assert.equal(s.el("A").begriff, "Hp0", "Signalhaltfall");
  assert.deepEqual(s.signalBefehle().at(-1), {typ: "zubehoer", protokoll: "mm", adresse: 21, stellung: 0});
  assert.ok(s.protokoll.some(t => /A: Haltfall – Abschnitt Einfahrt 1, Weiche 1 besetzt/.test(t)));
  s.drueck("A"); s.drueck("P2");
  assert.match(s.fehler().at(-1), /schon am Signal vorbei/, "kein zweites Mal Fahrt");

  s.melde(M2, 1, false);
  s.melde(M1, 2, true);
  s.melde(M1, 1, false);                      // Zugschluss hat Einfahrt 1 verlassen
  assert.equal(s.el("W1").verschlossen, false, "Weiche 1 hinter dem Zug frei");
  assert.equal(s.el("W2").verschlossen, true, "Weiche 2 noch unter dem Zug");
  assert.equal(fs.aufgeloest, 1);
  assert.ok(fs.weg.slice(0, 3).every(x => x.frei) && !fs.weg[3].frei, "Signal, BÜ und Weiche 1 frei, ab Weiche 2 nicht");

  s.melde(M1, 3, true);
  assert.equal(s.w.Z.fahrstrassen.length, 1, "Zug noch über Weiche 2");
  s.melde(M1, 2, false);
  assert.equal(s.w.Z.fahrstrassen.length, 0, "im Zielgleis, alles davor frei – aufgelöst");
  assert.equal(s.el("W2").verschlossen, false);
  assert.equal(s.el("A").festgelegt, false);
  assert.ok(s.protokoll.some(t => /Zug am Ziel – Fahrstraße Signal A → Signal P2 aufgelöst/.test(t)));
  assert.equal(s.w.belegung("9,2"), true, "Gleis 2 bleibt rot, der Zug steht dort");
  assert.deepEqual(s.fehler().slice(0, -1), []);
});

test("Auflösung nur der Reihe nach: ein Abschnitt weiter vorn, der früher frei wird, wartet", () => {
  const s = stellwerk();
  s.allesFrei();
  const fs = s.fahrstrasse();
  s.melde(M1, 1, true); s.melde(M1, 2, true);
  s.melde(M1, 2, false);                      // Einfahrt 2 frei, Einfahrt 1 aber noch besetzt (Wagen ohne Melderachse?)
  assert.equal(fs.aufgeloest, 0);
  assert.equal(s.el("W2").verschlossen, true);
  s.melde(M1, 1, false);                      // jetzt beide der Reihe nach
  assert.equal(fs.aufgeloest, 2);
  assert.equal(s.el("W2").verschlossen, false);
  assert.equal(s.w.Z.fahrstrassen.length, 1, "Zielgleis noch nicht erreicht");
  s.melde(M1, 3, true);
  assert.equal(s.w.Z.fahrstrassen.length, 0);
});

test("Melder fällt aus: Haltfall, unbekannt löst nichts auf, kein Fahrt bis er wieder frei meldet", () => {
  const s = stellwerk();
  s.allesFrei();
  const fs = s.fahrstrasse();
  s.melde(M1, 3, null);                       // Melder M1 offline: Kanal 3 unbekannt
  assert.equal(s.el("A").begriff, "Hp0");
  assert.ok(s.protokoll.some(t => /Haltfall – Abschnitt Signal N2, Gleis 2 unbekannt \(Melder ausgefallen\)/.test(t)));
  assert.ok(s.fehler().some(t => /Gleis 2: Melder …EE01 Kanal 3 meldet nicht – gilt als besetzt/.test(t)));
  assert.equal(fs.imLauf, false, "kein Zug gesehen");
  s.drueck("A"); s.drueck("P2");
  assert.match(s.fehler().at(-1), /festgelegt – Fahrweg besetzt oder unbekannt, Signal A bleibt Halt/);
  s.melde(M1, 3, false);
  assert.ok(s.protokoll.some(t => /Melder …EE01 Kanal 3 wieder da – frei/.test(t)));
  s.drueck("A"); s.drueck("P2");
  assert.match(s.el("A").begriff, /^Hp[12]$/, "wieder frei: Start + Ziel stellt auf Fahrt");
  assert.equal(s.w.Z.fahrstrassen.length, 1);
});

test("Unbekannte Weiche lässt sich nur mit WHT umstellen", () => {
  const s = stellwerk();
  s.allesFrei();
  s.melde(M2, 2, null);
  s.gt("WGT"); s.drueck("W3", "wt");
  assert.match(s.fehler().at(-1), /Weiche 3 ist unbekannt \(Melder ausgefallen\) – gilt als besetzt – nur mit WHT/);
  s.melde(M2, 2, true);
  s.gt("WGT"); s.drueck("W3", "wt");
  assert.match(s.fehler().at(-1), /Weiche 3 ist besetzt – nur mit WHT/);
  s.gt("WHT"); s.drueck("W3", "wt");
  s.uhr.vor(1300);
  assert.equal(s.el("W3").lage, "abzweig");
});

test("Wird der Fahrweg besetzt, während die Weichen laufen, bleibt das Signal Halt", () => {
  const s = stellwerk();
  s.allesFrei();
  s.drueck("A"); s.drueck("P2");
  s.uhr.vor(200);
  s.melde(M1, 3, true);
  s.uhr.vor(1500);
  assert.equal(s.w.Z.fahrstrassen[0].festgelegt, false);
  assert.equal(s.el("A").begriff, "Hp0");
  assert.match(s.fehler().at(-1), /eingelaufen, aber nicht festgelegt – Fahrweg besetzt oder unbekannt, Signal A bleibt Halt/);
  s.melde(M1, 3, false);
  s.drueck("A"); s.drueck("P2");
  assert.match(s.el("A").begriff, /^Hp[12]$/);
});

test("Ohne Gleisspannung fallen die Melder aus – der Haltfall-Befehl geht nach GO noch einmal raus", () => {
  const s = stellwerk();
  s.allesFrei();
  s.fahrstrasse();
  s.w.extern({typ: "gleisspannung", ein: false, quelle: "bus"});
  s.melde(M1, 1, null);
  assert.equal(s.el("A").begriff, "Hp0");
  const vorher = s.signalBefehle().length;
  s.w.extern({typ: "gleisspannung", ein: true, quelle: "bus"});
  assert.equal(s.signalBefehle().length, vorher + 1);
  assert.deepEqual(s.signalBefehle().at(-1), {typ: "zubehoer", protokoll: "mm", adresse: 21, stellung: 0});
  assert.ok(s.protokoll.some(t => /1 Stellbefehl ohne Strom gesendet, noch einmal/.test(t)));
});

test("Mit Gleismeldern löst keine Zeit auf, ohne Melder im Fahrweg schon", () => {
  const s = stellwerk({einstellungen: {zeitAufloesung: 10}});
  s.allesFrei();
  s.fahrstrasse();
  s.uhr.vor(30000);
  assert.equal(s.w.Z.fahrstrassen.length, 1);

  const ohne = stellwerk({einstellungen: {zeitAufloesung: 10}, plan: {...PLAN, gleisabschnitte: {}}});
  assert.ok(ohne.fahrstrasse().festgelegt);
  ohne.uhr.vor(11000);
  assert.equal(ohne.w.Z.fahrstrassen.length, 0);
});

test("Demo und Probebetrieb: ohne Gleismelder haben die Abschnitte keinen Melderzustand", () => {
  const s = stellwerk({gleismelder: false});
  assert.equal(s.w.belegung("3,2"), false);
  s.melde(M1, 1, true);
  assert.equal(s.w.belegung("3,2"), false, "Meldungen ändern nichts");
  s.fahrstrasse();
  assert.match(s.el("A").begriff, /^Hp[12]$/);
  assert.deepEqual(s.w.melderUebersicht().kanaele, 0);
});

test("Die Zugfahrt-Demo fährt allein – Melder lösen ihre Fahrstraße nicht auf", () => {
  const s = stellwerk();
  s.allesFrei();
  const fs = s.fahrstrasse();
  s.w.zugfahrt();
  s.melde(M1, 1, true); s.melde(M1, 1, false);
  assert.equal(fs.aufgeloest, 0);
});

test("Kanalschlüssel: Adresse in Großbuchstaben, Kurzform mit den letzten vier Stellen", () => {
  assert.equal(Stellwerk.kanalSchluessel("e1:2a:7c:04:9b:33", 2), "E1:2A:7C:04:9B:33/2");
  assert.equal(Stellwerk.kanalKurz("E1:2A:7C:04:9B:33/2"), "…9B33 Kanal 2");
});

test("Anlage belegt: nichts stellen, Haltfall gilt trotzdem und geht danach hinaus, STOP bleibt möglich", () => {
  const s = stellwerk();
  s.allesFrei();
  s.fahrstrasse();
  s.w.setzeAnlage(false, "Bus belegt: Sicherung", true);
  const vorher = s.ausgabe.length;
  s.drueck("A"); s.drueck("P2");
  s.w.taste({gt: "WGT"}); s.drueck("W3", "wt");
  assert.match(s.fehler().at(-1), /Bus belegt: Sicherung/);
  s.melde(M1, 1, true);
  assert.equal(s.el("A").begriff, "Hp0", "Melder werden weiter verarbeitet");
  assert.equal(s.ausgabe.length, vorher, "nichts geht hinaus");
  s.w.stand({zubehoer: [{protokoll: "mm", adresse: 21, stellung: 1}]});
  assert.equal(s.el("A").begriff, "Hp0", "der alte Stand der Anlage hebt den zurückgehaltenen Haltfall nicht auf");
  s.w.setzeAnlage(true);
  assert.deepEqual(s.signalBefehle().at(-1), {typ: "zubehoer", protokoll: "mm", adresse: 21, stellung: 0});
  assert.equal(s.ausgabe.length, vorher + 1);
  s.w.setzeAnlage(false, "Bus belegt: Sicherung", true);
  s.w.taste({gt: "STOP"});
  assert.equal(s.w.Z.gleisspannung, false);
});

test("Abgelehnte Befehle gelten nicht als ausgeführt", () => {
  const s = stellwerk();
  s.allesFrei();
  s.fahrstrasse();
  s.w.abgelehnt(s.signalBefehle().at(-1), 0);
  assert.equal(s.el("A").begriff, "Hp0");
  const lage = s.el("W3").lage;
  s.gt("WGT"); s.drueck("W3", "wt");
  const befehl = s.ausgabe.at(-1);
  s.uhr.vor(5000);
  assert.notEqual(s.el("W3").lage, lage);
  s.w.abgelehnt(befehl, undefined);
  assert.equal(s.el("W3").lage, lage);
});

test("Rückmelder der Zentrale: die Kennung bleibt, wie sie ist", () => {
  assert.equal(Stellwerk.kanalSchluessel("rbus:1", 8), "rbus:1/8");
  assert.equal(Stellwerk.kanalKurz("can:7:2/1"), "can:7:2/1");
});
