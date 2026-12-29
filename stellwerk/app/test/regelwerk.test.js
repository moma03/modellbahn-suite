// Das Stellwerk gegen das Regelwerk des Vorbilds (regelwerk.js, Quelle: Hein/Enders, Seitenangaben dort).
//   1. Jeder nachgebildete Übergang wird am echten Stellwerk ausgelöst und mit der Zustandsmaschine verglichen.
//      Bekannte Abweichungen stehen in regelwerk-stand.js; behobene oder neue lassen den Test fehlschlagen.
//   2. Zufällige Bedienung und Besetzung, dabei gelten die Sicherungsregeln des Vorbilds immer.
// Aufruf: node --test app/test/   (aus dem Ordner software)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Stellwerk = require("../stellwerk.js");
const Regelwerk = require("../regelwerk.js");
const {ABWEICHUNGEN, NICHT_NACHGEBILDET, fehltWeil} = require("../regelwerk-stand.js");

const WURZEL = path.join(__dirname, "..", "..");
const KACHELN = JSON.parse(fs.readFileSync(path.join(WURZEL, "kacheln", "kacheln.json"), "utf8")).kacheln;
const DEMO = JSON.parse(fs.readFileSync(path.join(WURZEL, "app", "demo-spurplan.json"), "utf8"));
DEMO.elemente.B1.schliesszeit = 0;            // das Warten auf den Bahnübergang prüft zusatztasten.test.js
const Entscheidungen = require("../entscheidungen.js");
const MELDER = "AA:BB:CC:DD:EE:0";

/**
 * Altdorf mit Freimeldeabschnitten und einem Sperrsignal X6 mitten in der Einfahrt nach Gleis 2.
 *   A → P2:   BÜ 1 + Weiche 1 = E1 · Weiche 2 = E2 · Signal N2 = E3 · Gleis 2 hinter X6 = E4
 *   P2 → Z2:  Weiche 3 = W3 · Gleis dahinter = G5 · Weiche 5 = W5 (Flanke: Weiche 4)
 * Zum Überdrücken steht ein Sperrsignal X16 auf dem Gleis zwischen den Weichen 3 und 5.
 */
const KANAL = {E1: [1, 1], E2: [1, 2], E3: [1, 3], E4: [1, 4], W3: [2, 1], G5: [2, 2], W5: [2, 3], W4: [2, 4], ZA: [3, 1], S1: [3, 2]};
const melder = k => ({name: k, melder: [`${MELDER}${KANAL[k][0]}/${KANAL[k][1]}`]});
const X = (name, mehr = {}) => ({art: "signal", name, begriffe: {}, ...mehr});
/** Zusätze zum Plan: Felder und Elemente, die einzelne Prüffälle brauchen. Mehrere lassen sich verbinden. */
const ZUSATZ = {
  sperrsignal: {felder: {"6,2": {k: "signal-ls_O", id: "X6"}}, elemente: {X6: X("X6")}},
  ueberdruecken: {felder: {"16,2": {k: "signal-ls_O", id: "X16"}}, elemente: {X16: X("X16")}},
  durchrutschweg: {elemente: {P2: {durchrutschweg: 3}}},                       // Weiche 3, Gleis 5, Weiche 5
  grundstellung: {elemente: {W1: {grundstellung: "abzweig", grundstellungPflicht: true}}},
  schluessel: {elemente: {W1: {schluessel: true}}},
  bahnuebergang: {elemente: {B1: {schliesszeit: 5}}},
  /** P2 → ZA mit Ausfahrsperre, dahinter der Zugfolgeabschnitt S1 */
  ausfahrsperre: {felder: {"20,2": {k: "zieltaste-aspm_W-O", id: "ZA"}, "21,2": {k: "gleis_W-O", kante: "S1"}}, elemente: {ZA: {art: "ziel", name: "ZA"}}},
  /** Selbstblocksignal X20, dahinter Abschnitt S1 bis zum Hauptsignal X22 */
  selbstblock: {felder: {"20,2": {k: "signal-sb_O", id: "X20"}, "21,2": {k: "gleis_W-O", kante: "S1"}, "22,2": {k: "signal-hp_O", id: "X22"}},
                elemente: {X20: X("X20"), X22: X("X22", {begriffe: {Hp0: [["mm", 60, 0]], Hp1: [["mm", 60, 1]]}})}},
  /** Zugdeckungssignal X6 vor Gleis 2 */
  zugdeckung: {felder: {"6,2": {k: "signal-zds", id: "X6"}}, elemente: {X6: X("X6")}},
};
function plan(wahl = {}) {
  const neu = {"7,2": {kante: "G2"}, "16,2": {kante: "G5"}}, elemente = {...DEMO.elemente};
  for (const k of Object.keys(wahl)) {
    for (const [f, was] of Object.entries(ZUSATZ[k].felder || {})) neu[f] = {...neu[f], ...was};
    for (const [id, was] of Object.entries(ZUSATZ[k].elemente)) elemente[id] = {...elemente[id], ...was};
  }
  const felder = [];
  for (const f of DEMO.felder) for (let x = f.x; x <= (f.bis ?? f.x); x++) felder.push({...f, x, bis: undefined, ...neu[`${x},${f.y}`]});
  return {...DEMO, elemente, felder,
    gleisabschnitte: {"n:B1": melder("E1"), "n:W1": melder("E1"), "n:W2": melder("E2"), "n:N2": melder("E3"), "k:G2": melder("E4"),
                      "n:W3": melder("W3"), "k:G5": melder("G5"), "n:W5": melder("W5"), "n:W4": melder("W4"), "n:ZA": melder("ZA"), "k:S1": melder("S1")}};
}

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

/** Alle Entscheidungen, die das Stellwerk in dieser Datei getroffen hat – am Ende mit den Ablaufdiagrammen verglichen. */
const SPUREN = [];

/** Stellwerk mit Bedienung in der Sprache des Regelwerks. Alle Abschnitte sind zu Beginn frei. */
function stellwerk(wahl, spurplan = plan(wahl)) {
  const uhr = testuhr(), protokoll = [];
  const w = Stellwerk.erzeuge(spurplan, KACHELN, {uhr, log: t => protokoll.push(t), ausgabe: () => {}, spur: (id, weg) => SPUREN.push([id, weg])});
  const feld = id => [...w.felder.values()].find(f => f.id === id), el = id => w.elemente[id];
  const key = id => `${feld(id).x},${feld(id).y}`;
  const taste = (id, rolle) => w.taste({feld: key(id), rolle});
  const gt = (kz, id) => { w.taste({gt: kz}); taste(id, feld(id).meta.lagen ? "wt" : "zt"); };
  const melde = (k, belegt) => w.extern({typ: "melder", adresse: `${MELDER}${KANAL[k][0]}`, kanal: KANAL[k][1], belegt});
  const s = {
    w, uhr, protokoll, el, gt, key,
    zug: (a = "A", b = "P2") => { taste(a, "zt"); taste(b, "zt"); },
    rangier: (a = "P2", b = "Z2") => { taste(a, "rt"); taste(b, "rt"); },
    einlaufen: () => uhr.vor(3000),
    besetze: (...k) => k.forEach(x => melde(x, true)),
    raeume: (...k) => k.forEach(x => melde(x, false)),
    lege: (id, lage) => { if (el(id).lage !== lage) gt("WGT", id); uhr.vor(3000); assert.equal(el(id).lage, lage); },
    vonAussen: (id, lage) => { for (const [protokoll, adresse, stellung] of el(id).cfg.befehle[lage]) w.extern({typ: "zubehoer", protokoll, adresse, stellung}); },
    begriffVonAussen: (id, b) => { for (const [protokoll, adresse, stellung] of el(id).cfg.begriffe[b]) w.extern({typ: "zubehoer", protokoll, adresse, stellung}); },
    zaehler: kz => w.Z.zaehler[kz] || 0,
    vorwahl: id => { w.taste({gt: "DRGT"}); w.taste({gt: "FRT"}); taste(id, "zt"); },
    allein: id => { uhr.vor(6000); taste(id, "wt"); uhr.vor(6000); },
    /** Einfahrt bis zum Ziel: der Zug besetzt und räumt der Reihe nach, zuletzt steht er im letzten Abschnitt. */
    fahre: (...k) => k.forEach((x, i) => { melde(x, true); if (i) melde(k[i - 1], false); }),
    dweg() { const d = w.Z.dwege[0]; return !d ? "frei" : d.wartet ? "wartet" : "gesichert"; },
    ausfahrsperre: id => ({bereit: "bereit", wirksam: "wirksam"})[el(id).sperre] || "dunkel",
    schluessel: id => el(id).schluessel || "fest",
    // Zustände in den Namen des Regelwerks
    weiche: id => el(id).lauf ? "laeuft" : "endlage",
    sperre: id => el(id).gesperrt ? "gesperrt" : "offen",
    verschluss: id => el(id).mahnt ? "mahnt" : el(id).verschlossen || el(id).flanke?.size ? "verschlossen" : "frei",
    strasse(art = "zug") {
      const fs = w.Z.fahrstrassen.find(x => x.art === art);
      return !fs ? "grund" : !fs.festgelegt ? (!fs.eingelaufen ? "laeuftEin" : art === "zug" ? "eingelaufen" : "haengt") : fs.imLauf ? "befahren" : art === "zug" ? "festgelegt" : "eingestellt";
    },
    signal: id => ({Hp0: "halt", Hp1: "fahrt", Hp2: "fahrt", Sh1: "sh1", Kl: "kennlicht"})[el(id).begriff],
    abschnitt(k) {
      const fs = w.Z.fahrstrassen[0];
      if (!fs) return "aufgeloest";
      const i = fs.abschnitte.findIndex(x => x.a.name.split(", ").includes(k));
      return i < fs.aufgeloest ? "aufgeloest" : fs.gestoert.has(fs.abschnitte[i].a.id) ? "gestoert" : fs.befahrene.has(fs.abschnitte[i].a.id) ? "befahren" : "verschlossen";
    },
  };
  w.stand({melder: [1, 2, 3].map(n => ({adresse: MELDER + n, online: true, belegt: [false, false, false, false]}))});
  return s;
}

/** Einfahrt A → P2 eingestellt und festgelegt. */
const eingefahren = (s, ...weg) => { s.zug(...weg); s.einlaufen(); };

/** Ein Zug ist über P2 → ZA ausgefahren und steht im Zugfolgeabschnitt. */
const ausgefahren = s => { eingefahren(s, "P2", "ZA"); s.fahre("W3", "G5", "W5", "ZA", "S1"); assert.equal(s.w.Z.fahrstrassen.length, 0); };

/**
 * Je Übergang: Ausgangslage herstellen, Zustand nennen, Ereignis auslösen, Zustand danach. Der Wert vor dem Ereignis
 * wird gegen `von` geprüft, der danach gegen `nach` oder die bekannte Abweichung.
 */
const FALL = {
  W1: s => [s.weiche("W1"), s.gt("WGT", "W1"), s.weiche("W1")],
  W2: s => [s.weiche("W1"), (s.besetze("E1"), s.gt("WGT", "W1")), s.weiche("W1")],
  W3: s => [(eingefahren(s), s.weiche("W1")), s.gt("WGT", "W1"), s.weiche("W1")],
  W4: s => [(s.gt("WSpT", "W1"), s.weiche("W1")), s.gt("WGT", "W1"), s.weiche("W1")],
  W5: s => [(s.besetze("E1"), s.weiche("W1")), (s.gt("WHT", "W1"), assert.equal(s.zaehler("WHT"), 1)), s.weiche("W1")],
  W6: s => [(eingefahren(s), s.besetze("E1"), s.weiche("W1")), (s.gt("WHT", "W1"), assert.equal(s.zaehler("WHT"), 0)), s.weiche("W1")],
  W7: s => [(s.gt("WSpT", "W1"), s.besetze("E1"), s.weiche("W1")), s.gt("WHT", "W1"), s.weiche("W1")],
  W8: s => [(s.lege("W1", "abzweig"), s.weiche("W1")), s.zug(), s.weiche("W1")],
  W9: s => [(s.lege("W3", "abzweig"), s.besetze("W3"), s.weiche("W3")), s.rangier(), s.weiche("W3")],
  W10: s => [(s.lege("W1", "abzweig"), s.gt("WSpT", "W1"), s.weiche("W1")), s.zug(), s.weiche("W1")],
  W11: s => [(s.gt("WGT", "W1"), s.uhr.vor(300), s.weiche("W1")), s.gt("WGT", "W1"),
             (assert.equal(s.el("W1").lauf, "gerade", "läuft zurück"), s.weiche("W1"))],
  W12: s => [(s.gt("WGT", "W1"), s.weiche("W1")), s.uhr.vor(6000), s.weiche("W1")],
  S1: s => [s.sperre("W1"), s.gt("WSpT", "W1"), s.sperre("W1")],
  S2: s => [(s.gt("WSpT", "W1"), s.sperre("W1")), s.gt("WESpT", "W1"), s.sperre("W1")],
  V1: s => [s.verschluss("W1"), eingefahren(s), s.verschluss("W1")],
  V2: s => [(eingefahren(s), s.besetze("E1", "E2"), s.verschluss("W1")), s.raeume("E1"), s.verschluss("W1")],
  V3: {wahl: {grundstellung: true}, lauf: s => [(eingefahren(s), s.besetze("E1", "E2"), s.verschluss("W1")), s.raeume("E1"), s.verschluss("W1")]},
  V4: s => [(eingefahren(s, "P2", "Z2"), s.gt("HaGT", "P2"), s.verschluss("W5")), s.gt("FHT", "W5"),
            (assert.equal(s.zaehler("FHT"), 1), assert.equal(s.verschluss("W4"), "frei", "Flankenweiche löst mit auf"), s.verschluss("W5"))],
  V5: s => [(s.rangier(), s.einlaufen(), s.gt("HaGT", "P2"), s.verschluss("W3")), s.gt("FRT", "W3"), s.verschluss("W3")],
  V6: s => [(s.lege("W1", "abzweig"), s.gt("WSpT", "W1"), s.verschluss("W1")), eingefahren(s), s.verschluss("W1")],
  V7: s => [(s.lege("W1", "abzweig"), s.gt("WSpT", "W1"), eingefahren(s), s.gt("WESpT", "W1"), s.verschluss("W1")), (s.gt("WGT", "W1"), s.uhr.vor(6000)), s.verschluss("W1")],
  Z1: s => [s.strasse(), s.zug(), s.strasse()],
  Z2: s => [(s.zug("N1", "Z1"), s.einlaufen(), assert.equal(s.w.Z.fahrstrassen.length, 1), "grund"), s.zug(), s.w.Z.fahrstrassen.length === 1 ? "grund" : s.strasse()],
  Z3: s => [(s.besetze("E2"), s.strasse()), s.zug(), s.strasse()],
  Z4: s => [(s.zug(), s.strasse()), s.einlaufen(), s.strasse()],
  Z5: s => [(s.zug(), s.strasse()), (s.besetze("E2"), s.einlaufen(), assert.equal(s.signal("A"), "halt")), s.strasse()],
  Z6: s => [(s.lege("W4", "abzweig"), s.gt("WSpT", "W4"), s.zug("P2", "Z2"), s.strasse()), s.einlaufen(), s.strasse()],
  Z7: s => [(s.w.besetztUmschalten(s.w.felder.get("4,1")), assert.ok(s.w.besetzt("4,1")), s.zug(), s.strasse()), s.einlaufen(), s.strasse()],
  Z8: s => [(s.lege("W1", "abzweig"), s.gt("WSpT", "W1"), s.zug(), s.strasse()), s.einlaufen(), s.strasse()],
  Z9: s => [(s.zug(), s.strasse()), s.gt("FRT", "A"), s.strasse()],
  Z10: s => [(s.besetze("E2"), s.zug(), s.einlaufen(), s.strasse()), (s.gt("FRT", "A"), assert.equal(s.verschluss("W1"), "frei")), s.strasse()],
  Z11: s => [(eingefahren(s), s.gt("HaGT", "A"), s.strasse()), s.gt("FRT", "A"), s.strasse()],
  Z12: s => [(eingefahren(s), s.gt("HaGT", "A"), s.strasse()), (s.gt("FHT", "A"), assert.equal(s.zaehler("FHT"), 1)), s.strasse()],
  Z13: s => [(eingefahren(s), s.strasse()), s.besetze("E1"), s.strasse()],
  Z14: s => [(eingefahren(s), s.besetze("E1"), s.strasse()), (s.besetze("E2"), s.raeume("E1"), s.besetze("E3"), s.raeume("E2"), s.besetze("E4"), s.raeume("E3")), s.strasse()],
  R1: s => [s.strasse("rangier"), s.rangier(), s.strasse("rangier")],
  R2: s => [(s.besetze("G5"), s.strasse("rangier")), s.rangier(), s.strasse("rangier")],
  R3: s => [(eingefahren(s, "P1", "Z2"), assert.equal(s.strasse(), "festgelegt"), s.strasse("rangier")), s.rangier(), s.strasse("rangier")],
  R4: s => [(s.rangier(), s.strasse("rangier")), s.einlaufen(), s.strasse("rangier") + (ffmLeuchtet(s, "P2") ? ", FfM leuchtet" : "")],
  R5: s => [(s.lege("W3", "abzweig"), s.besetze("W3"), s.rangier(), s.strasse("rangier")), s.einlaufen(), s.strasse("rangier")],
  R6: s => [(s.rangier(), s.einlaufen(), s.gt("HaGT", "P2"), s.strasse("rangier")), s.gt("FRT", "P2"), s.strasse("rangier")],
  R7: s => [(s.lege("W3", "abzweig"), s.besetze("W3"), s.rangier(), s.einlaufen(), s.strasse("rangier")), s.gt("FRT", "P2"), s.strasse("rangier")],
  R8: s => [(s.rangier(), s.einlaufen(), s.strasse("rangier")), s.besetze("W3"), s.strasse("rangier")],
  R9: s => [(s.rangier(), s.einlaufen(), s.besetze("W3"), s.strasse("rangier")), (s.besetze("G5"), s.raeume("W3"), s.besetze("W5"), s.raeume("G5")), s.strasse("rangier")],
  R10: s => [(s.rangier(), s.einlaufen(), s.besetze("W3"), s.gt("HaGT", "P2"), s.strasse("rangier")), (s.gt("FRT", "W5"), s.gt("FRT", "W3")), s.strasse("rangier")],
  R11: {wahl: {ueberdruecken: true}, lauf: s => [s.strasse("rangier"), s.rangier(), (assert.equal(s.w.Z.fahrstrassen[0]?.zwischen.length, 1), s.strasse("rangier"))]},
  R12: s => [(s.besetze("G5"), s.rangier(), s.einlaufen(), s.strasse("rangier")), (s.zug("P2", "Z2"), s.einlaufen()),
             s.strasse("rangier") + (s.signal("P2") === "sh1" ? "" : `, Signal zeigt ${s.signal("P2")}`)],
  H1: s => [s.signal("A"), eingefahren(s), s.signal("A")],
  H2: s => [(s.lege("W4", "abzweig"), s.gt("WSpT", "W4"), s.signal("P2")), eingefahren(s, "P2", "Z2"), s.signal("P2")],
  H4: s => [(eingefahren(s), s.signal("A")), s.besetze("E1"), s.signal("A")],
  H5: s => [(eingefahren(s), s.signal("A")), s.gt("HaGT", "A"), s.signal("A")],
  H6: s => [(eingefahren(s), s.signal("A")), s.besetze("E3"), s.signal("A")],
  H7: s => [(eingefahren(s, "P2", "Z2"), assert.equal(s.verschluss("W4"), "verschlossen"), s.signal("P2")), s.vonAussen("W4", "abzweig"), s.signal("P2")],
  H8: {wahl: {sperrsignal: true}, lauf: s => [(eingefahren(s), s.signal("A")), s.gt("HaGT", "X6"), s.signal("A")]},
  H9: s => [(eingefahren(s), s.signal("A")), s.vonAussen("W1", "abzweig"), s.signal("A")],
  H10: s => [(eingefahren(s), s.w.taste({gt: "STOP"}), s.signal("A")), s.gt("HaGT", "A"), s.signal("A")],
  L1: s => [(s.besetze("G5"), s.signal("P2")), (s.rangier(), s.einlaufen()), s.signal("P2")],
  L2: s => [(s.rangier(), s.einlaufen(), s.signal("P2")), s.besetze("W3"), s.signal("P2")],
  L3: s => [(s.rangier(), s.einlaufen(), s.signal("P2")), (s.besetze("W3", "G5"), s.raeume("W3")), s.signal("P2")],
  L4: s => [(s.rangier(), s.einlaufen(), s.signal("P2")), s.gt("HaGT", "P2"), s.signal("P2")],
  I1: {wahl: {sperrsignal: true}, lauf: s => [s.signal("X6"), eingefahren(s), s.signal("X6")]},
  I2: {wahl: {sperrsignal: true}, lauf: s => [(eingefahren(s), s.besetze("E1", "E2"), s.raeume("E1"), s.besetze("E3"), s.raeume("E2"), s.signal("X6")), s.besetze("E4"), s.signal("X6")]},
  I3: {wahl: {sperrsignal: true}, lauf: s => [(eingefahren(s), s.besetze("E1", "E2"), s.raeume("E1"), s.besetze("E3"), s.raeume("E2"), s.besetze("E4"), s.signal("X6")), s.raeume("E3"), s.signal("X6")]},
  A1: s => [(eingefahren(s), s.besetze("E1"), s.abschnitt("E2")), s.besetze("E2"), s.abschnitt("E2")],
  A2: s => [(eingefahren(s), s.abschnitt("E2")), s.besetze("E2"), s.abschnitt("E2")],
  A3: s => [(eingefahren(s), s.besetze("E1", "E2"), s.abschnitt("E1")), s.raeume("E1"), s.abschnitt("E1")],
  A4: s => [(eingefahren(s), s.besetze("E1"), s.abschnitt("E1")), s.raeume("E1"), s.abschnitt("E1")],
  A5: s => ["gestoert", (eingefahren(s), s.besetze("E2"), s.raeume("E2"), s.gt("FHT", "W2")), s.verschluss("W2") === "frei" ? "aufgeloest" : "gestoert"],
  D1: {wahl: {durchrutschweg: true}, lauf: s => [s.dweg(), eingefahren(s), (assert.equal(s.verschluss("W5"), "verschlossen"), s.dweg())]},
  D2: {wahl: {durchrutschweg: true}, lauf: s => [(eingefahren(s), s.dweg()), s.fahre("E1", "E2", "E3", "E4"), s.dweg()]},
  D3: {wahl: {durchrutschweg: true}, lauf: s => [(eingefahren(s), s.fahre("E1", "E2", "E3", "E4"), s.dweg()), s.vorwahl("P2"), (assert.equal(s.verschluss("W5"), "frei"), s.dweg())]},
  D4: {wahl: {durchrutschweg: true}, lauf: s => [(eingefahren(s), s.fahre("E1", "E2", "E3", "E4"), s.dweg()), s.uhr.vor(61000), s.dweg()]},
  D5: {wahl: {durchrutschweg: true}, lauf: s => [(eingefahren(s), eingefahren(s, "P2", "Z2"), assert.equal(s.signal("P2"), "fahrt"), s.dweg()),
                                                (s.fahre("E1", "E2", "E3", "E4", "W3", "G5", "W5"), s.raeume("W5")), s.dweg()]},
  D6: {wahl: {durchrutschweg: true}, lauf: s => [(eingefahren(s), s.gt("HaGT", "A"), s.dweg()), (s.gt("DHT", "P2"), assert.equal(s.zaehler("DHT"), 1)), s.dweg()]},
  B1: {wahl: {ausfahrsperre: true}, lauf: s => [s.ausfahrsperre("ZA"), eingefahren(s, "P2", "ZA"), s.ausfahrsperre("ZA")]},
  B2: {wahl: {ausfahrsperre: true}, lauf: s => [(eingefahren(s, "P2", "ZA"), s.ausfahrsperre("ZA")), (s.gt("HaGT", "P2"), s.gt("FHT", "P2")), s.ausfahrsperre("ZA")]},
  B3: {wahl: {ausfahrsperre: true}, lauf: s => [(eingefahren(s, "P2", "ZA"), s.ausfahrsperre("ZA")), s.besetze("W3"), s.ausfahrsperre("ZA")]},
  B4: {wahl: {ausfahrsperre: true}, lauf: s => [(ausgefahren(s), s.ausfahrsperre("ZA")), s.raeume("S1"), s.ausfahrsperre("ZA")]},
  B5: {wahl: {ausfahrsperre: true}, lauf: s => [(ausgefahren(s), s.ausfahrsperre("ZA")), (eingefahren(s, "P2", "ZA"), assert.equal(s.signal("P2"), "halt")),
    [s.ausfahrsperre("ZA"), s.raeume("S1"), assert.equal(s.signal("P2"), "fahrt", "kommt nach dem Räumen von selbst")][0]]},
  K1: {wahl: {selbstblock: true}, lauf: s => [s.signal("X20"), s.besetze("S1"), s.signal("X20")]},
  K2: {wahl: {selbstblock: true}, lauf: s => [(s.besetze("S1"), s.signal("X20")), s.raeume("S1"), s.signal("X20")]},
  K3: {wahl: {selbstblock: true}, lauf: s => [(s.besetze("S1"), s.begriffVonAussen("X22", "Hp1"), s.signal("X20")), s.raeume("S1"),
    [s.signal("X20"), s.begriffVonAussen("X22", "Hp0"), assert.equal(s.signal("X20"), "fahrt", "das nächste Signal zeigt jetzt Halt")][0]]},
  G1: {wahl: {zugdeckung: true}, lauf: s => [(s.besetze("E4"), s.signal("X6")), eingefahren(s, "A", "X6"), (assert.equal(s.signal("A"), "fahrt"), s.signal("X6"))]},
  G2: {wahl: {zugdeckung: true}, lauf: s => [s.signal("X6"), s.gt("HaGT", "X6"), s.signal("X6")]},
  G3: {wahl: {zugdeckung: true}, lauf: s => [(eingefahren(s, "A", "X6"), s.fahre("E1", "E2", "E3"), s.uhr.vor(60000), s.signal("X6")), s.uhr.vor(20000), s.signal("X6")]},
  G4: {wahl: {zugdeckung: true}, lauf: s => [(s.besetze("E4"), eingefahren(s, "A", "X6"), s.signal("X6")), s.raeume("E4"), s.signal("X6")]},
  C1: {wahl: {schluessel: true}, lauf: s => [s.schluessel("W1"), s.gt("WGT", "W1"), s.schluessel("W1")]},
  C2: {wahl: {schluessel: true}, lauf: s => [(s.gt("WGT", "W1"), s.schluessel("W1")), s.allein("W1"), s.schluessel("W1")]},
  C3: {wahl: {schluessel: true}, lauf: s => [(s.gt("WGT", "W1"), s.schluessel("W1")), s.gt("WSpT", "W1"), s.schluessel("W1")]},
  C4: {wahl: {schluessel: true}, lauf: s => [(s.gt("WGT", "W1"), s.allein("W1"), s.schluessel("W1")), s.allein("W1"), s.schluessel("W1")]},
};

/** Leuchtet der quadratische Festlegemelder am Signal? */
function ffmLeuchtet(s, id) {
  const f = s.el(id).feld;
  return /data-rolle="ffm"/.test(f.meta.svg || "") && s.w.festlegemelder(f);
}

test("Regelwerk: Aufbau stimmt – Zustände, Bedingungen, Seitenangaben, eindeutige Nummern", () => {
  const nummern = new Set();
  for (const m of Regelwerk.MASCHINEN) {
    assert.ok(m.start in m.zustaende, m.id);
    const erreicht = new Set([m.start]);
    for (let n = -1; n !== erreicht.size;) { n = erreicht.size; m.uebergaenge.forEach(x => erreicht.has(x.von) && erreicht.add(x.nach)); }
    assert.deepEqual(Object.keys(m.zustaende).filter(z => !erreicht.has(z)), [], `${m.id}: unerreichbare Zustände`);
    for (const x of m.uebergaenge) {
      assert.ok(!nummern.has(x.id), `${x.id} doppelt`);
      nummern.add(x.id);
      assert.ok(x.von in m.zustaende && x.nach in m.zustaende, `${x.id}: unbekannter Zustand`);
      assert.match(x.seite, /^\d+$/, `${x.id}: Seite`);
      for (const w of x.wenn) assert.ok(w.replace("!", "") in Regelwerk.BEDINGUNGEN, `${x.id}: Bedingung ${w}`);
    }
  }
  assert.equal(Regelwerk.schritt(Regelwerk.maschine("weiche"), "endlage", "WGT + WT", {frei: true}).id, "W1");
  assert.equal(Regelwerk.schritt(Regelwerk.maschine("weiche"), "endlage", "WGT + WT", {frei: true, gesperrt: true}).id, "W4");
  assert.equal(Regelwerk.schritt(Regelwerk.maschine("weiche"), "aufgefahren", "WGT + WT"), null);
});

test("Regelwerk: jeder Übergang hat einen Prüffall oder einen Grund, warum es ihn nicht gibt", () => {
  const ids = Regelwerk.alle().map(x => x.id);
  for (const x of Regelwerk.alle()) assert.ok(!!FALL[x.id] !== !!fehltWeil(x), `${x.id}: genau eins von Prüffall und Grund`);
  for (const id of [...Object.keys(FALL), ...Object.keys(ABWEICHUNGEN)]) assert.ok(ids.includes(id), `${id} gibt es im Regelwerk nicht`);
  for (const id of Object.keys(ABWEICHUNGEN)) assert.ok(FALL[id], `${id}: Abweichung ohne Prüffall`);
  for (const id of Object.keys(NICHT_NACHGEBILDET)) assert.ok(ids.includes(id) || Regelwerk.maschine(id), id);
});

for (const x of Regelwerk.alle()) {
  const fall = FALL[x.id], anders = ABWEICHUNGEN[x.id];
  if (!fall) continue;
  test(`${x.id} (Buch S. ${x.seite}) ${x.maschine}: ${x.ereignis} [${x.wenn.join(", ")}] → ${x.nach}${anders ? ` – bei uns: ${anders.ist}` : ""}`, () => {
    const s = stellwerk(fall.wahl), [von, , nach] = (fall.lauf || fall)(s);
    assert.equal(von, x.von, `Ausgangslage; ${s.protokoll.slice(-3).join(" | ")}`);
    if (anders && nach === x.nach) assert.fail(`Abweichung ${x.id} ist behoben – Eintrag in regelwerk-stand.js löschen`);
    assert.equal(nach, anders ? anders.ist : x.nach, s.protokoll.slice(-3).join(" | "));
  });
}

// ---------------------------------------------------------------- Zufällige Bedienung
const REGEL_WEICHEN = "Fahrt nur, wenn alle Weichen richtig liegen (S. 113)";
const REGEL_FLANKE = "Flankenschutz liegt richtig, solange das Signal Fahrt zeigt (S. 113)";
const REGEL_FREI = "Zugfahrt nur bei freiem Fahrweg (S. 113)";
const REGEL_BESETZT = "Besetzte Weiche läuft nur mit WHT (S. 79)";

/** Sicherungsregeln, die nach jeder Handlung gelten müssen. Sie geben zurück, was verletzt ist (Text) oder null. */
const REGELN = {
  "Fahrt nur mit festgelegter Fahrstraße (S. 113)": s => signaleAufFahrt(s).find(e => !strasseVon(s, e))?.id,
  [REGEL_WEICHEN]: s => signaleAufFahrt(s).flatMap(e => strasseVon(s, e)?.weg || [])
    .map(t => t.lage && !t.frei && s.w.felder.get(t.key).el).filter((el, i, a) => el)
    .find(el => el.lauf || !s.w.Z.fahrstrassen.some(fs => fs.weg.some(t => s.w.felder.get(t.key).el === el && t.lage === el.lage)))?.id,
  [REGEL_FREI]: s => signaleAufFahrt(s).filter(e => e.begriff !== "Sh1")
    .find(e => strasseVon(s, e)?.weg.some((t, i) => i && s.w.besetzt(t.key)))?.id,
  [REGEL_FLANKE]: s => signaleAufFahrt(s).flatMap(e => strasseVon(s, e)?.flanken || [])
    .find(f => !(f.nachlauf && f.e.lauf === f.lage) && (f.e.lauf || f.e.lage !== f.lage))?.e.id,
  "Durchrutschweg frei und verschlossen, solange das Signal Fahrt zeigt (S. 113)": s => signaleAufFahrt(s).filter(e => e.begriff !== "Sh1")
    .flatMap(e => s.w.Z.dwege.find(d => d.ziel === strasseVon(s, e)?.ziel)?.weg || [])
    .find(t => !t.frei && (s.w.besetzt(t.key) || (t.lage && s.w.felder.get(t.key).el.lage !== t.lage)))?.key,
  "Kein Element in zwei Fahrstraßen (S. 108)": s => {
    const da = new Map();
    for (const fs of s.w.Z.fahrstrassen) for (const t of fs.weg.slice(1, -1)) if (!t.frei) da.set(t.key, (da.get(t.key) || 0) + 1);
    return [...da].find(([, n]) => n > 1)?.[0];
  },
};
const signaleAufFahrt = s => Object.values(s.w.elemente).filter(e => /^(Hp1|Hp2|Sh1)$/.test(e.begriff || "") && !s.w.istSelbstblock(e) &&
  !s.w.Z.fahrstrassen.some(fs => fs.zwischen.some(t => !t.frei && s.w.felder.get(t.key).el === e)));
const strasseVon = (s, e) => s.w.Z.fahrstrassen.find(fs => fs.start === e.feld && fs.festgelegt);

/** 500 Läufe mit je 50 zufälligen Handlungen auf dem Plan mit diesen Zusätzen. */
function zufallslauf(wahl) {
  let samen = 60;
  const ziele = Object.keys(wahl).flatMap(k => Object.keys(ZUSATZ[k].elemente)).filter(id => /^[XZ]/.test(id));
  const zufall = n => { samen = (samen * 1103515245 + 12345) % 2147483648; return Math.floor(samen / 2147483648 * n); };
  const aus = liste => liste[zufall(liste.length)];
  const W = ["W1", "W2", "W3", "W4", "W5", "W6", "Gs1"], ZUG = ["N1", "P1", "F", "A", "N2", "P2", "N3", "P3", "Z1", "Z2", ...ziele];
  const RANGIER = ["N1", "P1", "N2", "P2", "N3", "P3", "Ls2", "Ls3", "Z1", "Z2", "Z3"];
  const verletzt = {};
  const merke = (regel, wo, tat) => { (verletzt[regel] ??= []).push(`${wo} nach ${tat}`); };
  let fahrstrassen = 0;
  for (let lauf = 0; lauf < 500; lauf++) {
    const s = stellwerk(wahl), belegt = new Set();
    for (let i = 0; i < 50; i++) {
      const vorher = Object.fromEntries(W.map(id => [id, {lauf: s.el(id).lauf, fest: s.el(id).verschlossen || s.el(id).flanke?.size, gesperrt: s.el(id).gesperrt, besetzt: s.w.besetzt(s.key(id))}]));
      const tat = aus(["zug", "zug", "zug", "rangier", "rangier", "WGT", "WGT", "WHT", "WSpT", "WESpT", "HaGT", "FRT", "FHT", "DHT", "DRGT", "zeit", "zeit", "zeit", "melder", "melder"]);
      let was = tat;
      if (tat === "zug") { const a = aus(ZUG), b = aus(ZUG); s.zug(a, b); was += ` ${a}→${b}`; }
      else if (tat === "rangier") { const a = aus(RANGIER), b = aus(RANGIER); s.rangier(a, b); was += ` ${a}→${b}`; }
      else if (tat === "zeit") s.uhr.vor(aus([200, 500, 1500, 6000]));
      else if (tat === "melder") { const k = aus(Object.keys(KANAL)); belegt.has(k) ? (belegt.delete(k), s.raeume(k)) : (belegt.add(k), s.besetze(k)); }
      else if (tat === "DRGT") s.vorwahl(aus(ZUG));
      else { const id = tat[0] === "W" ? aus(W) : aus(ZUG); s.gt(tat, id); was += ` ${id}`; }
      fahrstrassen += s.w.Z.fahrstrassen.length;
      for (const [regel, pruefe] of Object.entries(REGELN)) { const wo = pruefe(s); if (wo) merke(regel, wo, was); }
      for (const id of W) {
        const v = vorher[id];
        if (v.lauf || !s.el(id).lauf) continue;
        if (v.fest) merke("Verschlossene Weiche läuft nicht (S. 81)", id, was);
        if (v.gesperrt) merke("Gesperrte Weiche läuft nicht (S. 82)", id, was);
        if (v.besetzt && tat !== "WHT") merke(REGEL_BESETZT, id, was);
      }
    }
  }
  assert.ok(fahrstrassen > 2000, `zu wenig geprüft (${fahrstrassen})`);
  return verletzt;
}

const PLAENE = [{}, {durchrutschweg: true, ausfahrsperre: true, sperrsignal: true}, {zugdeckung: true, selbstblock: true, ueberdruecken: true},
                {schluessel: true, grundstellung: true, durchrutschweg: true}];
for (const wahl of PLAENE) {
  test(`Zufällige Bedienung und Besetzung, Plan ${Object.keys(wahl).join(" + ") || "Altdorf"}: keine Sicherungsregel ist je verletzt`, () => {
    const verletzt = Object.entries(zufallslauf(wahl)).map(([r, w]) => `${r}: ${w.length}×, z. B. ${w[0]}`);
    assert.deepEqual(verletzt, []);
  });
}

// ---------------------------------------------------------------- Was der Zufall selten trifft
test("Zwieschutzweiche: sie folgt der zweiten Fahrstraße, sobald die erste aufgelöst ist (S. 139)", () => {
  const zug = (y, weiche) => [{k: "signal-hp_O", id: `S${y}`}, {}, {}, {}, ...weiche, {k: "streckenende_O", id: `Z${y}`}].map((f, x) => ({k: "gleis_W-O", x, y, ...f}));
  const weiche = n => ({art: "weiche", name: `T${n}`, befehle: {gerade: [["mm", n, 1]], abzweig: [["mm", n, 0]]}});
  const s = stellwerk({}, {...DEMO, gleisabschnitte: {}, melder: {},
    felder: [...zug(1, [{k: "weiche_O-W-SW", id: "T1"}]), ...zug(3, [{}, {k: "weiche_O-W-NW", id: "T3"}]),
             {x: 2, y: 2, k: "gleis_W-O"}, {x: 3, y: 2, k: "weiche_W-O-NO", id: "T2"}, {x: 4, y: 2, k: "knick_W-SO"}],
    elemente: {S1: X("S1"), S3: X("S3"), Z1: {art: "ziel"}, Z3: {art: "ziel"}, T1: weiche(1), T2: weiche(2), T3: weiche(3)}});
  eingefahren(s, "S1", "Z1");
  assert.equal(s.el("T2").lage, "gerade", "schützt die obere Fahrstraße");
  eingefahren(s, "S3", "Z3");
  assert.deepEqual([s.signal("S1"), s.signal("S3"), s.el("T2").lage], ["fahrt", "fahrt", "gerade"], "der zweiten fehlt sie, ohne Mangel");
  s.gt("HaGT", "S1"); s.gt("FHT", "S1");
  assert.equal(s.el("T2").lauf, "abzweig");
  s.uhr.vor(3000);
  assert.deepEqual([s.signal("S3"), s.el("T2").lage, s.verschluss("T2")], ["fahrt", "abzweig", "verschlossen"]);
});

test("Ohne Gleisspannung läuft weder Weiche noch Fahrstraße; richtig liegende Weiche bleibt liegen", () => {
  const s = stellwerk();
  assert.ok(s.w.stelleWeiche(s.el("W1"), s.el("W1").lage));
  assert.equal(s.weiche("W1"), "endlage");
  s.w.taste({gt: "STOP"});
  assert.ok(!s.w.stelleWeiche(s.el("W1"), "abzweig"));
  s.zug();
  assert.equal(s.w.Z.fahrstrassen.length, 0);
});

test("Selbstblocksignal: HaGT hält es fest, noch einmal HaGT gibt es frei", () => {
  const s = stellwerk({selbstblock: true});
  s.gt("HaGT", "X20");
  s.besetze("S1"); s.raeume("S1");
  assert.equal(s.signal("X20"), "halt");
  s.gt("HaGT", "X20");
  assert.equal(s.signal("X20"), "fahrt");
});

test("Bahnübergang im Fahrweg: festgelegt, das Signal folgt erst nach dem Schließen (S. 223)", () => {
  const s = stellwerk({bahnuebergang: true});
  eingefahren(s);
  assert.deepEqual([s.strasse(), s.signal("A")], ["festgelegt", "halt"]);
  s.uhr.vor(5000);
  assert.equal(s.signal("A"), "fahrt");
});

// ---------------------------------------------------------------- Ablaufdiagramme
test("Ablaufdiagramme: jede Entscheidung des Stellwerks folgt dem Diagramm, und jeder Pfeil kommt vor", () => {
  const gesehen = new Set();
  for (const [id, spur] of SPUREN) {
    assert.equal(Entscheidungen.widerspruch(id, spur), null);
    for (const [k, w] of spur) if (k !== "ende") gesehen.add(`${k} ${w ? "ja" : "nein"}`);
  }
  assert.ok(SPUREN.length > 50000, `nur ${SPUREN.length} Abläufe`);
  const pfeile = Entscheidungen.ABLAEUFE.flatMap(a => Object.keys(a.knoten).flatMap(k => [`${k} ja`, `${k} nein`]));
  assert.deepEqual(pfeile.filter(p => !gesehen.has(p)), [], "nie durchlaufen");
});

test("Ablaufdiagramme: Aufbau stimmt – Ziele, Regeln, jeder Knoten und jedes Ende erreichbar", () => {
  const regeln = new Set(Regelwerk.alle().map(x => x.id));
  for (const a of Entscheidungen.ABLAEUFE) {
    const ziele = new Set([a.start]);
    for (const k of Object.values(a.knoten)) {
      for (const z of [k.ja, k.nein]) { assert.ok(z in a.knoten || z in a.enden, `${a.id}: ${z}`); ziele.add(z); }
      for (const r of k.regeln || []) assert.ok(regeln.has(r), r);
    }
    assert.deepEqual([...Object.keys(a.knoten), ...Object.keys(a.enden)].filter(z => !ziele.has(z)), [], a.id);
  }
});

test("Durchrutschwegmelder am Zielsignal: an nach dem Einlaufen, blinkt nach der Ankunft, aus nach dem Auflösen (S. 97, 116, 142)", () => {
  const neu = () => stellwerk({durchrutschweg: true}), dwm = (s, id = "P2") => s.w.durchrutschwegmelder(s.el(id).feld);
  const s = neu(), t = neu();
  assert.equal(dwm(s), null);
  s.zug();
  assert.equal(dwm(s), null, "noch nicht eingelaufen");
  s.einlaufen();
  assert.equal(dwm(s), "ruhe");
  assert.equal(dwm(s, "A"), null, "nur am Ziel, nicht am Start");
  assert.ok(ffmLeuchtet(s, "A") && !ffmLeuchtet(s, "P2"));
  t.w.uebernehme(JSON.parse(JSON.stringify(s.w.schnappschuss())));
  assert.equal(dwm(t), "ruhe", "das mitlesende Gerät zeigt dasselbe");
  s.fahre("E1", "E2", "E3", "E4");
  assert.equal(dwm(s), "blinkt");
  s.uhr.vor(61000);
  assert.equal(dwm(s), null);

  const h = neu();                                   // hilfsweise aufgelöst: der Durchrutschweg bleibt bis zur DHT
  eingefahren(h);
  h.gt("HaGT", "A"); h.gt("FHT", "A");
  assert.equal(dwm(h), "ruhe");
  h.gt("DHT", "P2");
  assert.equal(dwm(h), null);

  const r = neu();                                   // Rangierstraßen: weder Festlegung noch Durchrutschweg
  r.rangier(); r.einlaufen();
  assert.equal(r.strasse("rangier"), "eingestellt");
  assert.equal(ffmLeuchtet(r, "P2"), false);
  assert.ok([...r.w.felder.values()].every(f => !r.w.durchrutschwegmelder(f)));
});

test("Schnappschuss: Durchrutschweg und nicht festgelegte Fahrstraße kommen beim anderen Gerät genauso an", () => {
  const wahl = {durchrutschweg: true}, s = stellwerk(wahl), t = stellwerk(wahl);
  s.besetze("E3");
  eingefahren(s);
  assert.ok(t.w.uebernehme(JSON.parse(JSON.stringify(s.w.schnappschuss()))));
  assert.equal(t.strasse(), "eingelaufen");
  assert.equal(t.dweg(), "gesichert");
  assert.deepEqual(t.w.schnappschuss(), s.w.schnappschuss());
});
