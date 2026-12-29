#!/usr/bin/env node
/* Stellwerk-Dienst – die Stellwerkslogik als Kindprozess des Servers (am Pi: dienst/stellwerk/stellwerk_prozess.py).
 *
 * JSON-Zeilen auf stdin und stdout, node ≥ 18, keine Pakete. Der Server hält den Prozess am Leben und schickt ihm
 * alles, was von außen kommt; was der Prozess ausgibt, geht an die Anlage (befehl) und an die Tablets (zustand).
 *
 *  Ein  {typ:"plan", spurplan, einstellungen?}   Instanz neu aufbauen (Editor-Datei oder reiner Spurplan)
 *       {typ:"taste", gt} | {typ:"taste", feld, rolle}
 *       {typ:"extern", m}                        Meldung der Anlage: zubehoer, gleisspannung, melder
 *       {typ:"stand", s}                         bekannter Zustand beim Verbinden
 *       {typ:"einstellungen", e}   {typ:"komfort", an}   {typ:"besetzt", feld}   {typ:"anlage", bereit, grund, stop?}   {typ:"abgelehnt", b, bekannt}
 *       {typ:"grundstellung"}      {typ:"zugfahrt"}      {typ:"schnappschuss"}      {typ:"leer"}   (kein Plan, Instanz verwerfen)
 *  Aus  {typ:"befehl", b}                        Stellbefehl im Gateway-Protokoll v1 ({typ:"zubehoer", …} / gleisspannung)
 *       {typ:"log", text, art}                   Zeile fürs Protokoll (art "fehler" oder fehlt)
 *       {typ:"zustand", snap}                    Schnappschuss, gebündelt: höchstens alle 50 ms nach einer Änderung
 *       {typ:"fehler", text}                     schlechte Eingabe oder Ausnahme – der Prozess läuft weiter
 *       {typ:"bereit"}                           einmal beim Start
 *
 * Die Kacheln liest der Dienst aus ../kacheln.js (neben dem Ordner app/, auch im Docker-Image). */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const Stellwerk = require("./stellwerk.js");

const BUENDELN_MS = 50;

function kachelnLesen() {
  const quelle = fs.readFileSync(path.join(__dirname, "..", "kacheln.js"), "utf8");
  return new Function(`${quelle}\n;return KACHELN;`)();
}

const raus = obj => process.stdout.write(JSON.stringify(obj) + "\n");
const fehler = text => raus({typ: "fehler", text: String(text)});

/** Uhr, deren Zeitgeber sich alle auf einmal abbrechen lassen – beim Neuaufbau darf die alte Instanz nichts mehr tun. */
function neueUhr() {
  const offen = new Set();
  return {
    jetzt: () => Date.now(),
    setTimeout(f, ms) {
      const t = setTimeout(() => { offen.delete(t); f(); }, ms);
      offen.add(t);
      return t;
    },
    clearTimeout(t) { clearTimeout(t); offen.delete(t); },
    abbrechen() { for (const t of offen) clearTimeout(t); offen.clear(); },
  };
}

let kacheln = null;
let inst = null;            // {w, uhr}
let einstellungen = {};
let schnappTimer = null;

function geaendert() {
  if (schnappTimer || !inst) return;
  schnappTimer = setTimeout(() => { schnappTimer = null; zustandSenden(); }, BUENDELN_MS);
}

// nr steigt über Neustarts und neue Pläne hinweg (Millisekunden beim Start als Anfang): wer zuletzt nr 5 sah, hält nr 3 für veraltet
let schnappNr = Date.now();

function zustandSenden() {
  if (!inst) return;
  raus({typ: "zustand", snap: {...inst.w.schnappschuss(), nr: ++schnappNr}});
}

function planLaden(m) {
  if (!m.spurplan || typeof m.spurplan !== "object") throw new Error("plan: spurplan fehlt");
  const plan = m.spurplan.spurplan || m.spurplan;      // Editor-Datei oder reiner Spurplan
  if (!plan.raster || !Array.isArray(plan.felder)) throw new Error("plan: kein Spurplan (raster/felder fehlen)");
  if (m.einstellungen && typeof m.einstellungen === "object") einstellungen = m.einstellungen;
  if (inst) inst.uhr.abbrechen();
  kacheln ??= kachelnLesen();
  const uhr = neueUhr();
  const neu = {uhr, w: null};
  inst = null;
  neu.w = Stellwerk.erzeuge(plan, kacheln, {
    uhr, einstellungen, gleismelder: true,
    log: (text, _rahmen, art) => { if (inst === neu || !inst) raus({typ: "log", text, ...(art ? {art} : {})}); },
    ausgabe: b => { if (inst === neu) raus({typ: "befehl", b}); },
    geaendert: () => { if (inst === neu) geaendert(); },
    status: () => { if (inst === neu) geaendert(); },
  });
  inst = neu;
  raus({typ: "log", text: `Stellwerk geladen: ${plan.name || "ohne Namen"}`});
  zustandSenden();
}

const BEFEHLE = {
  plan: planLaden,
  taste: m => {
    if (m.gt) return inst.w.taste({gt: String(m.gt)});
    if (typeof m.feld === "string" && typeof m.rolle === "string") return inst.w.taste({feld: m.feld, rolle: m.rolle});
    throw new Error("taste: gt oder feld und rolle fehlen");
  },
  extern: m => { if (!m.m || typeof m.m !== "object") throw new Error("extern: m fehlt"); inst.w.extern(m.m); },
  stand: m => { if (!m.s || typeof m.s !== "object") throw new Error("stand: s fehlt"); inst.w.stand(m.s); },
  einstellungen: m => {
    if (!m.e || typeof m.e !== "object") throw new Error("einstellungen: e fehlt");
    einstellungen = m.e;
    inst.w.setzeEinstellungen(m.e);
  },
  komfort: m => inst.w.setzeKomfort(!!m.an),
  besetzt: m => {
    const f = inst.w.felder.get(m.feld);
    if (!f) throw new Error(`besetzt: Feld ${m.feld} gibt es nicht`);
    inst.w.besetztUmschalten(f);
  },
  anlage: m => inst.w.setzeAnlage(!!m.bereit, m.grund || "", !!m.stop),
  abgelehnt: m => inst.w.abgelehnt(m.b, m.bekannt),
  grundstellung: () => inst.w.grundstellung(),
  zugfahrt: () => inst.w.zugfahrt(),
  schnappschuss: () => zustandSenden(),
  leer: () => {                                          // kein Spurplan (mehr): das Stellwerk ruht
    if (inst) inst.uhr.abbrechen();
    inst = null;
    raus({typ: "zustand", snap: null});
  },
};

const STILL = new Set(["extern", "stand", "anlage", "einstellungen", "abgelehnt"]);

function zeile(text) {
  if (!text.trim()) return;
  let m;
  try { m = JSON.parse(text); } catch (e) { return fehler(`kein JSON: ${e.message}`); }
  if (!m || typeof m !== "object") return fehler("ein Objekt erwartet");
  const f = Object.hasOwn(BEFEHLE, m.typ) ? BEFEHLE[m.typ] : null;
  if (!f) return fehler(`unbekannter Typ: ${String(m.typ).slice(0, 40)}`);
  if (!inst && m.typ !== "plan" && m.typ !== "leer") {       // ohne Plan ruht das Stellwerk; Meldungen der Anlage sind dann kein Fehler
    return STILL.has(m.typ) ? undefined : fehler(`${m.typ}: noch kein Plan geladen`);
  }
  try { f(m); } catch (e) { fehler(`${m.typ}: ${e.message}`); }
}

process.on("uncaughtException", e => fehler(`Ausnahme: ${e.stack || e}`));
process.stdout.on("error", () => process.exit(0));      // der Server ist weg
const lesen = readline.createInterface({input: process.stdin, crlfDelay: Infinity});
lesen.on("line", zeile);
lesen.on("close", () => process.exit(0));
raus({typ: "bereit"});
