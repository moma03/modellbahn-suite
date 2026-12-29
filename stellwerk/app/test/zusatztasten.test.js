"use strict";
// Zusatztasten (zusatztasten.js): Selbststellbetrieb, Sperren, Block, Kennlicht, Umfahrweg, Bahnübergang, Achszähler, Störmelder.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Stellwerk = require("../stellwerk.js");
const KACHELN = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "kacheln", "kacheln.json"), "utf8")).kacheln;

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
const f = (x, y, k, id, kante) => ({x, y, k, ...(id ? {id} : {}), ...(kante ? {kante} : {})});

/** Kleines Stellwerk; druck("SBET", "A", "Ls1:rt") drückt nacheinander, belege("1,0", true) meldet von Hand. */
function werk(felder, {elemente = {}, einstellungen = {}, mehr = {}, optionen = {}} = {}) {
  const uhr = testuhr(), fehler = [], aus = [];
  const plan = {raster: {spalten: 10, zeilen: 4}, elemente, felder, ...mehr};
  const w = Stellwerk.erzeuge(plan, KACHELN, {uhr, einstellungen: {durchrutschwegZeit: 0, ...einstellungen}, ausgabe: b => aus.push(b), gleismelder: false,
    log: (t, _r, art) => art === "fehler" && fehler.push(t), ...optionen});
  const druck = (...tasten) => tasten.forEach(t => {
    const [id, rolle] = t.split(":"), feld = [...w.felder.values()].find(q => q.id === id);
    w.taste(feld ? {feld: `${feld.x},${feld.y}`, rolle: rolle || (feld.meta.lagen ? "wt" : feld.meta.art === "bue" ? "buet" : feld.meta.gleistaste ? "glt" : "zt")} : {gt: id});
  });
  const belege = (key, an) => { if (w.Z.besetzt.has(key) !== an) w.besetztUmschalten(w.felder.get(key)); };
  return {w, uhr, fehler, aus, druck, belege, el: w.elemente, letzterFehler: () => fehler.at(-1) || ""};
}

// Gleis – A – W1 – N1 – Gleis – Ziel, Abzweig nach N2
const BAHNHOF = [f(0, 0, "gleis_W-O"), f(1, 0, "signal-hp-sh_O", "A"), f(2, 0, "weiche_W-O-SO", "W1"), f(3, 0, "gleis_W-O"), f(4, 0, "signal-hp-sh_O", "N1"),
  f(5, 0, "gleis_W-O"), f(6, 0, "streckenende_O", "Z1"), f(3, 1, "knick_O-NW"), f(4, 1, "signal-hp-sh_O", "N2"), f(5, 1, "gleis_W-O"), f(6, 1, "streckenende_O", "Z2")];

test("SBET: der Zug vor dem Signal stellt seine Zugstraße, einmal je Zug (S. 152–154)", () => {
  const s = werk(BAHNHOF);
  s.druck("SBET", "A");
  assert.equal(s.w.felder.get(s.el.A.sb.ziel).id, "N1", "ohne Vorgabe das gerade Ziel");
  assert.equal(s.w.Z.fahrstrassen.length, 0, "ohne Zug passiert nichts");
  s.belege("0,0", true);
  s.uhr.vor(2000);
  assert.equal(s.el.A.begriff, "Hp1");
  // Von Hand aufgelöst, der Zug steht noch da: nicht sofort wieder stellen
  s.druck("HaGT", "A", "FHT", "A");
  s.uhr.vor(2000);
  assert.equal(s.w.Z.fahrstrassen.length, 0);
  s.belege("0,0", false);
  s.belege("0,0", true);
  s.uhr.vor(2000);
  assert.equal(s.el.A.begriff, "Hp1", "der nächste Zug bekommt wieder eine");
  assert.deepEqual(s.fehler, []);
});

test("SBET: Ziel ist die Zugstraße, die liegt; ein zweiter Zug kommt nach dem ersten dran", () => {
  const s = werk(BAHNHOF);
  s.druck("A", "N2"); s.uhr.vor(2000);
  s.druck("SBET", "A");
  assert.equal(s.w.felder.get(s.el.A.sb.ziel).id, "N2");
  s.w.zugfahrt();
  s.belege("0,0", true);                                   // der nächste steht schon davor
  assert.equal(s.w.Z.fahrstrassen.length, 1);
  s.uhr.vor(12000);
  assert.deepEqual(s.w.Z.fahrstrassen.map(fs => [!!fs.zug, fs.festgelegt]), [[false, true]], "die zweite Zugstraße, noch ohne Zug");
  assert.equal(s.el.A.begriff, "Hp2");
});

test("SB-Störmelder: der Weg ist noch besetzt, danach stellt es von selbst", () => {
  const s = werk(BAHNHOF);
  s.druck("SBET", "A");
  s.belege("3,0", true);
  s.belege("0,0", true);
  s.uhr.vor(2000);
  assert.deepEqual([s.w.Z.fahrstrassen.length, s.el.A.sb.stoert], [0, true]);
  s.belege("3,0", false);
  s.uhr.vor(2000);
  assert.deepEqual([s.el.A.begriff, s.el.A.sb.stoert], ["Hp1", false]);
});

test("SBET am Ausfahrsignal: die Einfahrt stößt die Ausfahrt an (S. 154)", () => {
  const s = werk(BAHNHOF);
  s.druck("SBET", "N1");
  s.druck("A", "N1"); s.uhr.vor(4000);
  assert.deepEqual([s.el.A.begriff, s.el.N1.begriff], ["Hp1", "Hp1"]);
  s.druck("SBRT", "N1");
  assert.equal(s.el.N1.sb, null);
  assert.equal(s.el.N1.begriff, "Hp1", "die Zugstraße bleibt");
});

test("Selbststellbetrieb stellt nichts bei gestörtem Melder, ohne Gleisspannung und an Sperrsignalen", () => {
  const plan = BAHNHOF.map(x => x.x === 0 ? {...x, kante: "K1"} : x);
  const s = werk(plan, {mehr: {gleisabschnitte: {"k:K1": {name: "vorn", melder: ["C0:00:00:00:00:01/1"]}}}, optionen: {gleismelder: true}});
  s.druck("SBET", "A");
  s.w.extern({typ: "melder", adresse: "C0:00:00:00:00:01", kanal: 1, belegt: null});
  s.uhr.vor(2000);
  assert.equal(s.w.Z.fahrstrassen.length, 0, "unbekannt ist kein Zug");
  s.w.extern({typ: "gleisspannung", ein: false});
  s.w.extern({typ: "melder", adresse: "C0:00:00:00:00:01", kanal: 1, belegt: true});
  s.uhr.vor(2000);
  assert.equal(s.w.Z.fahrstrassen.length, 0, "ohne Gleisspannung nicht");
  const r = werk([f(0, 0, "signal-ls_O", "Ls1"), f(1, 0, "prellbock-ziel_O", "Z1")]);
  r.druck("SBET", "Ls1:rt");
  assert.match(r.letzterFehler(), /nur an Hauptsignalen/);
});

test("LsSpT: gesperrtes Signal ist weder Start noch liegt es im Weg", () => {
  const s = werk([f(0, 0, "signal-ls_O", "Ls1"), f(1, 0, "gleis_W-O"), f(2, 0, "signal-ls_O", "Ls2"), f(3, 0, "gleis_W-O"), f(4, 0, "prellbock-ziel_O", "Z1")]);
  s.druck("LsSpT", "Ls2:rt", "Ls2:rt", "Z1");
  assert.match(s.letzterFehler(), /Ls2 ist gesperrt/);
  s.druck("Ls1:rt", "Z1");
  assert.match(s.letzterFehler(), /Ls2 ist gesperrt/);
  s.druck("LsESpT", "Ls2:rt", "Ls1:rt", "Z1"); s.uhr.vor(2000);
  assert.equal(s.el.Ls1.begriff, "Sh1");
  s.druck("LsSpT", "Ls1:rt");
  assert.match(s.letzterFehler(), /zeigt noch Fahrt/);
  assert.ok(!s.el.Ls1.signalSperre);
});

test("FSpT: keine neue Fahrstraße ab und bis zur gesperrten Taste", () => {
  const s = werk(BAHNHOF);
  s.druck("FSpT", "N1", "A", "N1");
  assert.match(s.letzterFehler(), /gesperrt \(FESpT/);
  assert.equal(s.w.ziele("1,0").find(z => z.key === "4,0").frei, false, "auch nicht für die Automatik");
  s.druck("A", "N2"); s.uhr.vor(2000);
  assert.equal(s.el.A.begriff, "Hp2", "Gleis 2 geht weiter");
  s.druck("FESpT", "N1");
  assert.equal(s.el.N1.strassenSperre, false);
});

test("UFGT: über den Weg, wie die Weichen liegen, nur einmal und nur 5 Sekunden (S. 135)", () => {
  // zwei Wege von A nach N1: gerade, oder unten herum
  const plan = [f(0, 0, "signal-hp_O", "A"), f(1, 0, "weiche_W-O-SO", "W1"), f(2, 0, "gleis_W-O"), f(3, 0, "gleis_W-O"), f(4, 0, "weiche_O-W-SW", "W2"), f(5, 0, "signal-hp_O", "N1"),
    f(2, 1, "knick_O-NW"), f(3, 1, "knick_W-NO")];
  const s = werk(plan), weg = () => s.w.Z.fahrstrassen[0].weg.map(x => x.key);
  s.druck("WGT", "W1"); s.uhr.vor(2000);
  s.druck("UFGT", "A", "N1"); s.uhr.vor(3000);
  assert.ok(weg().includes("2,1"), "unten herum");
  assert.equal(s.el.W2.lage, "abzweig", "die stumpf befahrene Weiche läuft mit");
  assert.equal(s.el.A.begriff, "Hp2");
  assert.deepEqual(s.fehler, []);
  const t = werk(plan);
  t.druck("UFGT"); t.uhr.vor(5100);
  t.druck("A", "N1"); t.uhr.vor(3000);
  assert.ok(t.w.Z.fahrstrassen[0].weg.some(x => x.key === "2,0"), "zu spät: Regelweg");
  const u = werk(BAHNHOF);
  u.druck("UFGT", "A", "N2");
  assert.match(u.letzterFehler(), /Umfahrweg mit WGT vorbereiten/);
});

test("FfrT: in ein Gleis ohne Fahrleitung nur mit Freigabe (S. 179)", () => {
  const s = werk(BAHNHOF, {elemente: {N2: {ohneFahrleitung: true}}});
  s.druck("A", "N2");
  assert.match(s.letzterFehler(), /keine Fahrleitung/);
  s.druck("FfrT", "A", "N2"); s.uhr.vor(2000);
  assert.equal(s.el.A.begriff, "Hp2");
});

test("SGT, BlSpT, BlGrT: Selbstblock- und Zugdeckungssignal", () => {
  const s = werk([f(0, 0, "gleis_W-O"), f(1, 0, "signal-sb_O", "S1"), f(2, 0, "gleis_W-O"), f(3, 0, "signal-hp_O", "A"), f(4, 0, "gleis_W-O"), f(5, 0, "streckenende_O", "Z1")]);
  s.druck("BlSpT", "S1");
  assert.equal(s.el.S1.begriff, "Hp0");
  s.druck("BlSpT", "S1");
  assert.equal(s.el.S1.begriff, "Hp0", "zweimal sperren bleibt gesperrt");
  s.druck("BlESpT", "S1");
  assert.equal(s.el.S1.begriff, "Hp1");
  s.druck("HaGT", "S1", "SGT", "S1");
  assert.equal(s.el.S1.begriff, "Hp1");
  s.druck("A", "Z1"); s.uhr.vor(2000);
  s.belege("2,0", true); s.belege("2,0", false);
  assert.equal(s.el.S1.begriff, "Hp0", "das nächste Signal zeigte noch nicht Halt");
  s.druck("BlGrT", "S1");
  assert.equal(s.el.S1.begriff, "Hp1");
  s.druck("SGT", "A");
  assert.match(s.letzterFehler(), /Fahrstraße/);
  const z = werk([f(0, 0, "gleis_W-O"), f(1, 0, "signal-zds", "Zd1"), f(2, 0, "gleis_W-O")]);
  z.druck("HaGT", "Zd1", "SGT", "Zd1");
  assert.equal(z.el.Zd1.begriff, "Kl");
});

test("KeGT und FfGT", () => {
  const s = werk([f(0, 0, "signal-ls-kl_O", "Ls1"), f(1, 0, "gleis_W-O"), f(2, 0, "prellbock-ziel_O", "Z1")]);
  s.druck("KeGT", "Ls1:rt");
  assert.equal(s.el.Ls1.begriff, "Kl");
  s.druck("Ls1:rt", "Z1"); s.uhr.vor(2000);
  assert.equal(s.el.Ls1.begriff, "Sh1", "eine Rangierstraße schaltet es wieder ein");
  s.druck("KeGT", "Ls1:rt");
  assert.match(s.letzterFehler(), /nur bei Halt/);
  const b = werk(BAHNHOF, {elemente: {A: {begriffe: {Hp0: [["mm", 1, 0]], Zs8: [["mm", 2, 1]]}}}});
  b.druck("FfGT", "A");
  assert.ok(b.el.A.ersatzBis > 0);
  assert.deepEqual(b.aus.at(-1), {typ: "zubehoer", protokoll: "mm", adresse: 2, stellung: 1});
  b.uhr.vor(91000);
  assert.equal(b.aus.at(-1).adresse, 1, "erlischt auf Halt");
});

test("Bahnübergang: ET, DET, DELT und HAT; unter einer Fahrstraße öffnet ihn niemand", () => {
  const s = werk([f(0, 0, "signal-hp_O", "A"), f(1, 0, "bue_W-O", "B1"), f(2, 0, "gleis_W-O"), f(3, 0, "streckenende_O", "Z1"), f(4, 0, "gt_HAT")], {elemente: {B1: {adresse: ["mm", 9]}}});
  s.druck("ET", "B1");
  assert.equal(s.el.B1.geschlossen, true);
  assert.deepEqual(s.aus.at(-1), {typ: "zubehoer", protokoll: "mm", adresse: 9, stellung: 1});
  s.druck("HAT", "B1");
  assert.deepEqual([s.el.B1.geschlossen, s.w.Z.zaehler.HAT], [false, 1]);
  s.druck("A", "Z1"); s.uhr.vor(1000);
  s.druck("HAT", "B1");
  assert.match(s.letzterFehler(), /Fahrstraße führt darüber/);
  assert.deepEqual([s.el.B1.geschlossen, s.w.Z.zaehler.HAT], [true, 1]);
  s.druck("DET", "B1", "HaGT", "A", "FHT", "A");
  assert.equal(s.el.B1.geschlossen, true, "dauernd geschlossen bleibt zu");
  s.druck("HAT", "B1");
  assert.match(s.letzterFehler(), /DELT/);
  s.druck("DELT", "B1");
  assert.equal(s.el.B1.geschlossen, false);
});

test("AzGrT: löscht nur von Hand gesetzte Besetzung, nie einen Melder (S. 80)", () => {
  const plan = [f(0, 0, "gleis_W-O"), f(1, 0, "gleistaste_W-O", "G1", "K1"), f(2, 0, "gleis_W-O"), f(3, 0, "signal-hp_O", "A"), f(4, 0, "gleis_W-O")];
  const s = werk(plan);
  for (const k of ["0,0", "2,0", "4,0"]) s.belege(k, true);
  s.druck("AzGrT", "G1");
  assert.deepEqual([...s.w.Z.besetzt], ["4,0"], "nur bis zum Signal");
  s.druck("AzGrT", "G1");
  assert.match(s.letzterFehler(), /schon frei/);
  const m = werk(plan, {mehr: {gleisabschnitte: {"k:K1": {melder: ["C0:00:00:00:00:01/1"]}}}, optionen: {gleismelder: true}});
  for (const belegt of [true, null]) {
    m.w.extern({typ: "melder", adresse: "C0:00:00:00:00:01", kanal: 1, belegt});
    m.druck("AzGrT", "G1");
    assert.match(m.letzterFehler(), /Gleismelder/);
  }
});

test("Störmelder, Helligkeit und der Schnappschuss", () => {
  const s = werk(BAHNHOF);
  s.druck("A", "N1"); s.uhr.vor(2000);
  s.belege("3,0", true);
  assert.deepEqual(s.w.Z.stoerung, {W: false, S: true}, "Haltfall ruft die Hupe");
  s.druck("NaT", "Hs2", "SBET", "N1", "FSpT", "Z2");
  const g = werk(BAHNHOF);
  g.w.uebernehme(JSON.parse(JSON.stringify(s.w.schnappschuss())));
  assert.deepEqual([g.w.Z.stoerung, g.w.Z.nacht, g.w.Z.helligkeit], [{W: false, S: true}, true, 2]);
  assert.deepEqual([g.el.N1.sb.ziel, g.el.Z2.strassenSperre], ["6,0", true]);
  s.druck("HUT");
  assert.equal(s.w.Z.stoerung.S, false);
  assert.equal(s.el.A.begriff, "Hp0", "quittieren stellt nichts");
});

test("Statuszeile: nennt zu jeder gewählten Taste die richtige nächste", () => {
  const s = werk(BAHNHOF), naechste = (...t) => { s.druck(...t); return s.w.naechsteTaste(); };
  assert.equal(naechste(), null);
  assert.equal(naechste("SGT"), "Starttaste am Signal");
  assert.equal(naechste("FSpT"), "Starttaste am Signal oder Zieltaste");
  assert.equal(naechste("ET"), "Taste am Bahnübergang");
  assert.equal(naechste("UFGT"), "Starttaste");
  assert.equal(naechste("A"), "Zieltaste", "nach UFGT ist A der Start");
  assert.equal(naechste("N1"), null);
  assert.equal(naechste("W1"), "Gruppentaste");
});

// ---------------------------------------------------------------- Abgleich mit dem Fachbuch: Signal wartet, Erlaubnis, Vorsignal, Zs 1
const GL = "gleis_W-O", HP = {Hp0: [["mm", 21, 0]], Hp1: [["mm", 21, 1]], Zs1: [["mm", 22, 1]]};
const strasse = (s, a, z) => { s.druck(a, z); s.uhr.vor(1000); };

test("Bahnübergang: Das Signal bleibt auf Halt, bis er geschlossen ist (S. 223)", () => {
  const plan = [f(0, 0, "signal-hp_O", "A"), f(1, 0, "bue_W-O", "B1"), f(2, 0, GL), f(3, 0, "streckenende_O", "Z1")];
  const s = werk(plan);
  strasse(s, "A", "Z1");
  assert.deepEqual([s.el.B1.schliesst, s.el.A.festgelegt, s.el.A.begriff], [true, true, "Hp0"]);
  s.uhr.vor(5000);
  assert.deepEqual([s.el.B1.schliesst, s.el.A.begriff], [false, "Hp1"]);
  // schon vorher geschlossen: kein Warten
  const zu = werk(plan);
  zu.druck("ET", "B1"); zu.uhr.vor(6000);
  strasse(zu, "A", "Z1");
  assert.equal(zu.el.A.begriff, "Hp1");
  // HaGT während des Wartens: das Signal kommt danach nicht mehr von selbst
  const halt = werk(plan);
  strasse(halt, "A", "Z1");
  halt.druck("HaGT", "A"); halt.uhr.vor(9000);
  assert.equal(halt.el.A.begriff, "Hp0");
  strasse(halt, "A", "Z1");
  assert.equal(halt.el.A.begriff, "Hp1", "Wiederholen stellt es auf Fahrt");
  // der Zug kommt zu früh, oder die Fahrstraße wird zurückgenommen
  const besetzt = werk(plan);
  strasse(besetzt, "A", "Z1");
  besetzt.w.besetztUmschalten(besetzt.w.felder.get("2,0")); besetzt.uhr.vor(9000);
  assert.equal(besetzt.el.A.begriff, "Hp0");
  const weg = werk(plan);
  strasse(weg, "A", "Z1");
  weg.druck("FHT", "A"); weg.uhr.vor(9000);
  assert.deepEqual([weg.el.A.begriff, weg.el.B1.geschlossen, weg.el.B1.schliesst], ["Hp0", false, false]);
});

test("Zs 1 endet, sobald das Signal selbst Fahrt zeigt – sein Ablauf stellt es nicht auf Halt", () => {
  const s = werk([f(0, 0, "signal-hp_O", "A"), f(1, 0, GL), f(2, 0, "streckenende_O", "Z1")], {elemente: {A: {begriffe: HP}}});
  s.druck("ErsGT", "A");
  strasse(s, "A", "Z1");
  assert.deepEqual([s.el.A.begriff, s.el.A.ersatzBis], ["Hp1", 0]);
  const vorher = s.aus.length;
  s.uhr.vor(200000);
  assert.equal(s.aus.length, vorher, "nach Ablauf der Zeit geht kein Befehl mehr hinaus");
});

test("Erlaubnis: abgegeben gibt es keine Ausfahrt, mit Zugstraße oder besetzter Strecke wechselt sie nicht (S. 186)", () => {
  for (const plan of [
    [f(0, 0, "signal-hp_O", "A"), f(1, 0, GL), f(2, 0, "erlaubnis_W-O", "E1"), f(3, 0, GL), f(4, 0, "streckenende_O", "Z1")],
    [f(0, 0, "signal-hp_O", "A"), f(1, 0, GL), f(2, 0, "zieltaste_W-O", "Z1"), f(3, 0, "erlaubnis-aspm_W-O", "E1"), f(4, 0, GL)]]) {
    const s = werk(plan);
    const gib = () => { s.w.taste({gt: "EaGT"}); s.w.taste({feld: `${s.el.E1.feld.x},0`, rolle: "eat"}); };
    gib();
    assert.equal(s.el.E1.erlaubnis, "abgegeben");
    strasse(s, "A", "Z1");
    assert.match(s.letzterFehler(), /an den Nachbarn abgegeben/);
    assert.equal(s.w.Z.fahrstrassen.length, 0);
    gib();
    strasse(s, "A", "Z1");
    assert.equal(s.el.A.begriff, "Hp1");
    gib();
    assert.match(s.letzterFehler(), /Zugstraße .* führt in dieses Gleis/);
    s.druck("HaGT", "A", "FHT", "A");
    s.w.besetztUmschalten(s.w.felder.get("4,0"));
    gib();
    assert.match(s.letzterFehler(), /besetzt/);
    assert.equal(s.el.E1.erlaubnis, "hier");
  }
  // in Gegenrichtung (Einfahrt) braucht man sie nicht
  const ein = werk([f(0, 0, "streckenende_W", "Z1"), f(1, 0, GL), f(2, 0, "erlaubnis_O-W", "E1"), f(3, 0, GL), f(4, 0, "signal-hp_O", "N")]);
  ein.w.taste({gt: "EaGT"}); ein.w.taste({feld: "2,0", rolle: "eat"});
  assert.equal(ein.el.E1.erlaubnis, "abgegeben");
});

test("Vorsignal am Mast kündigt das nächste Hauptsignal hinter der Zieltaste an", () => {
  const s = werk([f(0, 0, "signal-hp-vr_O", "A"), f(1, 0, GL), f(2, 0, "zieltaste_W-O", "Z1"), f(3, 0, GL), f(4, 0, "signal-sb_O", "S1"), f(5, 0, GL)]);
  strasse(s, "A", "Z1");
  assert.deepEqual([s.el.A.begriff, s.el.S1.begriff, s.el.A.vr], ["Hp1", "Hp1", "Vr1"]);
  s.druck("BlSpT", "S1");
  assert.deepEqual([s.el.S1.begriff, s.el.A.vr], ["Hp0", "Vr0"]);
  s.druck("HaGT", "A");
  assert.equal(s.el.A.vr, null, "dunkel bei Halt");
});

test("Kurzeinfahrt bis zum Zugdeckungssignal: Hp 2 mit Zs 3 (S. 171)", () => {
  const s = werk([f(0, 0, "signal-hp_O", "A"), f(1, 0, "anzeiger-zs3_O"), f(2, 0, GL), f(3, 0, "signal-zds", "D"), f(4, 0, GL), f(5, 0, "signal-hp_O", "N")]);
  strasse(s, "A", "D");
  assert.deepEqual([s.el.A.begriff, s.w.anzeigerAn(s.w.felder.get("1,0"))], ["Hp2", true]);
  const lang = werk([f(0, 0, "signal-hp_O", "A"), f(1, 0, "anzeiger-zs3_O"), f(2, 0, GL), f(3, 0, "signal-zds", "D"), f(4, 0, GL), f(5, 0, "signal-hp_O", "N")]);
  strasse(lang, "A", "N");
  assert.deepEqual([lang.el.A.begriff, lang.w.anzeigerAn(lang.w.felder.get("1,0"))], ["Hp1", false]);
});
