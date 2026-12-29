/* Stellwerk – Stelltisch-Editor: Topologie → Schnitte → Platzieren → Luftlinien → Router.
 * Wie in KiCad vom Schaltplan zur Platine. Braucht rahmen.js, kern.js, topologie.js, planer.js, plan-abgleich.js,
 * stelltisch.js, anlernen.js, KACHELN und BEISPIEL. „Melder anlernen“ legt Gleisabschnitte fest und ordnet ihnen die Gleismelder zu. */
"use strict";

(() => {
  const {FB, FH, ANKERPUNKT, sl, esc} = Kern;
  const SPIEGEL_X = {W: "O", O: "W", NW: "NO", NO: "NW", SW: "SO", SO: "SW", N: "N", S: "S"};
  const $ = id => document.getElementById(id);
  const SPEICHER = "stellwerk-editor";
  const ABSTAND = 26;               // mm zwischen Tisch und Ablage
  const CHIP = {b: 36, h: 13};

  const TYPNAME = {weiche: "Weiche", dreiweg: "Dreiwegweiche", dkw: "DKW", ekw: "EKW", kreuzung: "Kreuzung",
                   signal: "Signal", prellbock: "Prellbock", ende: "Gleisende", anschluss: "Streckenanschluss"};
  /** Gruppentasten, die der Stelltisch bedient – die übrigen Felder sind Vorbild-Optik. */
  const GT_MIT_FUNKTION = new Set(["gt_WGT", "gt_WHT", "gt_WSpT-WESpT", "gt_SGT-HaGT", "gt_ErsGT", "gt_ZGT-FRT", "gt_FHT",
                                   "gt_LM", "gt_STOP-GO", "gt_EaGT", "gt_DRGT-ZfLT", "gt_DHT", "gt_EAZ", "gt_GAZ",
    "gt_WUT", "gt_WL-WUT", "gt_FTUe", "gt_HUT", "gt_LsSpT-LsESpT", "gt_KeGT", "gt_FfGT", "gt_UFGT-MGT", "gt_FfrT", "gt_FSpT-SpUT-FESpT", "gt_SBET", "gt_SBRT", "gt_SB-Stoer",
    "gt_AzGrT", "gt_ET", "gt_DET-DELT", "gt_HAT", "gt_BlSpT-BlESpT", "gt_BlGrT", "gt_StT", "gt_Tag-Nacht", "gt_Helligkeit"]);
  /** Bahnsteig: Hälften eines Feldes – oben/unten am waagerechten, links/rechts am senkrechten Gleis. */
  const BAHNSTEIG_OPTIONEN = `<option value="oben">obere Hälfte</option><option value="unten">untere Hälfte</option>` +
    `<option value="beide">beide Hälften</option><option value="links">linke Hälfte (senkrechtes Gleis)</option>` +
    `<option value="rechts">rechte Hälfte (senkrechtes Gleis)</option>`;
  /** Standardreihe unter dem Spurplan: Blöcke links, Stromversorgung rechts außen (wie im Vorbild). */
  const TASTENREIHE = {links: [["gt_WGT", "gt_WHT", "gt_WSpT-WESpT", "gt_leer-blau"], ["gt_SGT-HaGT", "gt_ErsGT", "gt_leer-rot"],
                               ["gt_ZGT-FRT", "gt_FHT", "gt_leer-gruen"]],
                       rechts: ["gt_LM", "gt_STOP-GO", "gt_leer-dunkelgrau"]};
  const GRUND = {unplatziert: "ein Ende liegt noch in der Ablage",
                 "kein-weg": "kein freier Weg – Platz schaffen, Knoten verschieben oder Raster vergrößern"};

  const Z = leererZustand();
  let A = {topo: null, orient: null, varianten: {}, wege: {}, offen: {}};   // abgeleitet, nicht gespeichert
  let ziehen = null, vorschau = null, rahmenGeplant = false, letzterKlick = null;
  let piDa = false;                 // vom Stelltisch-Server geladen: Speichern auf dem Pi und Testknöpfe
  let modus = "bauen";              // "bauen" | "adressen" | "melder" | "probe"
  let malWerkzeug = null;           // Malmodus: Tippen/Wischen setzt Farbe, Bahnsteig oder Kunstbau auf jedes Feld
  let letztesWerkzeug = "farbe:gelb";
  let mehrfachModus = false;        // Tippen nimmt Felder zur Auswahl dazu oder heraus (wie Umschalt)
  let piGleisplan = null;           // api/info.gleisplan: {name, stand, …} oder null
  let planBytes = null, planDatei = null;   // zuletzt importierter Gleisplan (.omrp-Bytes, Dateiname) – für „Gleisplan mit Adressen“ ohne Pi
  let schreibtGleisplan = false;    // eigener Schreibvorgang läuft: sein SSE-Ereignis ist kein „neuer Gleisplan von außen“
  let piAnlage = null;              // Kennung der Anlage, die auf dem Pi geladen ist
  let fremdeAnlage = false;         // der Stand auf diesem Gerät gehört zu einer anderen Anlage als der geladenen
  const ANLAGE_MERK = "stellwerk-editor-anlage";   // zu welcher Anlage der Stand im Browser gehört
  let spaeterStand = null;          // Stand, für den „Später“ gedrückt wurde
  let bericht = null;               // Ergebnis der letzten Übernahme eines geänderten Gleisplans
  let punkte = [];                  // Prüfung
  const geoeffnet = new Set();      // aufgeklappte <details> im Seitenfeld, nach Schlüssel
  /** Melder anlernen: an, letzte Nachricht, offene Frage, Melderquelle des Servers, gewählte Auswahl. */
  const L = {an: false, nachricht: null, frage: null, quelle: null, auswahl: null, zusaetzlich: false};

  function leererZustand() {
    return {version: 1, name: "Spurplan", basis: null, schnitte: [], platz: {}, ablage: {}, wahlKachel: {},
            signaltyp: {}, namen: {}, adressen: {}, protokolle: {}, decoderTyp: {}, standardProtokoll: "mm", umgepolt: [], belegungen: {}, verhalten: {},
            bahnsteige: {}, beschriftungen: [], fixiert: {}, wegpunkte: {}, wende: [], gedreht: [], zieltasten: {}, anzeiger: {}, feldnamen: {}, ohneFreimeldung: [], tasten: {}, pfeile: {},
            farben: {}, nurImPlan: {},
            kunstbauten: {}, obenLiegt: {}, drehung: {}, getauscht: [], melder: {},
            raster: {spalten: 24, zeilen: 8}, zoom: 1.6,
            auswahl: null, quelle: null, planStand: null};
  }

  // ================================================================ Ableiten
  function aktualisiere({erhalteSeiten = true} = {}) {
    if (!Z.basis) { A = {topo: null, orient: null, varianten: {}, wege: {}, offen: {}}; return zeichne(); }
    const topo = Topologie.mitSchnitten(Z.basis, Z.schnitte);
    for (const [id, typ] of Object.entries(Z.signaltyp)) if (topo.knoten[id]) topo.knoten[id] = {...topo.knoten[id], kachelTyp: typ};
    for (const id of Z.getauscht) if (topo.knoten[id]) topo.knoten[id] = {...topo.knoten[id], getauscht: true};
    const festgelegt = {};
    if (erhalteSeiten && A.orient?.kippen) {
      for (const id of Object.keys(Z.platz)) if (id in A.orient.kippen) festgelegt[id] = A.orient.kippen[id];
    }
    const wende = wendeMenge(topo, Z.wende);
    let orient = Topologie.orientiere(topo, festgelegt, wende);
    if (orient.art === "kehrschleife") orient = {...Topologie.orientiere(topo, {}, wende), konfliktKehrschleife: orient.konflikt};
    const varianten = {};
    if (orient.seite) {
      for (const k of Object.values(topo.knoten)) {
        varianten[k.id] = Topologie.kachelVarianten(k, orient.seite, KACHELN);
      }
    }
    for (const id of Object.keys(Z.platz)) if (!topo.knoten[id]) delete Z.platz[id];
    A = {topo, orient, varianten, wege: {}, offen: {}};
    verlege();
    zeichne();
  }

  const wendeMenge = (topo, wende) => Topologie.wendeKanten(topo, wende, Z.gedreht);

  /** Die gewählte Form, ungedreht – Spiegeln (F) und andere Form (V) wählen hier. */
  function basisWahl(id) {
    const liste = A.varianten[id] || [], kachel = Z.wahlKachel[id], anker = Z.wahlKachel[id + "|anker"];
    return liste.find(v => v.kachel === kachel && passt(v, anker)) ||
      (anker && liste.find(v => passt(v, anker))) ||
      liste.find(v => v.kachel === kachel) || liste[0] || null;
  }

  /** Die Kachel auf dem Tisch: die gewählte Form, um Z.drehung × 45° gedreht. */
  function wahl(id) {
    const basis = basisWahl(id), schritte = Z.drehung[id] || 0;
    if (!schritte || !basis || !A.topo?.knoten[id]) return basis;
    return Topologie.drehVariante(A.topo.knoten[id], basis, schritte, KACHELN) || basis;
  }
  const passt = (v, anker) => !anker || Object.entries(anker).every(([p, a]) => v.anker[p] === a);

  function platzMitKachel(extra) {
    const platz = {};
    for (const [id, p] of Object.entries({...Z.platz, ...extra})) {
      if (!p) continue;
      const w = wahl(id);
      if (w) platz[id] = {x: p.x, y: p.y, kachel: w.kachel, anker: w.anker, lageZuZustand: w.lageZuZustand};
    }
    return platz;
  }

  function verlege() {
    if (!A.topo || !A.orient?.seite) return;
    const knotenVorschau = vorschau?.id ? vorschau : null;
    const extra = knotenVorschau?.zelle ? {[knotenVorschau.id]: knotenVorschau.zelle} : {};
    const platz = platzMitKachel(extra);
    if (knotenVorschau && !knotenVorschau.zelle) delete platz[knotenVorschau.id];
    const gesperrt = new Set(zusatzZellen());
    const wegpunkte = {...Z.wegpunkte};
    if (vorschau?.kante) wegpunkte[vorschau.kante] = vorschau.punkte;
    const r = Topologie.verlegeAlle({raster: Z.raster, platz, kanten: A.topo.kanten, seite: A.orient.seite,
                                     fixiert: Z.fixiert, gesperrt, wegpunkte});
    A.platz = platz;
    A.wege = r.wege;
    A.offen = r.offen;
    A.kreuzungen = r.kreuzungen;
  }

  function spurplan() {
    const topo = {...A.topo, knoten: {...A.topo.knoten}};
    for (const [id, adr] of Object.entries(Z.adressen)) if (topo.knoten[id]) topo.knoten[id] = {...topo.knoten[id], adressen: adr};
    const namen = {};
    for (const id of Object.keys(topo.knoten)) namen[id] = name(id);
    return Topologie.alsSpurplan({topo, platz: platzMitKachel({}), wege: A.wege, kreuzungen: A.kreuzungen, raster: Z.raster, namen,
                                  protokolle: Z.protokolle, standardProtokoll: Z.standardProtokoll, feldAdressen: Z.adressen,
                                  umgepolt: Z.umgepolt, belegungen: Z.belegungen, verhalten: Z.verhalten, bahnsteige: Z.bahnsteige, beschriftungen: Z.beschriftungen, zieltasten: Z.zieltasten,
                                  tasten: Z.tasten, nurImPlan: Z.nurImPlan, farben: Z.farben, pfeile: Z.pfeile, anzeiger: Z.anzeiger, feldnamen: Z.feldnamen,
                                  ohneFreimeldung: Z.ohneFreimeldung, kunstbauten: Z.kunstbauten, obenLiegt: Z.obenLiegt, kacheln: KACHELN, name: Z.name,
                                  melder: Z.melder});
  }

  // ================================================================ Namen
  const kantenName = kid => { const e = A.topo?.kanten[kid]; return e ? `${name(e.a.knoten)} ↔ ${name(e.b.knoten)}` : "?"; };

  function name(id) {
    if (Z.namen[id]) return Z.namen[id];
    const k = A.topo?.knoten[id];
    if (k?.typ === "anschluss") return Z.schnitte.find(s => s.kante === k.schnitt.kante)?.name || "Strecke";
    return id;
  }

  /** Weichen nach Nummern, Signale nach Buchstaben, Enden als Z… – von links nach rechts auf der Platte. */
  function vergebeNamen(basis) {
    const x = k => { const p = Object.values(k.ports).map(q => q.at).filter(Boolean); return p.length ? p.reduce((s, q) => s + q.x, 0) / p.length : 0; };
    const sortiert = typen => Object.values(basis.knoten).filter(k => typen.includes(k.typ)).sort((a, b) => x(a) - x(b));
    sortiert(["weiche", "dreiweg", "dkw", "ekw", "kreuzung"]).forEach((k, i) => Z.namen[k.id] = String(i + 1));
    sortiert(["signal"]).forEach((k, i) => Z.namen[k.id] = buchstabe(i));
    sortiert(["prellbock", "ende"]).forEach((k, i) => Z.namen[k.id] = `Z${i + 1}`);
  }
  const buchstabe = i => (i >= 26 ? buchstabe(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + i % 26);

  // ================================================================ Rückgängig, Meldungen
  const VERLAUF = 60;
  let verlauf = {zurueck: [], vor: [], jetzt: null, schluessel: null, zeit: 0};
  /** Alles, was ein Rückgängig betrifft: der Zustand ohne Auswahl, Zoom und die (unveränderliche) Basis. */
  const ohneAnsicht = () => { const {auswahl, zoom, basis, ...rest} = Z; return rest; };

  /** Jede Änderung seit dem letzten Aufruf wird ein Schritt; aufeinanderfolgende Eingaben im selben Feld (schluessel) zählen als einer. */
  function merkeAenderung(json, schluessel) {
    const v = verlauf, jetzt = {json, basis: Z.basis};
    if (!v.jetzt) { v.jetzt = jetzt; return; }
    if (jetzt.json === v.jetzt.json && jetzt.basis === v.jetzt.basis) return;
    if (!(schluessel && schluessel === v.schluessel && Date.now() - v.zeit < 3000)) {
      v.zurueck.push(v.jetzt);
      if (v.zurueck.length > VERLAUF) v.zurueck.shift();
    }
    v.vor = [];
    v.jetzt = jetzt;
    v.schluessel = schluessel || null;
    v.zeit = Date.now();
  }

  function stelleWieder(schnapp) {
    const zoom = Z.zoom, auswahl = Z.auswahl;
    for (const k of Object.keys(Z)) delete Z[k];
    Object.assign(Z, JSON.parse(schnapp.json), {basis: schnapp.basis, auswahl: null, zoom});
    verlauf.jetzt = schnapp;                            // damit das Neuzeichnen darin keine neue Änderung sieht
    verlauf.schluessel = null;
    A.orient = null;
    aktualisiere({erhalteSeiten: false});
    if (auswahl && ["knoten", "feld", "mehrfach", "kante"].includes(auswahl.art) && (auswahl.art !== "knoten" || A.topo?.knoten[auswahl.id])
        && (auswahl.art !== "kante" || A.topo?.kanten[auswahl.id])) { Z.auswahl = auswahl; zeichne(); }
  }
  function rueckgaengig() {
    festschreiben();
    const v = verlauf;
    if (!v.zurueck.length) return;
    v.vor.push(v.jetzt);
    stelleWieder(v.zurueck.pop());
  }
  function wiederholen() {
    festschreiben();
    const v = verlauf;
    if (!v.vor.length) return;
    v.zurueck.push(v.jetzt);
    stelleWieder(v.vor.pop());
  }

  function melde(text) { Rahmen.melde(text, {art: /fehlgeschlagen/.test(text) ? "fehler" : ""}); }
  const meldeUndo = text => Rahmen.melde(text, {aktion: {text: "Rückgängig", tun: rueckgaengig}});

  // ================================================================ Gespeichert?
  const SPEICHER_STAND = "stellwerk-editor-gespeichert";     // {stand, zeit}: was zuletzt auf dem Pi oder in einer Datei lag
  const hash = t => { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + t.length; };
  let basisMerk = {basis: undefined, json: "null", hash: ""};
  const basisJson = () => {
    if (basisMerk.basis !== Z.basis) { const json = JSON.stringify(Z.basis); basisMerk = {basis: Z.basis, json, hash: hash(json)}; }
    return basisMerk;
  };
  let jetztStand = "", gespeichertStand = null, gespeichertZeit = 0;
  try { const g = JSON.parse(localStorage.getItem(SPEICHER_STAND) || "null"); if (g) { gespeichertStand = g.stand; gespeichertZeit = g.zeit || 0; } } catch { /* leer */ }
  const ungespeichert = () => !!Z.basis && jetztStand !== gespeichertStand;

  function markiereGespeichert() {
    gespeichertStand = jetztStand;
    gespeichertZeit = Date.now();
    try { localStorage.setItem(SPEICHER_STAND, JSON.stringify({stand: gespeichertStand, zeit: gespeichertZeit})); } catch { /* privat */ }
    zeigeSpeicherstand();
  }

  function sichere(schluessel) {
    const rest = JSON.stringify(ohneAnsicht()), b = basisJson();
    merkeAenderung(rest, schluessel);
    jetztStand = hash(rest) + b.hash;
    try { localStorage.setItem(SPEICHER, rest.slice(0, -1) + `,"basis":${b.json},"zoom":${Z.zoom},"auswahl":null}`); } catch { /* privat, voll, gesperrt */ }
    zeigeSpeicherstand();
  }

  function zeigeSpeicherstand() {
    const offen = ungespeichert();
    $("speichern-punkt").classList.toggle("versteckt", !offen);
    $("speichern-haken").classList.toggle("versteckt", offen || !Z.basis);
    $("speichern-text").textContent = offen || !Z.basis ? "Speichern" : "Gespeichert";
    $("speichern").setAttribute("aria-label", !Z.basis ? "Speichern" : offen ? "Speichern – Änderungen noch nicht gespeichert" : "Gespeichert");
    $("speichern").disabled = !Z.basis;
  }

  // ================================================================ Laden
  function neueTopologie(daten, quelle, planStand = null) {
    let basis;
    try { basis = Topologie.importiereOmrp(daten); }
    catch (fehler) { return melde(`Import fehlgeschlagen: ${fehler.message}`); }
    const hatte = !!Z.basis;
    const alt = Z.standardProtokoll, zoom = Z.zoom;
    Object.assign(Z, leererZustand(), {standardProtokoll: alt, zoom});
    Z.basis = basis;
    Z.name = basis.name || "Spurplan";
    Z.quelle = quelle;
    Z.planStand = planStand;
    for (const k of Object.values(basis.knoten)) Z.adressen[k.id] = k.adressen.slice();
    vergebeNamen(basis);
    Z.schnitte = Topologie.vorschlagSchnitte(basis).schnitte;
    A.orient = null;
    aktualisiere({erhalteSeiten: false});
    startAnsicht();
    const text = `${quelle}: ${Object.keys(basis.knoten).length} Knoten, ${Object.keys(basis.kanten).length} Verbindungen, ` +
                 `${Z.schnitte.length} Schnitt${Z.schnitte.length === 1 ? "" : "e"} vorgeschlagen`;
    if (hatte) meldeUndo(text); else melde(text);
  }

  /** Ein geänderter Gleisplan unter die vorhandene Anordnung legen. */
  function abgleichen(daten, quelle, planStand = null) {
    let basis;
    try { basis = Topologie.importiereOmrp(daten); }
    catch (fehler) { return melde(`Import fehlgeschlagen: ${fehler.message}`); }
    const r = PlanAbgleich.gleicheAb(Z, basis);
    const zoom = Z.zoom;
    for (const k of Object.keys(Z)) delete Z[k];
    Object.assign(Z, r.zustand, {auswahl: null, zoom, quelle, planStand});
    aktualisiere();
    bericht = r.bericht;
    Z.auswahl = {art: "bericht"};
    zeichne();
    const b = r.bericht;
    meldeUndo(`${quelle}: ${b.behalten} Knoten behalten, ${b.neu.length} neu, ${b.entfernt.length} entfernt`);
  }

  /** Die Auswahl der Übernahme beim Import einer lokalen Datei: behalten oder neu beginnen. */
  function frageAnordnung() {
    const d = $("import-frage");
    return new Promise(fertig => {
      const zu = wert => { d.removeEventListener("close", ab); d.close(); fertig(wert); };
      const ab = () => fertig(null);
      $("if-behalten").onclick = () => zu("behalten");
      $("if-neu").onclick = () => zu("neu");
      d.addEventListener("close", ab, {once: true});
      d.showModal();
    });
  }

  /** Gleisplan aus Bytes: leerer Editor → neu, sonst fragen (Datei) oder übernehmen (Pi, dort ist die Frage das Banner). */
  async function uebernimm(topo, quelle, {planStand = null, frage = false} = {}) {
    if (!Z.basis) return neueTopologie(topo, quelle, planStand);
    const wahl = frage ? await frageAnordnung() : "behalten";
    if (wahl === "behalten") abgleichen(topo, quelle, planStand);
    else if (wahl === "neu") neueTopologie(topo, quelle, planStand);
  }

  /** Mit gültigen Zuordnungen: Gleisabschnitt der Topologie ("k:…"/"n:…") → Liste von Melderkanälen. */
  const gueltigeMelder = m => Object.fromEntries(Object.entries(m || {}).filter(([t, ks]) =>
    /^[kn]:/.test(t) && Array.isArray(ks) && ks.length && ks.every(k => /^[^\/\s]+\/[1-8]$/.test(k))));   // Kennung ist Text

  function ladeEditorDatei(daten, still = false) {
    if (daten.format !== "stellwerk-editor" || !daten.editor) throw new Error("keine Editor-Datei (format ≠ stellwerk-editor)");
    const hatte = !!Z.basis, zoom = Z.zoom;
    for (const k of Object.keys(Z)) delete Z[k];
    Object.assign(Z, leererZustand(), daten.editor, {auswahl: null, zoom: daten.editor.zoom || zoom});
    Z.melder = gueltigeMelder(Z.melder);
    A.orient = null;
    aktualisiere({erhalteSeiten: false});
    startAnsicht();
    if (!still) (hatte ? meldeUndo : melde)(`${daten.editor.name} geöffnet`);
  }

  const editorDatei = () => ({format: "stellwerk-editor", version: 1, gespeichert: new Date().toISOString(),
                               editor: {...Z, auswahl: null}, spurplan: spurplan()});

  function speichereDatei() {
    festschreiben();
    if (!A.topo) return melde("Noch nichts zu speichern – erst einen Gleisplan laden");
    const datei = editorDatei();
    const blob = new Blob([JSON.stringify(datei, null, 1)], {type: "application/json"});
    const a = Object.assign(document.createElement("a"), {href: URL.createObjectURL(blob), download: `${Z.name}.stellwerk.json`});
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    markiereGespeichert();
    melde(`${Z.name}.stellwerk.json gespeichert – öffnet sich auch im Stelltisch`);
  }

  // ================================================================ Pi (Stelltisch-Server)
  async function piSpeichern(kommentar = null) {
    festschreiben();
    if (!A.topo) return melde("Noch nichts zu speichern – erst einen Gleisplan laden");
    if (fremdeAnlage) return melde("Auf dem Pi ist eine andere Anlage geladen – dieser Stand gehört nicht zu ihr. Als Datei speichern oder vom Pi laden.");
    try {
      const kopf = {"Content-Type": "application/json"};
      if (piAnlage) kopf["X-Anlage"] = piAnlage;
      if (kommentar !== null) kopf["X-Kommentar"] = encodeURIComponent(kommentar);
      const r = await fetch("api/spurplan", {method: "PUT", headers: kopf, body: JSON.stringify(editorDatei())});
      const antwort = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(antwort.fehler || r.statusText);
      markiereGespeichert();
      if (piAnlage) Rahmen.merke.setze(ANLAGE_MERK, piAnlage);
      if (antwort.version) melde(`${Z.name} gespeichert als Version ${antwort.version}`);
      else Rahmen.melde(`${Z.name} auf dem Pi gespeichert – der Stelltisch zeigt ihn jetzt`, {aktion: {text: "Als Version…", tun: versionFesthalten}});
    } catch (fehler) { melde(`Speichern auf dem Pi fehlgeschlagen: ${fehler.message}`); return; }
    await adressenInGleisplan();
  }

  /** Die Adressen des Editors (ohne Feldelemente „A@…“, die der Planer nicht kennt). */
  const planAdressen = () => Object.fromEntries(Object.entries(Z.adressen).filter(([id, l]) => !id.startsWith("A@") && Array.isArray(l)));

  /** Adressen in den Gleisplan auf dem Pi schreiben, damit der Planer sie unter „Digital“ zeigt. Protokoll und Belegung bleiben im Stellwerk. */
  async function adressenInGleisplan() {
    if (!Z.basis || schreibtGleisplan) return;
    schreibtGleisplan = true;
    try {
      const r = await fetch("api/gleisplan", {cache: "no-store"});
      if (r.status === 404) return;
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).fehler || r.statusText);
      const stand = Number(r.headers.get("X-Stand")) || 0;
      let name = "";
      try { name = decodeURIComponent(r.headers.get("X-Name") || ""); } catch { /* ohne Namen */ }
      if (Z.planStand !== null && Z.planStand !== stand)
        return melde("Der Gleisplan auf dem Pi ist neuer als der im Editor – Adressen nicht in den Gleisplan geschrieben. Erst „Gleisplan übernehmen“.");
      const alt = new Uint8Array(await r.arrayBuffer());
      const neu = await Planer.schreibeAdressen(alt, planAdressen());
      if (neu === alt) return;                                          // der Gleisplan hat die Adressen schon
      const p = await fetch("api/gleisplan", {method: "PUT", headers: {"X-Suite": "1", "X-Name": encodeURIComponent(name), "X-Stand": String(stand)}, body: neu});
      const antwort = await p.json().catch(() => ({}));
      if (p.status === 409) return melde("Der Gleisplan auf dem Pi wurde inzwischen geändert – Adressen nicht in den Gleisplan geschrieben. Erst „Gleisplan übernehmen“.");
      if (!p.ok) throw new Error(antwort.fehler || p.statusText);
      if (Z.planStand !== null) Z.planStand = antwort.stand;
      if (!piGleisplan || piGleisplan.stand < antwort.stand) piGleisplan = {...(piGleisplan || {}), name, stand: antwort.stand};
      planBytes = neu;
      Rahmen.melde("Adressen auch im Gleisplan gespeichert – der Planer zeigt sie unter „Digital“");
    } catch (fehler) { melde(`Adressen in den Gleisplan schreiben fehlgeschlagen: ${fehler.message}`); }
    finally { schreibtGleisplan = false; pruefeGleisplan(); }
  }

  /** Ohne Pi: den importierten Gleisplan mit den Adressen des Editors als .omrp herunterladen. */
  async function gleisplanDatei() {
    festschreiben();
    if (!planBytes) return melde("Kein Gleisplan zum Ergänzen – erst eine .omrp-Datei importieren oder vom Pi übernehmen");
    try {
      const neu = await Planer.schreibeAdressen(planBytes, planAdressen());
      const istJson = !(neu[0] === 0x50 && neu[1] === 0x4b);
      const basis = (planDatei || Z.name || "Gleisplan").replace(/\.(omrp|json)$/i, "");
      const a = Object.assign(document.createElement("a"), {href: URL.createObjectURL(new Blob([neu], {type: istJson ? "application/json" : "application/vnd.omrp+zip"})),
                                                             download: `${basis}.${istJson ? "json" : "omrp"}`});
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      melde(`${a.download} gespeichert – im Planer öffnen, die Adressen stehen unter „Digital“`);
    } catch (fehler) { melde(`Gleisplan schreiben fehlgeschlagen: ${fehler.message}`); }
  }

  /** Speichern und dabei eine Version mit Kommentar anlegen (Verlauf unter Einstellungen → Anlagen). */
  async function versionFesthalten() {
    if (!A.topo) return melde("Noch nichts festzuhalten – erst einen Gleisplan laden");
    const kommentar = await Rahmen.eingabe({titel: "Version festhalten", text: "Speichert den Stelltisch und merkt sich ihn zusammen mit dem Gleisplan als Version.",
                                            ja: "Speichern", mehrzeilig: true, leerErlaubt: true, platzhalter: "Was ist neu? Zum Beispiel: Signale im Bahnhof gesetzt"});
    if (kommentar !== null) piSpeichern(kommentar);
  }

  /** Die auf dem Pi geladene Anlage ist eine andere als die, zu der der Stand hier gehört: ihren Stand übernehmen. */
  async function folgeAnlage(id, name) {
    piAnlage = id;
    const vorher = Rahmen.merke.lies(ANLAGE_MERK);
    if (!id || !vorher || vorher === id) { fremdeAnlage = false; if (id) Rahmen.merke.setze(ANLAGE_MERK, id); return false; }
    if (ungespeichert()) {
      fremdeAnlage = true;
      Rahmen.melde("Auf dem Pi ist eine andere Anlage geladen. Deine Änderungen hier gehören zur vorigen – als Datei sichern oder „Vom Pi laden“.",
                   {art: "fehler", aktion: {text: "Vom Pi laden", tun: () => { fremdeAnlage = false; Rahmen.merke.setze(ANLAGE_MERK, id); piLaden(); }}});
      return true;
    }
    fremdeAnlage = false;
    Rahmen.merke.setze(ANLAGE_MERK, id);
    let daten = null;
    try { daten = await piDatei(); } catch { /* dann leer */ }
    if (daten) ladeEditorDatei(daten, true);
    else { for (const k of Object.keys(Z)) delete Z[k]; Object.assign(Z, leererZustand()); A.orient = null; aktualisiere({erhalteSeiten: false}); }
    markiereGespeichert();
    melde(name ? `Anlage „${name}“ geladen` : daten ? `${Z.name} vom Pi geladen` : "Die geladene Anlage hat noch keinen Stelltisch");
    pruefeGleisplan();
    return true;
  }

  /** Speichern: am Pi auf den Pi, sonst als Datei. */
  const speichern = () => piDa ? piSpeichern() : speichereDatei();

  /** Die Editor-Datei vom Pi, oder null (kein Spurplan, kein Editor-Spurplan, nicht erreichbar). */
  async function piDatei() {
    const r = await fetch("api/spurplan", {cache: "no-store"});
    if (r.status === 404) return null;
    const daten = await r.json();
    if (!r.ok) throw new Error(daten.fehler || `Fehler ${r.status}`);
    return daten.format === "stellwerk-editor" ? daten : false;
  }

  async function piLaden() {
    try {
      const daten = await piDatei();
      if (daten === null) return melde("Auf dem Pi liegt noch kein Spurplan");
      if (daten === false) return melde("Auf dem Pi liegt nur ein Spurplan ohne Editor-Daten – im Editor nicht zu öffnen");
      ladeEditorDatei(daten);
      markiereGespeichert();
      fremdeAnlage = false;
      if (piAnlage) Rahmen.merke.setze(ANLAGE_MERK, piAnlage);
    } catch (fehler) { melde(`Laden vom Pi fehlgeschlagen: ${fehler.message}`); }
  }

  // ---------------------------------------------------------------- Gleisplan vom Pi
  /** Zeigt das Banner „geändert“ und den Punkt am Gleisplan-Knopf, wenn der Pi einen anderen Stand hat. */
  function pruefeGleisplan() {
    const da = !!piGleisplan, anders = da && !!Z.basis && Z.planStand !== piGleisplan.stand;
    const zeigen = anders && spaeterStand !== piGleisplan.stand && modus !== "probe";
    $("banner").classList.toggle("versteckt", !zeigen);
    $("gleisplan-punkt").classList.toggle("versteckt", !anders);
    $("gp-uebernehmen").disabled = !da;
    $("leer-uebernehmen").classList.toggle("versteckt", !da);
    if (da) $("leer-uebernehmen-text").textContent = `Gleisplan „${piGleisplan.name || "Gleisplan"}“ übernehmen`;
  }

  async function holeGleisplan() {
    try {
      const r = await fetch("api/gleisplan", {cache: "no-store"});
      if (r.status === 404) { piGleisplan = null; pruefeGleisplan(); return melde("Auf dem Pi liegt kein Gleisplan"); }
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).fehler || r.statusText);
      const stand = Number(r.headers.get("X-Stand")) || piGleisplan?.stand || 0;
      let name = null;
      try { name = decodeURIComponent(r.headers.get("X-Name") || "") || null; } catch { /* kein Name */ }
      const bytes = new Uint8Array(await r.arrayBuffer());
      const topo = await Planer.alsTopologie(bytes);
      planBytes = bytes; planDatei = name;
      spaeterStand = null;
      await uebernimm({...topo, name: topo.name || name}, "Gleisplan vom Pi", {planStand: stand});
      pruefeGleisplan();
    } catch (fehler) { melde(`Gleisplan übernehmen fehlgeschlagen: ${fehler.message}`); }
  }

  async function piStart() {
    if (!Rahmen.amPi) return;                           // als Datei geöffnet: kein Pi
    let info;
    try { info = await fetch("api/info", {cache: "no-store"}).then(r => r.ok ? r.json() : null); } catch { return; }
    if (info?.name !== "stellwerk") return;
    piDa = true;
    document.querySelectorAll("[data-nur-pi]").forEach(e => e.classList.remove("versteckt"));
    piGleisplan = info.gleisplan || null;
    L.quelle = info.melder || null;
    melderStrom();
    if (await folgeAnlage(info.anlage || null)) return;
    // Beginnt dieses Gerät leer oder ist der Pi neuer, den Pi-Stand nehmen; eigene ungespeicherte Änderungen bleiben
    try {
      const daten = info.spurplan ? await piDatei() : null;
      if (daten) {
        const piZeit = Date.parse(daten.gespeichert) || 0;
        if (!Z.basis) { ladeEditorDatei(daten, true); markiereGespeichert(); melde(`${Z.name} vom Pi geladen`); }
        else if (ungespeichert()) melde("Auf diesem Gerät liegen Änderungen, die nicht gespeichert sind – der Stand vom Pi wurde nicht geladen");
        else if (piZeit > gespeichertZeit + 2000) { ladeEditorDatei(daten, true); markiereGespeichert(); melde(`${Z.name}: neuerer Stand vom Pi geladen`); }
      }
    } catch { /* der Pi hat nichts Brauchbares */ }
    if (Z.auswahl?.art === "knoten") zeichne();           // Testknöpfe einblenden
    pruefeGleisplan();
    if (location.hash === "#gleisplan-uebernehmen" && piGleisplan && !Z.basis) holeGleisplan();
  }

  /** Am Pi: die Befehle einer Lage oder eines Begriffs sofort an die Anlage – genau das, was der Stelltisch sendet. */
  async function testen(id, was, befehle) {
    const k = A.topo.knoten[id], titel = `${TYPNAME[k.typ]} ${name(id)}: ${was}`;
    const ergebnis = text => { melde(text); if ($("i-test")) $("i-test").textContent = text; };
    try {
      for (const [protokoll, adresse, stellung] of befehle) {
        const r = await fetch("api/befehl", {method: "POST", headers: {"Content-Type": "application/json"},
                                             body: JSON.stringify({typ: "zubehoer", protokoll, adresse, stellung})});
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).fehler || r.statusText);
      }
      const stand = await fetch("api/stand", {cache: "no-store"}).then(r => r.json()).catch(() => null);
      ergebnis(`Test ${titel} – ${befehlText(befehle)} gesendet` +
               (stand?.gleisspannung === false ? ". Gleisspannung ist aus – die Decoder bekommen nichts" : ""));
    } catch (fehler) { ergebnis(`Test ${titel} fehlgeschlagen: ${fehler.message}`); }
  }

  // ================================================================ Geometrie
  const tischB = () => Z.raster.spalten * FB, tischH = () => Z.raster.zeilen * FH;
  const ablageY = () => tischH() + ABSTAND;
  const unplatzierte = () => A.topo ? Object.keys(A.topo.knoten).filter(id => !Z.platz[id]).length : 0;
  const ablageH = () => Math.max(110, Math.min(220, tischB() * 0.28));

  /** Wo ein unplatzierter Knoten in der Ablage liegt: wie auf der Platte, auf die Ablage skaliert. */
  function ablagePunkte() {
    const punkte = {};
    if (!A.topo) return punkte;
    const mitLage = [], ohne = [];
    for (const k of Object.values(A.topo.knoten)) {
      const p = Object.values(k.ports).map(q => q.at).filter(Boolean);
      if (p.length) mitLage.push([k.id, p.reduce((s, q) => s + q.x, 0) / p.length, p.reduce((s, q) => s + q.y, 0) / p.length]);
      else ohne.push(k.id);
    }
    const rand = 14, b = tischB() - 2 * rand, h = ablageH() - 2 * rand - 8;
    if (mitLage.length) {
      const xs = mitLage.map(p => p[1]), ys = mitLage.map(p => p[2]);
      const x0 = Math.min(...xs), y0 = Math.min(...ys);
      const s = Math.min(b / Math.max(1, Math.max(...xs) - x0), h / Math.max(1, Math.max(...ys) - y0));
      for (const [id, x, y] of mitLage) punkte[id] = {x: rand + (x - x0) * s, y: ablageY() + rand + 8 + (y - y0) * s};
    }
    ohne.forEach((id, i) => punkte[id] = {x: rand + 20 + (i % 12) * (CHIP.b + 6), y: ablageY() + ablageH() - 12 - Math.floor(i / 12) * 16});
    for (const [id, p] of Object.entries(Z.ablage)) if (punkte[id]) punkte[id] = p;
    return punkte;
  }

  function ankerPunkt(id, port, ablage) {
    const p = A.platz?.[id];
    if (p) { const [ax, ay] = ANKERPUNKT[p.anker[port]] || [27, 17]; return {x: p.x * FB + ax, y: p.y * FH + ay}; }
    return ablage[id] || {x: 0, y: 0};
  }

  function zelleBei(punkt) {
    const x = Math.floor(punkt.x / FB), y = Math.floor(punkt.y / FH);
    if (punkt.x < 0 || punkt.y < 0 || x >= Z.raster.spalten || y >= Z.raster.zeilen) return null;
    return {x, y};
  }

  /** Zellen der Zusatzfelder; beim Ziehen eines Zusatzfeldes schon an der neuen Stelle. */
  function zusatzZellen() {
    const v = vorschau?.zusatz, zellen = [];
    for (const b of Z.beschriftungen) {
      const x0 = v?.zelle && sl(b.x, b.y) === v.von ? v.zelle.x : b.x, y0 = v?.zelle && sl(b.x, b.y) === v.von ? v.zelle.y : b.y;
      for (let i = 0; i < (b.breite || 1); i++) zellen.push(sl(x0 + i, y0));
    }
    for (const zelle of Object.keys(Z.tasten)) zellen.push(v?.zelle && zelle === v.von ? sl(v.zelle.x, v.zelle.y) : zelle);
    return zellen;
  }

  /** Beschriftung, deren Schild über dieser Zelle liegt. */
  const beschriftungBei = (x, y) => Z.beschriftungen.find(b => b.y === y && x >= b.x && x < b.x + (b.breite || 1));

  /** Zusatzfeld von einer Zelle auf eine andere legen (Beschriftung oder Gruppentaste). */
  function verschiebeZusatz(von, nach) {
    const [vx, vy] = von.split(",").map(Number);
    const b = Z.beschriftungen.find(q => q.x === vx && q.y === vy);
    if (b) { b.x = nach.x; b.y = nach.y; }
    if (Z.tasten[von]) { Z.tasten[sl(nach.x, nach.y)] = Z.tasten[von]; delete Z.tasten[von]; }
    if (Z.nurImPlan[von]) { Z.nurImPlan[sl(nach.x, nach.y)] = true; delete Z.nurImPlan[von]; }
  }

  function belegtVon(x, y, ohne) {
    for (const [id, p] of Object.entries(Z.platz)) if (id !== ohne && p.x === x && p.y === y) return {art: "knoten", id};
    const b = beschriftungBei(x, y);
    if (b) return {art: "beschriftung", b};
    if (Z.tasten[sl(x, y)]) return {art: "taste", k: Z.tasten[sl(x, y)]};
    for (const [kid, weg] of Object.entries(A.wege)) if (weg.some(t => t.x === x && t.y === y)) return {art: "weg", id: kid};
    return null;
  }

  // ================================================================ Zeichnen
  function zeichne() {
    if (!ziehen?.aktiv) festschreiben();
    const svg = $("welt-svg"), welt = $("welt");
    const breite = tischB();
    svg.setAttribute("viewBox", `-6 -6 ${breite + 12} ${tischH() + 12}`);
    $("ablage-svg").setAttribute("viewBox", `-6 ${ablageY() - 6} ${breite + 12} ${ablageH() + 12}`);
    wendeZoomAn();

    let s = "";
    // Felder
    const kachelBei = new Map();
    for (const [id, p] of Object.entries(A.platz || {})) kachelBei.set(sl(p.x, p.y), {k: p.kachel, id});
    const kreuzBei = new Map((A.kreuzungen || []).map(k => [sl(k.x, k.y), k]));
    for (const [kid, weg] of Object.entries(A.wege)) {
      for (const [i, t] of weg.entries()) {
        const gleis = Z.ohneFreimeldung.includes(kid) ? Topologie.ohneFreimeldung(t.kachel) : t.kachel;
        // Kreuzen sich zwei Gleise ohne Verbindung, gehört das Feld dem oberen: Überführung oder das obere Gleis allein
        const kr = kreuzBei.get(sl(t.x, t.y));
        if (kr) {
          const f = Topologie.kreuzungsfeld(A.wege, kr, Z.obenLiegt);
          if (f.kante === kid) kachelBei.set(sl(t.x, t.y), {k: f.ueberfuehrung ? f.kachel : gleis, kante: kid});
          continue;
        }
        const anz = t.kachel === "gleis_W-O" && Z.anzeiger[sl(t.x, t.y)];
        const zt = !anz && Topologie.zielKachel(t.kachel, Z.zieltasten[sl(t.x, t.y)]) && Z.zieltasten[sl(t.x, t.y)] ? Topologie.zielKachel(t.kachel, Z.zieltasten[sl(t.x, t.y)]) : null;
        const bau = !anz && !zt && Topologie.kunstbauKachel(weg, i, Z.kunstbauten);
        kachelBei.set(sl(t.x, t.y), {k: anz || zt || bau || gleis, kante: kid, zieltaste: !!zt});
      }
    }
    const zv = vorschau?.zusatz;
    const zusatzZelle = zelle => zv && zelle === zv.von && zv.zelle ? sl(zv.zelle.x, zv.zelle.y) : zelle;
    for (const b of Z.beschriftungen) {
      kachelBei.set(zusatzZelle(sl(b.x, b.y)), {k: "beschriftung", text: b.text, breite: b.breite || 1, zusatz: "beschriftung"});
    }
    for (const [zelle, k] of Object.entries(Z.tasten)) kachelBei.set(zusatzZelle(zelle), {k, zusatz: "taste"});
    for (let y = 0; y < Z.raster.zeilen; y++) {
      for (let x = 0; x < Z.raster.spalten; x++) {
        s += Kern.hintergrund(x, y, Kern.feldKlasse(Z.farben[sl(x, y)], KACHELN[kachelBei.get(sl(x, y))?.k]), Z.bahnsteige[sl(x, y)] || null,
                              Z.pfeile[sl(x, y)] || null);
      }
    }
    for (const [zelle, f] of kachelBei) {
      const [x, y] = zelle.split(",").map(Number);
      const meta = f.k === "beschriftung" ? {svg: Kern.beschriftungSvg(f.text, f.breite)} : KACHELN[f.k];
      if (!meta) continue;
      const attr = f.id ? ` data-knoten="${esc(f.id)}"` : f.kante ? ` data-kante="${esc(f.kante)}"` : ` data-zusatz="${f.zusatz}"`;
      // die ganze Kachel ist Tippfläche, nicht nur ihre Striche (mit dem Finger sonst kaum zu treffen)
      s += Kern.feldInhalt(x, y, {svg: `<rect width="${FB}" height="${FH}" fill="transparent"/>` + meta.svg}, attr + (f.kante ? ` data-weg="1"` : ""))
        .replace('class="k"', `class="k${f.kante ? " weg" : ""}"`);
    }
    for (const k of A.kreuzungen || []) s += rahmen(k.x, k.y, Topologie.kreuzungsfeld(A.wege, k).ueberfuehrung ? "kreuzung-hinweis" : "kreuzung-warnung");
    // Markierungen
    const a = Z.auswahl;
    if (a?.art === "knoten" && Z.platz[a.id]) s += rahmen(Z.platz[a.id].x, Z.platz[a.id].y, "markierung");
    if (a?.art === "feld") { const b = beschriftungBei(a.x, a.y); s += b ? rahmen(b.x, b.y, "markierung", b.breite) : rahmen(a.x, a.y, "markierung"); }
    if (a?.art === "kante" && A.wege[a.id]) for (const t of A.wege[a.id]) s += rahmen(t.x, t.y, "weg-markiert");
    if (a?.art === "mehrfach") {
      const g = vorschau?.gruppe, klasse = g && !g.ok ? "ziel-nein" : "markierung";
      for (const zelle of a.zellen) {
        const [x, y] = zelle.split(",").map(Number);
        s += g && !g.ok ? rahmen(x + g.dx, y + g.dy, klasse) : rahmen(x, y, klasse);
      }
    }
    if (vorschau?.rahmen) {
      const r = vorschau.rahmen;
      s += `<rect class="auswahl-rahmen" x="${r.x0 * FB}" y="${r.y0 * FH}" width="${(r.x1 - r.x0 + 1) * FB}" height="${(r.y1 - r.y0 + 1) * FH}"/>`;
    }
    if (ziehen?.aktiv && vorschau?.zelle) s += rahmen(vorschau.zelle.x, vorschau.zelle.y, vorschau.frei ? "ziel-ok" : "ziel-nein");
    if (L.an) s += `<g id="anlern-schicht">${anlernSchicht()}</g>`;
    if (modus === "adressen") s += `<g id="adr-schicht">${adressSchicht()}</g>`;
    const punkte = {...Z.wegpunkte};
    if (vorschau?.kante) punkte[vorschau.kante] = vorschau.punkte;
    for (const [kid, liste] of Object.entries(punkte)) {
      (liste || []).forEach((p, i) => {
        s += `<path class="wegpunkt" d="M${p.x * FB + 6} ${p.y * FH + 2.5}l3.2 3.2l-3.2 3.2l-3.2-3.2z"/>`;
        if (a?.art === "kante" && a.id === kid) s += `<text class="wegpunkt-nr" x="${p.x * FB + 11}" y="${p.y * FH + 6.2}">${i + 1}</text>`;
      });
    }
    // Ablage – eigene Fläche unter dem Tisch, eigenes Zoomen und Schieben
    const sTisch = s;
    s = "";
    const ablage = ablagePunkte();
    if (ziehen?.aktiv && vorschau?.id && !vorschau.zelle && vorschau.ablage) ablage[vorschau.id] = vorschau.ablage;
    s += `<rect class="ablage-flaeche" x="0" y="${ablageY()}" width="${breite}" height="${ablageH()}" rx="3"/>` ;
    // Luftlinien
    if (A.topo) {
      for (const e of Object.values(A.topo.kanten)) {
        if (A.wege[e.id]) continue;
        const p = ankerPunkt(e.a.knoten, e.a.port, ablage), q = ankerPunkt(e.b.knoten, e.b.port, ablage);
        const grund = A.offen[e.id];
        const klasse = `luft${grund && grund !== "unplatziert" ? " fehler" : ""}${a?.art === "kante" && a.id === e.id ? " markiert" : ""}`;
        s += `<line class="${klasse}" x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}"/>` +
             `<line class="luft-treffer" data-kante="${esc(e.id)}" x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}"/>`;
      }
      for (const k of Object.values(A.topo.knoten)) {
        if (A.platz?.[k.id]) continue;
        const p = ablage[k.id];
        if (!p) continue;
        const gewaehlt = a?.art === "knoten" && a.id === k.id ? " gewaehlt" : "";
        s += `<g class="chip ${k.typ}${gewaehlt}" data-chip="${esc(k.id)}" transform="translate(${p.x - CHIP.b / 2} ${p.y - CHIP.h / 2})">` +
             `<rect width="${CHIP.b}" height="${CHIP.h}" rx="3"/><text x="${CHIP.b / 2}" y="${CHIP.h / 2}">${esc(chipText(k))}</text></g>`;
      }
    }
    welt.innerHTML = sTisch;
    $("ablage-welt").innerHTML = s;
    const zahl = unplatzierte();
    $("ablage-text").textContent = zahl ? `${zahl} ${zahl === 1 ? "Teil" : "Teile"} noch nicht platziert` : "leer – zum Ablegen ein Teil hierher ziehen";
    $("ablage-bereich").classList.toggle("zu", !zahl && !(ziehen?.aktiv && ziehen.id));
    for (const g of welt.querySelectorAll("g.k[data-knoten]")) {
      const n = name(g.dataset.knoten);
      g.querySelectorAll('[data-rolle="name"]').forEach(t => t.textContent = n);
    }
    for (const g of welt.querySelectorAll("g.k[data-weg]")) {
      const zt = Z.zieltasten[g.dataset.sl], n = zt ? zt.name || "Z" : Z.anzeiger[g.dataset.sl] && Z.feldnamen[g.dataset.sl];
      if (n) g.querySelectorAll('[data-rolle="name"]').forEach(t => t.textContent = n);
    }
    if (!ziehen?.aktiv) { pruefung(); if (!nurPlan) inspektor(); sichere(); oberflaeche(); }
  }

  const rahmen = (x, y, klasse, breite = 1) => `<rect class="${klasse}" x="${x * FB + 0.8}" y="${y * FH + 0.8}" width="${breite * FB - 1.6}" height="${FH - 1.6}" rx="1.5"/>`;

  function chipText(k) {
    const kurz = {weiche: "W", dreiweg: "W3", dkw: "DKW", ekw: "EKW", kreuzung: "Kr", signal: "Sig", prellbock: "Pb",
                  ende: "Ende", anschluss: "✂"}[k.typ] || k.typ;
    return `${kurz} ${name(k.id)}`;
  }

  // ================================================================ Inspektor
  const hilfeLink = (anker, text = "Hilfe") => `<a class="hilfe-link" href="Hilfe.html#${anker}">${text}</a>`;
  /** Zeile mit Beschriftung links und Bedienelement rechts; voll = Bedienelement unter der Beschriftung. */
  const zeile = (titel, feld, voll = false) => {
    const id = /\bid="([^"]+)"/.exec(feld)?.[1];
    return `<div class="zeile${voll ? " voll" : ""}"><label${id ? ` for="${id}"` : ""}>${titel}</label><div class="ctl">${feld}</div></div>`;
  };
  const zeilen = (...rows) => `<div class="zeilen">${rows.join("")}</div>`;
  /** Selten Gebrauchtes zugeklappt; ob offen oder zu, merkt sich der Editor über das Neuzeichnen hinweg. */
  const detail = (schluessel, titel, inhalt) =>
    `<details data-d="${schluessel}"${geoeffnet.has(schluessel) ? " open" : ""}><summary>${titel}</summary><div class="drin">${inhalt}</div></details>`;

  function inspektor() {
    const ziel = $("inspektor"), a = Z.auswahl;
    const alt = ziel.scrollTop;
    inspektorAufbauen(ziel, a);
    if (inspektorSchluessel === JSON.stringify(a) + modus) ziel.scrollTop = alt;
    inspektorSchluessel = JSON.stringify(a) + modus;
  }
  let inspektorSchluessel = "", nurPlan = false;

  function inspektorAufbauen(ziel, a) {
    if (!A.topo) { ziel.innerHTML = ""; return; }
    if (L.an) return anlernInspektor(ziel);
    if (modus === "adressen") return adressInspektor(ziel, a);
    if (!a) return uebersicht(ziel);
    if (a.art === "knoten") return knotenInspektor(ziel, a.id);
    if (a.art === "kante") return kantenInspektor(ziel, a.id);
    if (a.art === "feld") return feldInspektor(ziel, a.x, a.y);
    if (a.art === "mehrfach") return mehrfachInspektor(ziel, a.zellen);
    if (a.art === "raster") return rasterInspektor(ziel);
    if (a.art === "bericht") return berichtInspektor(ziel);
  }

  function uebersicht(ziel) {
    const knoten = Object.keys(A.topo.knoten).length, platziert = Object.keys(Z.platz).length;
    const kanten = Object.keys(A.topo.kanten).length, verlegt = Object.keys(A.wege).length;
    const symbol = {fehler: "warnung", warn: "warnung", ok: "haken", hinweis: "hilfe"};
    ziel.innerHTML = `<div class="kopfzeile"><h2>${esc(Z.name)}</h2>${hilfeLink("editor-verlegen")}</div>` +
      zeilen(`<div class="zaehlung"><span>Knoten platziert</span><b>${platziert} / ${knoten}</b>` +
        `<span>Verbindungen verlegt</span><b>${verlegt} / ${kanten}</b><span>Schnitte</span><b>${Z.schnitte.length}</b>` +
        `<span>Quelle</span><b>${esc(Z.quelle || "–")}</b></div>`, zeile("Name", `<input type="text" id="i-name" value="${esc(Z.name)}" autocomplete="off">`)) +
      (knoten && !platziert ? `<div class="meldung" style="display:grid;gap:10px"><span>Alle Teile liegen in der Ablage. Lass sie anordnen und schieb danach zurecht, was dir nicht gefällt.</span>` +
        `<button type="button" class="haupt" id="i-anordnen">Alles anordnen</button></div>` : "") +
      `<h3>Prüfung</h3><div class="zeilen"><ul class="pruefung">` + punkte.map(([art, text, z], i) =>
        `<li><button type="button" class="${art}" data-ziel="${i}"${z ? "" : " disabled"}>` +
        `<svg class="icon"><use href="#i-${symbol[art]}"/></svg><span>${esc(text)}</span></button></li>`).join("") + `</ul></div>` + signalteil();
    eingabe("i-name", v => { Z.name = v.trim() || "Spurplan"; });
    if ($("i-anordnen")) $("i-anordnen").onclick = allesAnordnen;
    ziel.querySelectorAll("[data-vorschlag]").forEach(b => { b.onclick = () => { Z.auswahl = vorschlaege[+b.dataset.vorschlag]; zeichne(); zeigeAuswahl(); }; });
    ziel.querySelectorAll("details[data-gruppe]").forEach(d => { d.ontoggle = () => { signalOffen[d.dataset.gruppe] = d.open; }; });
    ziel.querySelectorAll("[data-ziel]").forEach(b => { b.onclick = () => { Z.auswahl = punkte[+b.dataset.ziel][2]; zeichne(); zeigeAuswahl(); }; });
  }

  /** Signale und Tempo: Vorschläge aus dem Signalplan, zählen nicht als Mängel der Prüfung. */
  const SIGNALTEIL = [["fehlt", "Signal fehlt", "warnung"], ["dazu", "Kann dazu", "plus"], ["weg", "Kann weg", "minus"], ["tempo", "Tempo an Weichen", "fahren"]];
  const signalOffen = {fehlt: true};
  let vorschlaege = [];
  function signalteil() {
    vorschlaege = [];
    if (!Object.keys(Z.platz).length) return "";
    const r = Signalplan.untersuche(spurplan(), KACHELN);
    const teile = SIGNALTEIL.filter(([art]) => r[art].length).map(([art, titel, symbol]) =>
      `<details class="vorschlaege" data-gruppe="${art}"${signalOffen[art] ? " open" : ""}><summary>${titel}<b>${r[art].length}</b></summary><ul class="pruefung">` +
      r[art].map(p => {
        const [x, y] = p.key.split(",").map(Number);
        vorschlaege.push(A.topo.knoten[p.id] ? {art: "knoten", id: p.id} : p.kante ? {art: "kante", id: p.kante, zelle: {x, y}} : {art: "feld", x, y});
        return `<li><button type="button" class="hinweis" data-vorschlag="${vorschlaege.length - 1}"><svg class="icon"><use href="#i-${symbol}"/></svg><span>${esc(p.text)}</span></button></li>`;
      }).join("") + `</ul></details>`);
    return `<div class="kopfzeile klein-titel"><h3>Signale und Tempo</h3>${hilfeLink("editor-signale")}</div>` +
      `<div class="zeilen">${teile.join("") || `<p class="sub" style="padding:9px 12px;margin:0">Keine Vorschläge: Jede Weiche ist gedeckt.</p>`}</div>`;
  }

  function rasterInspektor(ziel) {
    ziel.innerHTML = `<div class="kopfzeile"><h2>Raster &amp; Protokoll</h2><button type="button" class="nur-icon still" id="i-zu" aria-label="Schließen"><svg class="icon"><use href="#i-zu"/></svg></button></div>` +
      zeilen(zeile("Spalten", `<input type="number" id="i-spalten" min="4" max="200" inputmode="numeric" value="${Z.raster.spalten}">`),
             zeile("Zeilen", `<input type="number" id="i-zeilen" min="3" max="80" inputmode="numeric" value="${Z.raster.zeilen}">`),
             zeile("Protokoll", `<select id="i-std-protokoll"><option value="mm">MM</option><option value="dcc">DCC</option></select>`));
    $("i-std-protokoll").value = Z.standardProtokoll;
    $("i-zu").onclick = () => { Z.auswahl = null; zeichne(); };
    const zahl = (id, min, max, feld) => { $(id).oninput = ev => {
      const n = Math.round(+ev.target.value);
      if (n >= min && n <= max) { Z.raster[feld] = n; verlege(); zeichneRaster(); sichere("raster-" + feld); }
    }; };
    zahl("i-spalten", 4, 200, "spalten"); zahl("i-zeilen", 3, 80, "zeilen");
    $("i-std-protokoll").onchange = ev => { Z.standardProtokoll = ev.target.value; zeichne(); };
  }
  /** Beim Tippen von Spalten/Zeilen nur den Plan neu zeichnen, nicht das Seitenfeld (das Feld behält den Fokus). */
  function zeichneRaster() { nurPlan = true; try { zeichne(); } finally { nurPlan = false; } }

  function berichtInspektor(ziel) {
    const b = bericht;
    if (!b) { Z.auswahl = null; return uebersicht(ziel); }
    const liste = (titel, eintraege) => eintraege.length ? `<h3>${titel}</h3><ul>${eintraege.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : "";
    const stueck = k => `${TYPNAME[k.typ] || k.typ} ${k.name}`;
    ziel.innerHTML = `<div class="kopfzeile"><h2>Gleisplan übernommen</h2><button type="button" class="nur-icon still" id="b-zu" aria-label="Schließen"><svg class="icon"><use href="#i-zu"/></svg></button></div>` +
      `<div class="bericht">` +
      zeilen(`<div class="zaehlung"><span>Auf dem Tisch geblieben</span><b>${b.behalten}</b><span>Neu in der Ablage</span><b>${b.neu.length}</b>` +
             `<span>Entfernt</span><b>${b.entfernt.length}</b></div>`) +
      liste("Neu in der Ablage", b.neu.map(stueck)) + liste("Entfernt", b.entfernt.map(stueck)) +
      liste("Neue Schnitte", b.neueSchnitte) + liste("Verloren", b.verloren) +
      `</div><div class="knoepfe"><button type="button" id="b-zurueck"><svg class="icon"><use href="#i-rueckgaengig"/></svg>Rückgängig</button>` +
      `<button type="button" class="haupt" id="b-ok">Weiter</button></div>`;
    $("b-zu").onclick = $("b-ok").onclick = () => { Z.auswahl = null; zeichne(); };
    $("b-zurueck").onclick = () => rueckgaengig();
  }

  function knotenInspektor(ziel, id) {
    const k = A.topo.knoten[id];
    if (!k) { Z.auswahl = null; return uebersicht(ziel); }
    const w = wahl(id);
    const quelle = [k.quelle?.article, k.quelle?.name].filter(Boolean).join(" · ");
    let h = `<div class="kopfzeile"><h2>${TYPNAME[k.typ] || k.typ} ${esc(name(id))}</h2>` +
            hilfeLink(k.typ === "signal" ? "signale" : k.typ === "anschluss" ? "editor-schnitte" : "weichen") + `</div>`;
    if (w) h += vorschauOben(w.kachel);
    if (k.typ === "signal") {
      const jetztTyp = Topologie.signaltyp({...k, kachelTyp: Z.signaltyp[id]});
      h += `<h3>Signalform</h3>` + baukastenHtml("i-signaltyp", signalBaukasten(), jetztTyp, "signal", null);
    }
    const alleLagen = lagen(id), jetzt = lageKey(w);
    if (w && alleLagen.length > 1) {
      h += `<div class="dreh-reihe" role="group" aria-label="Drehen">` +
           `<button type="button" data-drehen="-1">${ICON("drehen-links")}Links</button>` +
           `<button type="button" data-drehen="1">${ICON("drehen")}Rechts</button>` +
           (Z.platz[id] ? `<button type="button" id="lage-ausrichten">${ICON("ausrichten")}Ausrichten</button>` : "") + `</div>` +
           `<h3>${WEICHENARTIG.has(k.typ) ? "Typ" : k.typ === "signal" ? "Lage am Gleis" : "Form und Lage"}</h3>` +
           (WEICHENARTIG.has(k.typ) ? typWahl(alleLagen, jetzt) : lagenWahl(k, alleLagen, jetzt)) +
           (Z.getauscht.includes(id) || Z.gedreht.includes(id) ? `<p class="sub">${[Z.getauscht.includes(id) && "Stränge getauscht", Z.gedreht.includes(id) && "Fahrtrichtung umgekehrt"].filter(Boolean).join(" · ")}</p>` : "");
    } else if (w) {
      h += `<p class="sub">Diese Form gibt es nur in einer Lage${Z.gedreht.includes(id) ? " · Fahrtrichtung umgekehrt" : ""}</p>`;
    } else h += `<p class="fehler">Keine passende Kachel – Orientierung widersprüchlich?</p>`;
    const reihen = [];
    if (k.typ === "anschluss") {
      const schnitt = Z.schnitte.find(s => s.kante === k.schnitt.kante);
      reihen.push(zeile("Schnitt", `<input type="text" id="i-schnitt" value="${esc(schnitt?.name || "")}" autocomplete="off">`));
      reihen.push(zeile("Strecke", `<label class="schalter"><input type="checkbox" id="i-schnitt-pfeil"${schnitt?.pfeil ? " checked" : ""}> Richtungspfeil</label>` +
                        `<p class="sub">Für eine echte Strecke zu einem anderen Bahnhof; bei einem aufgeschnittenen Oval weglassen.</p>`));
    } else {
      reihen.push(zeile("Name", `<input type="text" id="i-name" value="${esc(name(id))}" autocomplete="off">`));
    }
    const schaltbar = ["weiche", "dreiweg", "dkw", "ekw", "signal"].includes(k.typ);
    if (schaltbar) {
      reihen.push(zeile("Adressen", `<input type="text" id="i-adressen" value="${esc(adressEingabe(Z.adressen[id]))}" placeholder="5 oder 21, 22 – oder -1 (virtuell)" inputmode="numeric" autocomplete="off">`));
      reihen.push(zeile("Protokoll", `<select id="i-protokoll"><option value="">Standard (${Z.standardProtokoll.toUpperCase()})</option>` +
                        `<option value="mm">MM</option><option value="dcc">DCC</option></select>`));
      if (k.typ !== "signal") {
        reihen.push(zeile("Antrieb", `<label class="schalter"><input type="checkbox" id="i-umgepolt"${Z.umgepolt.includes(id) ? " checked" : ""}> Rot/Grün tauschen</label>`));
      }
    }
    if (Z.platz[id] && k.typ !== "anschluss") reihen.push(melderZeile(`n:${id}`));
    h += zeilen(...reihen);
    if (schaltbar) h += detail("decoder", "Decoder und Test", `<div class="zeilen" id="i-decoder"></div>`);
    const angaben = verhaltenAngaben(k, w && KACHELN[w.kachel]);
    if (angaben.length) h += detail("verhalten", "Betrieb", zeilen(...angaben.map(a => verhaltenZeile(a, Z.verhalten[id]))) + hilfeLink(k.typ === "anschluss" ? "tasten-gleisbild" : "fahrstrassen", "Was bedeutet das?"));
    const feldVon = Z.platz[id] ? sl(Z.platz[id].x, Z.platz[id].y) : null;
    if (feldVon) {
      h += zeilen(farbZeile([feldVon])) + detail("feld", "Bahnsteig und Pfeil", zeilen(zeile("Bahnsteig", `<select id="i-k-bahnsteig"><option value="">keiner</option>${BAHNSTEIG_OPTIONEN}</select>`),
                                                       zeile("Pfeil", pfeilAuswahl("i-k-pfeil"))));
    }
    if (k.typ === "signal") {
      h += detail("planer", "Angaben des Planers", `<p class="sub">${esc((k.signal.begriffe || []).join(", ") || "keine Begriffe")} · ` +
        `${k.signal.vorwaerts ? "gilt in Kantenrichtung" : "gilt gegen die Kantenrichtung"} · steht ${k.signal.seite === "left" ? "links" : "rechts"} vom Gleis` +
        `${quelle ? " · " + esc(quelle) : ""}</p>`);
    } else if (quelle) h += `<p class="sub">${esc(quelle)}</p>`;
    if (k.typ === "anschluss") h += `<div class="knoepfe"><button type="button" id="i-schnitt-weg">Schnitt entfernen</button></div>`;
    ziel.innerHTML = h;
    verhaltenBinden(id, angaben);
    eingabe("i-name", v => { Z.namen[id] = v.trim(); });
    eingabe("i-schnitt", v => {
      const s = Z.schnitte.find(q => q.kante === k.schnitt.kante);
      if (s) s.name = v.trim() || s.name;
    }, () => aktualisiere());
    $("i-schnitt-pfeil") && ($("i-schnitt-pfeil").onchange = ev => {
      const s = Z.schnitte.find(q => q.kante === k.schnitt.kante);
      if (!s) return;
      if (ev.target.checked) s.pfeil = true; else delete s.pfeil;
      for (const n of [`S:${s.kante}:1`, `S:${s.kante}:2`]) delete Z.wahlKachel[n];   // Anker bleiben, die Kachel wechselt die Familie
      aktualisiere();
    });
    if (schaltbar) {
      eingabe("i-adressen", v => {
        Z.adressen[id] = parseAdressen(v);
        decoderTeil(id);
      });
      $("i-protokoll").value = Z.protokolle[id] || "";
      $("i-protokoll").onchange = ev => { if (ev.target.value) Z.protokolle[id] = ev.target.value; else delete Z.protokolle[id]; zeichne(); };
      $("i-umgepolt") && ($("i-umgepolt").onchange = ev => {
        Z.umgepolt = Z.umgepolt.filter(q => q !== id).concat(ev.target.checked ? [id] : []);
        zeichne();
      });
      decoderTeil(id);
    }
    ziel.querySelectorAll("[data-kachellage]").forEach(b => b.onclick = () => {
      setzeLage(id, alleLagen[Number(b.dataset.kachellage)]);
      verlege(); zeichne();
    });
    ziel.querySelectorAll("[data-drehen]").forEach(b => { b.onclick = () => drehen45([id], +b.dataset.drehen); });
    $("lage-ausrichten") && ($("lage-ausrichten").onclick = () => ausrichten([id]));
    if (k.typ === "signal") baukastenBinden(ziel, "i-signaltyp", signalBaukasten(), Topologie.signaltyp({...k, kachelTyp: Z.signaltyp[id]}),
      w => { Z.signaltyp[id] = w; aktualisiere(); });
    if (feldVon) {
      farbenBinden(ziel, [feldVon]);
      $("i-k-bahnsteig").value = Z.bahnsteige[feldVon] || "";
      $("i-k-bahnsteig").onchange = ev => setzeBahnsteig([feldVon], ev.target.value);
      $("i-k-pfeil").value = pfeilWert(Z.pfeile[feldVon]);
      $("i-k-pfeil").onchange = ev => setzePfeil([feldVon], ev.target.value);
    }
    $("i-schnitt-weg") && ($("i-schnitt-weg").onclick = () => schnittEntfernen(k.schnitt.kante));
  }

  // ---------------------------------------------------------------- Betrieb: Angaben für das Stellwerk je Weiche und Signal
  /** Angaben, die das Stellwerk zu einem Element kennt; `zahl`: Obergrenze, sonst ja/nein. */
  const VERHALTEN = {
    durchrutschweg: {titel: "Durchrutschweg", zahl: 20, sub: "Felder hinter dem Signal, die bei einer Einfahrt frei und gesichert sein müssen. Leer: keiner."},
    selbstblock: {titel: "Selbstblocksignal", sub: "Steht auf Fahrt, fällt mit dem Zug und kommt von selbst wieder."},
    zugdeckung: {titel: "Zugdeckungssignal", sub: "Zeigt Kennlicht; Halt nur, wenn eine Einfahrt hier endet."},
    grundstellungPflicht: {titel: "Grundstellung vorgeschrieben", sub: "Nach der Auflösung blinkt der Verschlussmelder, bis die Weiche in Grundstellung liegt."},
    ohneFahrleitung: {titel: "Gleis ohne Fahrleitung", sub: "Fahrstraßen hierher gehen nur, wenn du vorher FfrT drückst."},
    streckengleis: {titel: "Ausfahrende Züge fahren hier auf dem", sub: "Danach leuchtet das Zs 6. Automatisch: Von zwei Gleisen nebeneinander ist das rechte das Regelgleis.",
                    wahl: {"": "automatisch erkannt", regel: "Regelgleis", gegen: "Gegengleis", eingleisig: "einzigen Gleis (eingleisig)"}},
    schluessel: {titel: "Handweiche mit Schlüssel", sub: "WGT gibt den Schlüssel frei, gestellt wird vor Ort."},
  };
  /** Welche Angaben zu diesem Knoten passen. Was schon die Kachel festlegt, steht nicht zur Wahl. */
  function verhaltenAngaben(k, meta) {
    if (!meta) return [];
    if (k.typ === "anschluss") return ["streckengleis"];
    if (WEICHENARTIG.has(k.typ)) return meta.ausfuehrung === "schluessel" ? ["grundstellungPflicht"] : ["grundstellungPflicht", "schluessel"];
    if (meta.art === "ziel" || meta.ziel) return ["ohneFahrleitung"];
    if (k.typ !== "signal" || !Gleisnetz.istHauptsignal(meta)) return [];
    return ["sb", "zds"].includes(meta.signal) ? ["durchrutschweg"] : ["durchrutschweg", "selbstblock", "zugdeckung", "ohneFahrleitung"];
  }
  function verhaltenZeile(a, wert) {
    const {titel, zahl, sub, wahl: werte} = VERHALTEN[a];
    const schalter = werte ? `<select id="i-v-${a}">${Object.entries(werte).map(([w, t]) => `<option value="${w}"${(wert?.[a] || "") === w ? " selected" : ""}>${t}</option>`).join("")}</select>` : zahl ? `<input type="number" id="i-v-${a}" min="0" max="${zahl}" inputmode="numeric" value="${wert?.[a] || ""}">`
      : `<input type="checkbox" id="i-v-${a}"${wert?.[a] ? " checked" : ""}>`;
    return `<div class="zeile angabe"><label for="i-v-${a}">${titel}</label>${schalter}<p class="sub">${sub}</p></div>`;
  }
  function verhaltenBinden(id, angaben) {
    const setze = (a, wert) => {
      const v = {...Z.verhalten[id]};
      if (wert) v[a] = wert; else delete v[a];
      if (a === "selbstblock" && wert) delete v.zugdeckung;       // ein Signal kann nur eins von beiden sein
      if (a === "zugdeckung" && wert) delete v.selbstblock;
      if (Object.keys(v).length) Z.verhalten[id] = v; else delete Z.verhalten[id];
    };
    for (const a of angaben) {
      const {zahl, wahl: werte} = VERHALTEN[a];
      if (werte) $(`i-v-${a}`).onchange = ev => { setze(a, ev.target.value); zeichne(); };
      else if (zahl) eingabe(`i-v-${a}`, w => setze(a, Math.min(zahl, Math.max(0, Math.round(Number(w)) || 0))));
      else $(`i-v-${a}`).onchange = ev => { setze(a, ev.target.checked); zeichne(); };
    }
  }

  /** Was ein Knoten an die Anlage sendet – genau wie im Spurplan für den Stelltisch. */
  const stellbefehleVon = id => Topologie.stellbefehle({...A.topo.knoten[id], adressen: Z.adressen[id] ?? A.topo.knoten[id].adressen},
    wahl(id)?.lageZuZustand || {}, {protokoll: Z.protokolle[id] || Z.standardProtokoll, umgepolt: Z.umgepolt.includes(id),
                                    belegung: Z.belegungen[id]});
  const befehlText = liste => liste.map(([p, adr, st]) => `${p.toUpperCase()} ${adr} ${st ? "grün" : "rot"}`).join(" + ");
  /** Hp0 heißt beim Ausfahrsignal Hp 00 (mit Sh 0), beim Sperrsignal Sh 0. */
  const begriffText = (b, familie) => b === "Hp0" && familie === "hp-sh" ? "Hp 00" : b === "Hp0" && familie === "ls" ? "Sh 0"
                                      : b.replace(/^([A-Za-z]+)(\d+)$/, "$1 $2");

  /**
   * Decoder im Inspektor: bei Weichen, was jede Lage schaltet; bei Signalen die Belegung der Adressen
   * (rot/grün → Begriff). Am Pi je Lage oder Begriff ein Testknopf. Wird beim Tippen der Adressen neu gezeichnet.
   */
  function decoderTeil(id) {
    const ziel = $("i-decoder"), k = A.topo?.knoten[id];
    if (!ziel || !k) return;
    if (istVirtuell(Z.adressen[id])) { ziel.innerHTML = `<p class="sub">Virtuell – kein Decoder, es wird nichts gesendet.</p>`; return; }
    const befehle = stellbefehleVon(id), protokoll = (Z.protokolle[id] || Z.standardProtokoll).toUpperCase();
    const typ = k.typ === "signal" ? Topologie.signaltyp(k) : null, familie = typ && Topologie.signalFamilie(typ);
    const titel = was => typ ? begriffText(was, familie) : was;
    let h = "";
    if (typ) {
      const eigen = !!Z.belegungen[id], belegung = Z.belegungen[id] || Topologie.signalBelegung(k);
      const adressen = Z.adressen[id] || [], optionen = Topologie.formBegriffe(typ);
      const reihen = Math.min(4, Math.max(Math.ceil(belegung.length / 2), adressen.length, 1));
      const wahlFeld = i => `<select data-platz="${i}" aria-label="Platz ${i + 1}"><option value="">–</option>` + optionen.map(b =>
        `<option value="${b}"${belegung[i] === b ? " selected" : ""}>${esc(begriffText(b, familie))}</option>`).join("") + `</select>`;
      h += `<div class="drin"><table class="belegung"><tr><th>Adresse</th><th>rot</th><th>grün</th></tr>`;
      for (let j = 0; j < reihen; j++) {
        const adr = Topologie.decoderAdresse(adressen, j);
        h += `<tr><td>${adr ? `${protokoll} ${adr}` : `${j + 1}.`}</td><td>${wahlFeld(2 * j)}</td><td>${wahlFeld(2 * j + 1)}</td></tr>`;
      }
      h += `</table><p class="sub">${eigen ? "Eigene Belegung" : "Märklin-Standard"}</p>` +
           `<div class="knoepfe"><button type="button" id="i-bel-standard"${eigen ? "" : " disabled"}>Märklin-Standard</button>` +
           `<button type="button" id="i-bel-planer"${Topologie.planerBelegung(k).some(Boolean) ? "" : " disabled"} ` +
           `title="Die Begriffe in der Reihenfolge des Planers, je zwei auf eine Adresse">Wie im Planer</button></div></div>`;
    } else if (Object.keys(befehle).length) {
      h += zeile("Schaltet", `<div class="schaltet">` + Object.entries(befehle).map(([lage, liste]) =>
        `<div>${esc(lage)} → ${esc(befehlText(liste))}</div>`).join("") + `</div>`);
    }
    const eintraege = Object.entries(befehle);
    if (!eintraege.length) h += `<div class="drin"><p class="sub">Ohne Adresse schaltet ${typ ? "das Signal" : "die Weiche"} nichts.</p></div>`;
    else if (piDa) {
      h += zeile("Testen", `<div class="knoepfe test">` + eintraege.map(([was, liste], i) =>
        `<button type="button" data-test="${i}" title="${esc(befehlText(liste))}">${esc(titel(was))}</button>`).join("") + `</div>`) +
        `<div class="drin"><p class="sub" id="i-test">Schaltet sofort an der Anlage.</p></div>`;
    }
    ziel.innerHTML = h;

    ziel.querySelectorAll("[data-test]").forEach(b => { b.onclick = () => testen(id, titel(eintraege[+b.dataset.test][0]), eintraege[+b.dataset.test][1]); });
    ziel.querySelectorAll("select[data-platz]").forEach(sel => {
      sel.onchange = () => {
        const neu = [...ziel.querySelectorAll("select[data-platz]")].map(s => s.value);
        while (neu.length && !neu.at(-1)) neu.pop();
        const standard = Topologie.signalBelegung(k);
        if (neu.join() === standard.join()) delete Z.belegungen[id]; else Z.belegungen[id] = neu;
        zeichne();
      };
    });
    $("i-bel-standard") && ($("i-bel-standard").onclick = () => { delete Z.belegungen[id]; zeichne(); });
    $("i-bel-planer") && ($("i-bel-planer").onclick = () => { Z.belegungen[id] = Topologie.planerBelegung(k); zeichne(); });
  }

  /**
   * Textfeld im Inspektor: übernimmt schon beim Tippen. Auf dem iPad beendet ein Tipp auf den Spurplan oder einen
   * Knopf die Eingabe nicht – ohne Enter käme „change“ nie an, und das Neuzeichnen verwürfe das Getippte.
   */
  function eingabe(id, uebernehmen, fertig = zeichne) {
    const el = $(id);
    if (!el) return;
    el.oninput = () => { uebernehmen(el.value, false); sichere(id + JSON.stringify(Z.auswahl)); };
    el.onchange = () => { uebernehmen(el.value, true); fertig(); };
  }

  /** Ein angefangenes Feld im Inspektor abschließen (löst „change“ aus), bevor er neu entsteht oder gespeichert wird. */
  function festschreiben() {
    const el = document.activeElement;
    if (el && el !== document.body && $("inspektor")?.contains(el)) el.blur();
  }

  function kantenInspektor(ziel, kid) {
    const e = A.topo.kanten[kid];
    if (!e) { Z.auswahl = null; return uebersicht(ziel); }
    const basisKante = Z.basis.kanten[kid] ? kid : null;
    const schnitt = Z.schnitte.find(s => kid.includes(`S:${s.kante}:`));
    const grund = A.offen[kid];
    let h = `<div class="kopfzeile"><h2>Verbindung</h2>${hilfeLink("editor-verlegen")}</div>` +
            `<p>${esc(name(e.a.knoten))} <span class="sub">(${e.a.port})</span> ↔ ${esc(name(e.b.knoten))} <span class="sub">(${e.b.port})</span></p>` +
            `<p class="sub">${Math.round(e.laenge)} mm Gleis · ${A.wege[kid] ? `verlegt, ${A.wege[kid].length} Felder` : esc(GRUND[grund] || "nicht verlegt")}` +
            `${Z.wende.includes(kid) ? " · Kehrschleife als liegendes U" : ""}</p>`;
    const punkte = Z.wegpunkte[kid] || [];
    const reihen = [];
    if (A.wege[kid]) reihen.push(zeile("Freimeldung", `<label class="schalter"><input type="checkbox" id="i-ohne-gm"${Z.ohneFreimeldung.includes(kid) ? " checked" : ""}> ohne (Kettenband)</label>`));
    if (A.wege[kid] && !Z.ohneFreimeldung.includes(kid)) reihen.push(melderZeile(`k:${kid}`));
    if (reihen.length) h += zeilen(...reihen);
    if (punkte.length) {
      h += `<h3>Wegpunkte</h3><ol class="wegpunkte">` + punkte.map((q, i) => `<li>Feld ${q.x + 1} / ${q.y + 1}` +
           `<button type="button" class="klein" data-wp="${i}" aria-label="Wegpunkt ${i + 1} entfernen">×</button></li>`).join("") + `</ol>`;
    }
    const kreuzt = (A.kreuzungen || []).filter(k => k.oben === kid || k.unten === kid);
    if (kreuzt.length) {
      h += `<h3>Kreuzungen</h3><ul class="kreuzt">` + kreuzt.map((k, i) => {
        const f = Topologie.kreuzungsfeld(A.wege, k, Z.obenLiegt), oben = f.kante === kid;
        return `<li>Feld ${k.x + 1} / ${k.y + 1}: ${oben ? "über" : "unter"} ${esc(kantenName(oben ? f.unten : f.kante))}` +
               `${f.ueberfuehrung ? "" : oben ? " – verdeckt es" : " – hier verdeckt"}` +
               ` <button type="button" class="klein" data-kr="${i}">${oben ? "nach unten" : "nach oben"}</button></li>`;
      }).join("") + `</ul>`;
    }
    const feld = Z.auswahl?.zelle, aufWeg = feld && A.wege[kid]?.some(t => t.x === feld.x && t.y === feld.y);
    if (aufWeg) h += zeilen(farbZeile([sl(feld.x, feld.y)]));
    h += `<div class="knoepfe">`;
    if (punkte.length > 1) h += `<button type="button" id="i-punkte-weg">Alle Wegpunkte entfernen</button>`;
    if (basisKante) h += `<button type="button" id="i-schneiden">Hier schneiden</button>`;
    if (schnitt) h += `<button type="button" id="i-schnitt-weg">Schnitt „${esc(schnitt.name)}“ entfernen</button>`;
    if (A.wege[kid]) h += `<button type="button" id="i-fix">${Z.fixiert[kid] ? "Weg lösen" : "Weg fixieren"}</button>`;
    const zelle = Z.auswahl?.zelle;
    if (zelle && A.wege[kid]?.some(t => t.x === zelle.x && t.y === zelle.y)) {
      h += `<button type="button" id="i-zum-feld">Feld ${zelle.x + 1} / ${zelle.y + 1} bearbeiten</button>`;
    }
    ziel.innerHTML = h + `</div>`;
    if (aufWeg) farbenBinden(ziel, [sl(feld.x, feld.y)]);
    $("i-zum-feld") && ($("i-zum-feld").onclick = () => { Z.auswahl = {art: "feld", ...zelle}; zeichne(); });
    $("i-ohne-gm") && ($("i-ohne-gm").onchange = ev => {
      Z.ohneFreimeldung = Z.ohneFreimeldung.filter(k => k !== kid).concat(ev.target.checked ? [kid] : []);
      zeichne();
    });
    $("i-punkte-weg") && ($("i-punkte-weg").onclick = () => { delete Z.wegpunkte[kid]; verlege(); zeichne(); });
    ziel.querySelectorAll("[data-wp]").forEach(b => { b.onclick = () => entferneWegpunkt(kid, +b.dataset.wp); });
    ziel.querySelectorAll("[data-kr]").forEach(b => {
      b.onclick = () => {
        const k = kreuzt[+b.dataset.kr], zelle = sl(k.x, k.y);
        const neu = Topologie.kreuzungsfeld(A.wege, k, Z.obenLiegt).kante === kid ? (k.oben === kid ? k.unten : k.oben) : kid;
        if (neu === k.oben) delete Z.obenLiegt[zelle]; else Z.obenLiegt[zelle] = neu;
        zeichne();
      };
    });
    $("i-schneiden") && ($("i-schneiden").onclick = () => {
      Z.wende = Z.wende.filter(k => k !== kid);
      delete Z.wegpunkte[kid];
      Z.schnitte.push({kante: kid, name: `S${Z.schnitte.length + 1}`, art: "hand"});
      Z.auswahl = null;
      aktualisiere();
    });
    $("i-schnitt-weg") && ($("i-schnitt-weg").onclick = () => schnittEntfernen(schnitt.kante));
    $("i-fix") && ($("i-fix").onclick = () => {
      if (Z.fixiert[kid]) delete Z.fixiert[kid]; else Z.fixiert[kid] = A.wege[kid];
      zeichne();
    });
  }

  function feldInspektor(ziel, x, y) {
    const b = beschriftungBei(x, y);
    if (b) { x = b.x; y = b.y; }
    const zelle = sl(x, y), belegt = belegtVon(x, y);
    const was = !belegt ? "leer" : belegt.art === "weg" ? "Gleis" : belegt.art === "knoten" ? esc(name(belegt.id)) :
      belegt.art === "taste" ? "Gruppentastenfeld" : "Beschriftung";
    let h = `<div class="kopfzeile"><h2>Feld ${x + 1} / ${y + 1}</h2>${hilfeLink("editor-felder")}</div>`;
    {
      const g = belegt?.art === "weg" ? A.wege[belegt.id].find(t => t.x === x && t.y === y) : null;
      const zt = g && Z.zieltasten[zelle] ? Topologie.zielKachel(g.kachel, Z.zieltasten[zelle]) : null;
      const bild = Z.tasten[zelle] || (KACHELN[Z.anzeiger[zelle]] && g ? Z.anzeiger[zelle] : null) || zt || g?.kachel;
      h += bild ? vorschauOben(bild, was === "Gleis" ? KACHELN[bild].titel || "Gleis" : was) : `<p class="sub">${was}</p>`;
    }
    const frei = !belegt || belegt.art === "beschriftung" || belegt.art === "taste";
    const haupt = [], gestalt = [];
    if (frei) {
      const gruppen = {};
      for (const [k, m] of Object.entries(KACHELN)) if (m.art === "gruppentaste" || m.art === "melderfeld") (gruppen[m.gruppe.replace(/^Gruppentasten /, "")] ??= []).push(k);
      const inhalt = [{titel: "Allgemein", eintraege: [{wert: "", titel: "leer"},
        {wert: "beschriftung", titel: "Beschriftung", bild: `<rect class="schild" x="9" y="12" width="36" height="10" rx="0.5"/><text class="schrift" x="27" y="17">Bahnhof</text>`}]},
        ...Object.entries(gruppen).map(([g, liste]) => ({titel: g, eintraege: liste.map(k => ({wert: k, kachel: k,
          titel: KACHELN[k].art === "melderfeld" ? KACHELN[k].titel || k : gtName(k), hinweis: GT_MIT_FUNKTION.has(k) ? "" : "nur Anzeige"}))}))];
      if (KACHELN[Z.tasten[zelle]]?.art === "gruppentaste") h += zeilen(leistenZeile([zelle]));
      h += `<h3>Inhalt</h3>` + wahlGitter("i-inhalt", inhalt, b ? "beschriftung" : Z.tasten[zelle] || "");
      if (b) {
        haupt.push(zeile("Text", `<textarea id="i-text" rows="${Math.max(2, Kern.textZeilen(b.text).length)}" placeholder="z. B. Bahnhofsname">${esc(b.text)}</textarea>`, true));
        haupt.push(zeile("Breite", `<input type="number" id="i-breite" min="1" max="12" inputmode="numeric" value="${b.breite || 1}"> <span class="sub">Felder</span>`));
      }
    }
    const gleis = belegt?.art === "weg" ? A.wege[belegt.id].find(t => t.x === x && t.y === y) : null;
    if (gleis && Topologie.ZIELTASTE[gleis.kachel]) {
      const zt = Z.zieltasten[zelle];
      haupt.push(zeile("Ausstattung", baukastenHtml("i-ausstattung", gleisBaukasten(gleis.kachel),
        zielWahl(zelle), "gleis", "keine"), true));
      if (zt) haupt.push(zeile("Name", `<input type="text" id="i-zt-name" value="${esc(zt.name || "")}" placeholder="z. B. Z5" autocomplete="off">`));
      const ausstattung = KACHELN[Z.anzeiger[zelle]];
      if (ausstattung && ausstattung.art !== "anzeiger" && ausstattung.art !== "blind") {
        haupt.push(zeile("Name", `<input type="text" id="i-feldname" value="${esc(Z.feldnamen[zelle] || "")}" placeholder="z. B. Gleis 3" autocomplete="off">`));
      }
    } else if (Z.zieltasten[zelle] || Z.anzeiger[zelle]) {
      haupt.push(`<div class="zeile"><span class="sub">Ausstattung ruht – hier liegt kein gerades Gleis</span><button type="button" class="klein" id="i-zt-weg">Entfernen</button></div>`);
    }
    haupt.push(farbZeile([zelle]));
    gestalt.push(zeile("Bahnsteig", `<select id="i-bahnsteig"><option value="">keiner</option>${BAHNSTEIG_OPTIONEN}</select>`));
    gestalt.push(`<div class="zeile"><span class="sub">Bahnsteig fortsetzen</span><button type="button" class="klein" id="i-bahnsteig-rechts">bis zum Gleisende</button></div>`);
    gestalt.push(zeile("Pfeil", pfeilAuswahl("i-pfeil")));
    if (Z.kunstbauten[zelle] || (gleis && Topologie.GERADE[gleis.kachel])) gestalt.push(zeile("Kunstbau", kunstbauAuswahl("i-kunstbau")));
    h += (haupt.length ? zeilen(...haupt) : "") + detail("gestaltung", "Bahnsteig, Pfeil, Kunstbau", zeilen(...gestalt));
    ziel.innerHTML = h;
    if (frei) {
      wahlBinden(ziel, "i-inhalt", v => {
        Z.beschriftungen = Z.beschriftungen.filter(q => !(q.x === x && q.y === y));
        delete Z.tasten[zelle];
        if (KACHELN[v]?.art !== "gruppentaste") delete Z.nurImPlan[zelle];
        if (v === "beschriftung") Z.beschriftungen.push({x, y, text: b?.text || "Bahnhof"});
        else if (v) Z.tasten[zelle] = v;
        verlege(); zeichne();
        if (v === "beschriftung") $("i-text")?.select();
      });
    }
    farbenBinden(ziel, [zelle]);
    leisteBinden([zelle]);
    $("i-pfeil").value = pfeilWert(Z.pfeile[zelle]);
    $("i-pfeil").onchange = ev => setzePfeil([zelle], ev.target.value);
    if ($("i-kunstbau")) {
      $("i-kunstbau").value = Z.kunstbauten[zelle] || "";
      $("i-kunstbau").onchange = ev => setzeKunstbau([zelle], ev.target.value);
    }
    $("i-bahnsteig").value = Z.bahnsteige[zelle] || "";
    $("i-bahnsteig").onchange = ev => { setzeBahnsteig([zelle], ev.target.value); };
    $("i-bahnsteig-rechts").onclick = () => {
      const zellen = [];
      for (let xx = x; xx < Z.raster.spalten; xx++) {
        const q = belegtVon(xx, y);
        if (xx > x && (!q || q.art === "beschriftung" || q.art === "taste")) break;
        zellen.push(sl(xx, y));
      }
      setzeBahnsteig(zellen, $("i-bahnsteig").value || "unten");
    };
    if ($("i-ausstattung")) {
      baukastenBinden(ziel, "i-ausstattung", gleisBaukasten(gleisBei(x, y)?.kachel), zielWahl(zelle), v => {
        const ziel_ = v === "zieltaste" || v.startsWith("rangierziel");
        if (ziel_) {
          const rangier = v.startsWith("rangierziel");
          if (!Z.zieltasten[zelle] || !!Z.zieltasten[zelle].rangier !== rangier) Z.zieltasten[zelle] = {name: naechsterZielname(rangier ? "R" : "Z"), ...(rangier ? {rangier} : {})};
          if (rangier) {
            const zt = Z.zieltasten[zelle], zu = v.split("+");
            if (zu.includes("oben")) zt.oben = true; else delete zt.oben;
            if (zu.includes("gegen")) zt.gegen = true; else delete zt.gegen;
          }
        } else delete Z.zieltasten[zelle];
        if (v && !ziel_) Z.anzeiger[zelle] = v; else { delete Z.anzeiger[zelle]; delete Z.feldnamen[zelle]; }
        zeichne();
      });
    }
    eingabe("i-zt-name", v => { Z.zieltasten[zelle].name = v.trim(); });
    eingabe("i-feldname", v => { if (v.trim()) Z.feldnamen[zelle] = v.trim(); else delete Z.feldnamen[zelle]; });
    $("i-zt-weg") && ($("i-zt-weg").onclick = () => {
      delete Z.zieltasten[zelle]; delete Z.anzeiger[zelle]; delete Z.feldnamen[zelle]; zeichne();
    });
    eingabe("i-text", (v, fertig) => {
      const text = v.replace(/\\n/g, "\n").replace(/^\s+|\s+$/g, "");
      if (text) b.text = text; else if (fertig) Z.beschriftungen = Z.beschriftungen.filter(q => q !== b);
    }, () => { verlege(); zeichne(); });
    $("i-breite") && ($("i-breite").onchange = ev => {
      const breite = Math.max(1, Math.min(12, Math.round(+ev.target.value || 1)));
      for (let i = 1; i < breite; i++) {
        const q = belegtVon(x + i, y);
        if (x + i >= Z.raster.spalten || (q && q.b !== b)) { melde(`Feld ${x + i + 1} / ${y + 1} ist belegt – so breit geht es nicht`); return zeichne(); }
      }
      b.breite = breite;
      verlege(); zeichne();
    });
  }

  /** Wert der Ausstattungsauswahl eines Feldes: Rangierziel, Zieltaste oder Kachel der Ausstattung. */
  const zielWahl = zelle => Z.zieltasten[zelle]?.rangier ? ["rangierziel", Z.zieltasten[zelle].oben && "oben", Z.zieltasten[zelle].gegen && "gegen"].filter(Boolean).join("+") : Z.zieltasten[zelle] ? "zieltaste" : Z.anzeiger[zelle] || "";

  /** Das Gleisstück einer verlegten Kante in diesem Feld (oder null). */
  function gleisBei(x, y) {
    const b = belegtVon(x, y);
    return b?.art === "weg" ? A.wege[b.id].find(t => t.x === x && t.y === y) || null : null;
  }

  /** Rangierziel auf einem Gleisfeld an- oder abschalten: dort enden Rangierstraßen (keine Zugstraßen). */
  function rangierzielUmschalten(x, y) {
    const zelle = sl(x, y), t = gleisBei(x, y);
    if (!t || !Topologie.RANGIERZIEL[t.kachel]) return melde("Ein Rangierziel passt nur auf ein gerades Gleisstück");
    if (Z.zieltasten[zelle]?.rangier) delete Z.zieltasten[zelle];
    else { Z.zieltasten[zelle] = {name: naechsterZielname("R"), rangier: true}; delete Z.anzeiger[zelle]; delete Z.feldnamen[zelle]; }
    zeichne();
  }

  const gtName = k => k.replace(/^gt_/, "").replace(/^leer-(.*)$/, "leer ($1)").replace(/-/g, " / ");

  /** Felder, die ein gerades Gleis ersetzen können (Gleistaste, Erlaubnisfeld, BÜ …), nach Katalog-Gruppe. */
  function gleisAusstattung() {
    const gruppen = {};
    for (const [n, m] of Object.entries(KACHELN)) {
      const v = m.verbindungen;
      if (!m.ausstattung || v.length !== 1 || [v[0].a, v[0].b].sort().join() !== "O,W") continue;
      (gruppen[m.gruppe] ??= []).push([n, m]);
    }
    return gruppen;
  }


  // ================================================================ Baukasten: Grundform + Zusätze statt langer Liste
  // Die meisten Sonderkacheln sind eine Grundform mit Zusätzen (ohne Gleismelder, unten, mit Vorsignal …).
  // Man wählt die Grundform und schaltet die Zusätze an und aus; gewählt wird die passende vorhandene Kachel.
  const SIGNAL_ZUSATZ = {vr: "mit Vorsignal", zl: "Zusatzlicht", sh: "Sperrsignal (Hauptsperrsignal)", kl: "Kennlicht",
    mv: "Mastverlängerung", ogm: "ohne Gleismelder", wh: "Vorsignalwiederholer", ff: "für Falschfahrten",
    gr: "für Gruppensignale", "2t": "2 Tasten", "2r": "zwei Richtungen", knick: "waagerecht, Ecke oben",
    "knick-u": "waagerecht, Ecke unten"};
  const GLEIS_ZUSATZ = {abzweigend: "abzweigend", ogm: "ohne Gleismelder", unten: "unten", oben: "oben",
    aspm: "Ausfahrsperrmelder", zb: "Zentralblock", hp: "mit Hauptsignal", vr: "mit Vorsignal", mv: "Mastverlängerung",
    "2z": "zwei Zieltasten", gespiegelt: "gespiegelt", links: "für Fahrten nach links"};
  const GLEIS_ZUSATZ_IN = {"rangierziel:oben": "Tafel andere Seite", "rangierziel:gegen": "Richtung umkehren", "bue-buets72:oben": "oberstes Feld", "gleistaste:oben": "Melder oben"};
  const FAMILIEN_TITEL = {rangierziel: "Rangierziel", zieltaste: "Zieltaste", gleistaste: "Gleistaste mit Gleisverschlussmelder",
    "bue-buets72": "Bahnübergang BÜS 72 / EBÜT 80", "gleissperre": "Gleissperre"};

  function signalBaukasten() {
    return Topologie.signalformen(KACHELN).map(f => {
      const t = f.typ.replace("knick-u", "knick~u").split("-").map(x => x.replace("~", "-"));
      return {wert: f.typ, titel: f.titel, familie: t[0], zusaetze: t.slice(1), gruppe: f.gruppe.replace(/^Signale – /, ""), kachel: Object.keys(KACHELN).find(n => KACHELN[n].signal === f.typ && !KACHELN[n].links && /_O$/.test(n)) ||
        Object.keys(KACHELN).find(n => KACHELN[n].signal === f.typ)};
    });
  }

  function gleisBaukasten(kachel = "gleis_W-O") {
    const aus = [[], ["oben"], ["gegen"], ["oben", "gegen"]].map(zu => ({wert: ["rangierziel", ...zu].join("+"), titel: "Rangierziel – nur Rangierstraßen enden hier",
                   familie: "rangierziel", zusaetze: zu, gruppe: "Zieltasten", kachel: Topologie.zielKachel(kachel, {rangier: true, oben: zu.includes("oben"), gegen: zu.includes("gegen")})}));
    aus.push(
                 {wert: "zieltaste", titel: "Zieltaste – Zug- und Rangierstraßen enden hier", familie: "zieltaste", zusaetze: [], gruppe: "Zieltasten", kachel: Topologie.ZIELTASTE[kachel]});
    if (kachel !== "gleis_W-O") return aus;       // die übrige Ausstattung gibt es nur waagerecht
    const teile = (n, m) => {
      let [stamm, ri] = n.split("_");
      stamm = stamm.replace("ohne-freimeldung", "ogm").replace(/^zieltaste2$/, "zieltaste-2z");
      const t = stamm.split("-"), zusatz = x => x in GLEIS_ZUSATZ && t[0] !== "blind";
      const fam = t.filter(x => !zusatz(x)), zu = t.filter(zusatz);
      if (ri === "O-W") zu.push("gespiegelt");
      if (ri === "W") zu.push("links");
      return {familie: fam.join("-"), zusaetze: zu};
    };
    for (const [n, m] of Object.entries(KACHELN).filter(([, m]) => m.art === "anzeiger" || m.art === "blind"))
      aus.push({wert: n, titel: m.titel, ...teile(n, m), gruppe: "Zusatzanzeiger und Blindsymbole", kachel: n});
    for (const [g, liste] of Object.entries(gleisAusstattung())) for (const [n, m] of liste) {
      const x = {wert: n, titel: m.titel || n, ...teile(n, m), gruppe: g, kachel: n};
      if (x.familie === "zieltaste") x.gruppe = "Zieltasten";
      aus.push(x);
    }
    return aus;
  }

  const zusatzName = (art, fam, z) => art === "signal" ? SIGNAL_ZUSATZ[z] || z : GLEIS_ZUSATZ_IN[`${fam}:${z}`] || GLEIS_ZUSATZ[z] || z;

  /** Grundform-Auswahl und Zusatz-Schalter; `leer` = Text der Option „nichts“ (oder null). */
  function baukastenHtml(id, liste, wert, art, leer) {
    const jetzt = liste.find(o => o.wert === wert), familien = new Map();
    for (const o of liste) if (!familien.has(o.familie)) familien.set(o.familie, o);
    const famTitel = fam => {
      const nackt = liste.find(o => o.familie === fam && !o.zusaetze.length) || familien.get(fam);
      return FAMILIEN_TITEL[fam] || nackt.titel.replace(/ – .*$/, "");
    };
    const gruppen = {};
    for (const [fam, o] of familien) (gruppen[o.gruppe] ??= []).push(fam);
    const gr = Object.entries(gruppen).map(([g, l]) => ({titel: g, eintraege: l.map(fam => {
      const o = liste.find(x => x.familie === fam && !x.zusaetze.length) || familien.get(fam);
      return {wert: fam, titel: famTitel(fam), kachel: KACHELN[o.kachel] ? o.kachel : null};
    })}));
    let h = `<div class="baukasten" id="${id}">` +
      (leer ? `<div class="zusaetze"><button type="button" class="zusatz${jetzt ? "" : " an"}" aria-pressed="${!jetzt}" data-wahl="${id}" data-wert="">${esc(leer)}</button></div>` : "") +
      wahlGitter(id, gr, jetzt?.familie);
    if (jetzt) {
      const alle = [...new Set(liste.filter(o => o.familie === jetzt.familie).flatMap(o => o.zusaetze))];
      if (alle.length) h += `<div class="zusaetze" role="group" aria-label="Zusätze">` + alle.map(z => {
        const an = jetzt.zusaetze.includes(z);
        return `<button type="button" class="zusatz${an ? " an" : ""}" aria-pressed="${an}" data-zusatzwahl="${esc(z)}">${esc(zusatzName(art, jetzt.familie, z))}</button>`;
      }).join("") + `</div>`;
      h += `<p class="sub zusatz-titel">${esc(jetzt.titel)}</p>`;
    }
    return h + `</div>`;
  }

  /** Verdrahtet die Auswahl; `setze(wert)` bekommt immer eine vorhandene Kachel (oder "" für nichts). */
  function baukastenBinden(ziel, id, liste, wert, setze) {
    const jetzt = liste.find(o => o.wert === wert);
    wahlBinden(ziel, id, fam => {
      if (!fam) return setze("");
      const kandidaten = liste.filter(o => o.familie === fam);
      // Zusätze möglichst mitnehmen, sonst die schlichteste Form
      const wunsch = new Set(jetzt?.zusaetze || []);
      const abstand = o => o.zusaetze.filter(z => !wunsch.has(z)).length + [...wunsch].filter(z => !o.zusaetze.includes(z)).length;
      kandidaten.sort((a, b) => abstand(a) - abstand(b) || a.zusaetze.length - b.zusaetze.length);
      setze(kandidaten[0].wert);
    });
    if (!jetzt) return;
    ziel.querySelectorAll("[data-zusatzwahl]").forEach(b => b.onclick = () => {
      const z = b.dataset.zusatzwahl, an = !jetzt.zusaetze.includes(z);
      const wunsch = new Set(jetzt.zusaetze);
      if (an) wunsch.add(z); else wunsch.delete(z);
      const passt = liste.filter(o => o.familie === jetzt.familie && o.zusaetze.includes(z) === an);
      const abstand = o => o.zusaetze.filter(x => !wunsch.has(x)).length + [...wunsch].filter(x => !o.zusaetze.includes(x)).length;
      passt.sort((a, b) => abstand(a) - abstand(b));
      if (passt[0]) setze(passt[0].wert);
    });
  }

  /** Die Standardreihe Gruppentasten unter den Spurplan legen; das Raster wächst mit. */
  function tastenreiheEinfuegen() {
    let unten = -1;
    for (const p of Object.values(Z.platz)) unten = Math.max(unten, p.y);
    for (const weg of Object.values(A.wege || {})) for (const t of weg) unten = Math.max(unten, t.y);
    for (const zelle of [...zusatzZellen(), ...Object.keys(Z.bahnsteige)]) unten = Math.max(unten, +zelle.split(",")[1]);
    const y = unten + 2;
    const links = TASTENREIHE.links.flatMap((block, i) => i ? [null, ...block] : block);
    Z.raster.spalten = Math.max(Z.raster.spalten, links.length + 1 + TASTENREIHE.rechts.length);
    Z.raster.zeilen = Math.max(Z.raster.zeilen, y + 1);
    links.forEach((k, x) => { if (k) Z.tasten[sl(x, y)] = k; });
    TASTENREIHE.rechts.forEach((k, i) => { Z.tasten[sl(Z.raster.spalten - TASTENREIHE.rechts.length + i, y)] = k; });
    verlege(); zeichne();
    melde("Gruppentasten eingefügt – Felder anklicken zum Ändern, ziehen zum Verschieben");
  }

  function mehrfachInspektor(ziel, zellen) {
    const menge = new Set(zellen);
    const knoten = knotenIn(zellen);
    const gleis = new Set(Object.values(A.wege).flat().map(t => sl(t.x, t.y)).filter(z => menge.has(z))).size;
    const schilder = Z.beschriftungen.filter(b => menge.has(sl(b.x, b.y))).length;
    const tasten = Object.keys(Z.tasten).filter(z => menge.has(z)).length;
    const teile = [[knoten.length, "Knoten"], [gleis, "Gleisfelder"], [schilder, "Beschriftungen"], [tasten, "Gruppentasten"]]
      .filter(([n]) => n).map(([n, t]) => `${n} ${t}`);
    let h = `<div class="kopfzeile"><h2>Auswahl: ${zellen.length} Feld${zellen.length === 1 ? "" : "er"}</h2>${hilfeLink("editor-felder")}</div><p class="sub">${teile.join(" · ") || "nur leere Felder"}</p>`;
    const tastenZellen = zellen.filter(z => KACHELN[Z.tasten[z]]?.art === "gruppentaste");
    const reihen = [farbZeile(zellen), ...(tastenZellen.length ? [leistenZeile(tastenZellen)] : []),
      zeile("Bahnsteig", `<select id="i-m-bahnsteig"><option value="-">– unverändert –</option><option value="">keiner</option>${BAHNSTEIG_OPTIONEN}</select>`),
      zeile("Pfeil", pfeilAuswahl("i-m-pfeil").replace("<select id=\"i-m-pfeil\">", `<select id="i-m-pfeil"><option value="-">– unverändert –</option>`))];
    if (gleis) reihen.push(zeile("Kunstbau", kunstbauAuswahl("i-m-kunstbau").replace(`<select id="i-m-kunstbau">`, `<select id="i-m-kunstbau"><option value="-">– unverändert –</option>`)));
    h += zeilen(...reihen) + `<div class="knoepfe"><button type="button" id="i-m-weg">Auswahl aufheben</button></div>`;
    ziel.innerHTML = h;
    farbenBinden(ziel, zellen);
    leisteBinden(tastenZellen);
    $("i-m-bahnsteig").onchange = ev => { if (ev.target.value !== "-") setzeBahnsteig(zellen, ev.target.value); };
    $("i-m-pfeil").onchange = ev => { if (ev.target.value !== "-") setzePfeil(zellen, ev.target.value); };
    $("i-m-kunstbau") && ($("i-m-kunstbau").onchange = ev => {
      if (ev.target.value === "-") return;
      const gleisZellen = new Set(Object.values(A.wege).flat().filter(t => Topologie.GERADE[t.kachel]).map(t => sl(t.x, t.y)));
      setzeKunstbau(zellen.filter(z => gleisZellen.has(z) || !ev.target.value), ev.target.value);
    });
    $("i-m-weg").onclick = () => { Z.auswahl = null; zeichne(); };
  }

  /** Nächster freier Name Z<n>, nach den Gleisenden (Z1 …) und den schon vergebenen Zieltasten. */
  function naechsterZielname(vor = "Z") {
    const vergeben = new Set([...Object.values(Z.namen), ...Object.values(Z.zieltasten).map(z => z.name)]);
    let n = 1;
    while (vergeben.has(`${vor}${n}`)) n++;
    return `${vor}${n}`;
  }

  const PFEILE = [["", "keiner"], ["O oben", "→ oben"], ["O unten", "→ unten"], ["W oben", "← oben"], ["W unten", "← unten"],
                  ["WO oben", "↔ oben"], ["WO unten", "↔ unten"], ["O mitte", "→ Mitte"], ["W mitte", "← Mitte"], ["WO mitte", "↔ Mitte"]];
  const pfeilAuswahl = id => `<select id="${id}">${PFEILE.map(([w, t]) => `<option value="${w}">${t}</option>`).join("")}</select>`;
  const pfeilWert = p => p ? `${p.richtung} ${p.lage}` : "";

  function setzePfeil(zellen, wert) {
    const [richtung, lage] = wert.split(" ");
    for (const z of zellen) { if (wert) Z.pfeile[z] = {richtung, lage}; else delete Z.pfeile[z]; }
    zeichne();
  }

  /** Feldfarbe als Reihe von Farbflächen; bei mehreren Feldern ist nur eine gemeinsame Farbe markiert. */
  function farbZeile(zellen) {
    const da = new Set(zellen.map(z => Z.farben[z] || "")), jetzt = da.size === 1 ? [...da][0] : null;
    return zeile("Feldfarbe", `<div class="farben" role="group" aria-label="Feldfarbe">` + [["", "Tischgrau"], ...Object.entries(Kern.FELDFARBEN)].map(([w, t]) =>
      `<button type="button" class="farbe${w === jetzt ? " an" : ""}" aria-pressed="${w === jetzt}" aria-label="${t}" title="${t}" data-farbe="${w}">` +
      `<svg class="stelltisch" viewBox="0 0 54 34" aria-hidden="true"><rect class="${Kern.feldKlasse(w)}" width="54" height="34"/></svg></button>`).join("") + `</div>`, true);
  }
  const farbenBinden = (ziel, zellen) => ziel.querySelectorAll("[data-farbe]").forEach(b => { b.onclick = () => setzeFarbe(zellen, b.dataset.farbe); });

  function setzeFarbe(zellen, wert) {
    for (const z of zellen) { if (wert) Z.farben[z] = wert; else delete Z.farben[z]; }
    zeichne();
  }

  /** Gruppentastenfeld: bleibt es im Spurplan oder wandert es in die Leiste oben? */
  const leistenZeile = zellen => zeile("Nur im Spurplan, nicht in der Leiste oben",
    `<input type="checkbox" id="i-im-plan"${zellen.every(z => Z.nurImPlan[z]) ? " checked" : ""}>`);
  const leisteBinden = zellen => $("i-im-plan") && ($("i-im-plan").onchange = ev => {
    for (const z of zellen) { if (ev.target.checked) Z.nurImPlan[z] = true; else delete Z.nurImPlan[z]; }
    zeichne();
  });

  const KUNSTBAUTEN = [["", "keiner"], ["bruecke", "Brücke"], ["tunnel", "Tunnel – Münder an den Enden von selbst"]];
  const kunstbauAuswahl = id => `<select id="${id}">${KUNSTBAUTEN.map(([w, t]) => `<option value="${w}">${t}</option>`).join("")}</select>`;

  function setzeKunstbau(zellen, wert) {
    for (const z of zellen) { if (wert) Z.kunstbauten[z] = wert; else delete Z.kunstbauten[z]; }
    zeichne();
  }

  const MALWERKZEUGE = [["farbe:", "Tischgrau"], ...Object.entries(Kern.FELDFARBEN).map(([w, t]) => [`farbe:${w}`, t]), 
    ["bahnsteig:oben", "Bahnsteig oben"], ["bahnsteig:unten", "Bahnsteig unten"], ["bahnsteig:beide", "Bahnsteig beide"],
    ["bahnsteig:links", "Bahnsteig links"], ["bahnsteig:rechts", "Bahnsteig rechts"], ["kunstbau:bruecke", "Brücke"],
    ["kunstbau:tunnel", "Tunnel"], ["radierer", "Radierer"]];

  /** Ein Feld im Malmodus: Bahnsteighälften ergänzen sich (oben + unten = beide); Kunstbau nur auf geradem Gleis. */
  function maleFeld(zelle) {
    const k = sl(zelle.x, zelle.y), [art, wert] = malWerkzeug.split(":");
    if (art === "radierer") { delete Z.bahnsteige[k]; delete Z.kunstbauten[k]; delete Z.farben[k]; return true; }
    if (art === "farbe") { if (wert) Z.farben[k] = wert; else delete Z.farben[k]; return true; }
    if (art === "bahnsteig") {
      const alt = Z.bahnsteige[k];
      Z.bahnsteige[k] = (alt === "oben" && wert === "unten") || (alt === "unten" && wert === "oben") ? "beide" : alt === "beide" && wert !== "links" && wert !== "rechts" ? "beide" : wert;
      return true;
    }
    const b = belegtVon(zelle.x, zelle.y), gleis = b?.art === "weg" ? A.wege[b.id].find(t => t.x === zelle.x && t.y === zelle.y) : null;
    if (!gleis || !Topologie.GERADE[gleis.kachel]) return false;
    Z.kunstbauten[k] = wert;
    return true;
  }

  function setzeBahnsteig(zellen, wert) {
    for (const z of zellen) { if (wert) Z.bahnsteige[z] = wert; else delete Z.bahnsteige[z]; }
    zeichne();
  }

  // ================================================================ Prüfung
  function pruefung() {
    punkte = [];
    if (!A.topo) return;
    if (A.orient?.konfliktKehrschleife) punkte.push(["fehler", "Kehrschleife ohne Schnitt – eine Verbindung im Kreis schneiden", {art: "kante", id: A.orient.konfliktKehrschleife[0]}]);
    if (A.orient?.konflikt && A.orient.art === "kreis") punkte.push(["warn", "Oval ohne Schnitt – das Gleis läuft in U-Bögen herum", {art: "kante", id: A.orient.konflikt[0]}]);
    const unplatziert = Object.keys(A.topo.knoten).filter(id => !Z.platz[id]);
    if (unplatziert.length) punkte.push(["warn", `${unplatziert.length} Knoten in der Ablage`, {art: "knoten", id: unplatziert[0]}]);
    for (const [kid, grund] of Object.entries(A.offen)) {
      if (grund === "unplatziert") continue;
      const e = A.topo.kanten[kid];
      punkte.push(["fehler", `${name(e.a.knoten)} ↔ ${name(e.b.knoten)}: ${GRUND[grund]}`, {art: "kante", id: kid}]);
    }
    for (const k of Object.values(A.topo.knoten)) {
      if (["weiche", "dreiweg", "dkw", "ekw", "signal"].includes(k.typ) && !(Z.adressen[k.id] || []).length) {   // -1 (virtuell) zählt als Adresse
        punkte.push(["warn", `${TYPNAME[k.typ]} ${name(k.id)} hat keine Adresse`, {art: "knoten", id: k.id}]);
      }
      if (!wahl(k.id)) punkte.push(["fehler", `${TYPNAME[k.typ]} ${name(k.id)}: keine passende Kachel`, {art: "knoten", id: k.id}]);
    }
    const pl = protokollLage();
    if (pl.falsch.length) punkte.push(["warn", `Decoder kann nur MM, steht aber auf DCC: ${pl.falsch.map(g => `${g.typ} ${g.name}`).join(", ")}`, pl.falsch[0].auswahl]);
    if (pl.gemischt) {
      const w = pl.mm.length < pl.dcc.length ? pl.mm : pl.dcc;
      punkte.push(["warn", `MM und DCC gemischt (${pl.mm.length} × MM, ${pl.dcc.length} × DCC) – die Mobile Station schaltet Magnetartikel nur in einem Format`, w[0].auswahl]);
    }
    for (const [schl, liste] of doppelteAdressen()) {
      const [p, adr] = schl.split(":");
      punkte.push(["warn", `Adresse ${p.toUpperCase()} ${adr} doppelt: ${liste.map(g => `${g.typ} ${g.name}`).join(" und ")}`, liste[0].auswahl]);
    }
    for (const k of A.kreuzungen || []) {
      const f = Topologie.kreuzungsfeld(A.wege, k, Z.obenLiegt);
      punkte.push(f.ueberfuehrung
        ? ["hinweis", `${kantenName(f.kante)} führt in Feld ${k.x + 1} / ${k.y + 1} über ${kantenName(f.unten)} – als Überführung gezeichnet`, {art: "kante", id: f.kante}]
        : ["warn", `${kantenName(f.kante)} überdeckt ${kantenName(f.unten)} in Feld ${k.x + 1} / ${k.y + 1} – dort ist das untere Gleis ` +
                   `im Stelltisch unterbrochen, keine Fahrstraße kommt durch; Knoten verschieben oder Wegpunkt setzen`, {art: "kante", id: f.kante}]);
    }
    for (const h of Z.basis.hinweise || []) punkte.push(["warn", h, null]);
    if (!punkte.length) punkte.push(["ok", "Alles platziert und verlegt", null]);
  }

  // ================================================================ Bearbeiten
  function merkeWahl(id, v) { Z.wahlKachel[id] = v.kachel; Z.wahlKachel[id + "|anker"] = v.anker; }

  function spiegeln(id, still = false) {
    const liste = A.varianten[id] || [], w = basisWahl(id);
    if (!w || liste.length < 2) return;
    merkeWahl(id, Topologie.gespiegelt(liste, w));
    if (!still) { verlege(); zeichne(); }
  }

  function naechsteForm(id, still = false) {
    const liste = A.varianten[id] || [], w = basisWahl(id);
    if (!w || liste.length < 2) return;
    merkeWahl(id, liste[(liste.indexOf(w) + 1) % liste.length]);
    if (!still) { verlege(); zeichne(); }
  }

  /** Jede Zeichnung, die der Knoten haben kann – Form × Drehung, jede nur einmal. */
  function lagen(id) {
    const k = A.topo?.knoten[id], aus = [], gesehen = new Set();
    if (!k) return aus;
    for (const v of A.varianten[id] || []) {
      for (let s = 0; s < 8; s++) {
        const t = s ? Topologie.drehVariante(k, v, s, KACHELN) : v;
        const key = t && t.kachel + JSON.stringify(t.anker);
        if (!t || gesehen.has(key)) continue;
        gesehen.add(key);
        aus.push({basis: v, schritte: s, kachel: t.kachel, anker: t.anker, key});
      }
    }
    return aus;
  }
  const lageKey = w => w ? w.kachel + JSON.stringify(w.anker) : null;

  function setzeLage(id, l) {
    merkeWahl(id, l.basis);
    if (l.schritte) Z.drehung[id] = l.schritte; else delete Z.drehung[id];
  }

  const PKT = {O: [54, 17], W: [0, 17], N: [27, 0], S: [27, 34], NO: [54, 0], NW: [0, 0], SO: [54, 34], SW: [0, 34]};
  const PFEIL_NAME = {ende: "ohne Pfeil", ab: "ablaufend", zu: "zulaufend", beide: "eingleisig"};
  const MERKMALE = ["bauform", "pfeil", "ziel", "melder", "links"];

  /** Was eine Lage ausmacht: Weg (welcher Anschluss wohin zeigt) und die Merkmale der Kachel. */
  function lageMerkmale(l) {
    const m = KACHELN[l.kachel] || {}, t = l.kachel.split("_")[0].split("-");
    const nimm = x => { const i = t.indexOf(x); if (i < 0) return false; t.splice(i, 1); return true; };
    const f = {ziel: nimm("ziel"), melder: !nimm("ogm"), links: nimm("links")};
    f.pfeil = m.art === "anschluss" ? (nimm("zu") ? "zu" : nimm("beide") ? "beide" : nimm("ende") ? "ende" : "ab") : "";
    nimm("steil"); nimm("y");
    f.bauform = t.join("-");
    f.weg = JSON.stringify(l.anker) + (m.offen ? "|" + m.offen : "");
    return f;
  }

  /** Nur das Gleisband einer Kachel, beim Signal mit einem Pfeil in Fahrtrichtung. */
  function wegBild(k, l) {
    let h = (KACHELN[l.kachel].svg.match(/<polyline class="band"[^>]*\/>/g) || []).join("");
    const m = KACHELN[l.kachel];
    if (m.art === "anschluss" && PKT[m.offen]) {          // Pfeil zum offenen Ende: hier verlässt das Gleis den Tisch
      const [nx, ny] = PKT[m.offen], dx = nx - 27, dy = ny - 17, n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n;
      const sx = 27 + dx * 0.9, sy = 17 + dy * 0.9, bx = sx - ux * 11, by = sy - uy * 11;
      h += `<polygon class="weg-pfeil" points="${sx},${sy} ${bx - uy * 6},${by + ux * 6} ${bx + uy * 6},${by - ux * 6}"/>`;
    }
    if (k.typ === "signal") {
      const von = PKT[l.anker[k.signal.vorwaerts ? "a" : "b"]], nach = PKT[l.anker[k.signal.vorwaerts ? "b" : "a"]];
      if (von && nach) {
        const dx = nach[0] - von[0], dy = nach[1] - von[1], n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n;
        const sx = von[0] + dx * 0.78, sy = von[1] + dy * 0.78, bx = sx - ux * 11, by = sy - uy * 11;
        h += `<polygon class="weg-pfeil" points="${sx},${sy} ${bx - uy * 6},${by + ux * 6} ${bx + uy * 6},${by - ux * 6}"/>`;
      }
    }
    return h;
  }

  /** So sieht es auf dem Tisch aus – steht immer ganz oben im Seitenfeld. */
  const vorschauOben = (kachel, text) => kachel && KACHELN[kachel] ? `<div class="vorschau vorschau-oben"><svg class="vorschau-kachel stelltisch" viewBox="0 0 54 34">` +
    `${Kern.hintergrund(0, 0, KACHELN[kachel].feld || "feld")}${KACHELN[kachel].svg}</svg><p class="sub">${esc(text ?? KACHELN[kachel].titel ?? "")}</p></div>` : "";
  const kachelSvg = (kachel, innen) => `<svg class="stelltisch" viewBox="0 0 54 34">${Kern.hintergrund(0, 0, KACHELN[kachel]?.feld || "feld")}${innen ?? KACHELN[kachel]?.svg ?? ""}</svg>`;

  const WEICHENARTIG = new Set(["weiche", "dreiweg", "dkw", "ekw", "kreuzung"]);

  const AUSFUEHRUNGEN = {"": "gewöhnlich", schluessel: "Schlüsselweiche", awanst: "Anschlussweiche", schutz: "Schutzweiche"};

  /**
   * Weichen und Kreuzungen: Bauform als Bild, gezeichnet in der jetzigen Drehung; Seite, Ausführung und Gleismelder
   * einzeln darunter. Jede Wahl behält von den anderen Eigenschaften so viel wie möglich. Gedreht wird mit den Knöpfen darüber.
   */
  function typWahl(alle, jetztKey) {
    const ls = alle.map((l, i) => ({...l, i, typ: Topologie.typSchluessel(l), form: Topologie.bauform(l.kachel), seite: Topologie.abzweigSeite(KACHELN[l.kachel]),
      ausf: KACHELN[l.kachel].ausfuehrung || "", melder: KACHELN[l.kachel].freimeldung !== false}));
    const jetzt = ls.find(l => l.key === jetztKey) || ls[0];
    // Wie nah eine Lage der jetzigen ist: gleiche Eigenschaften, dann Anschlüsse in dieselbe Richtung (Spitze zählt am meisten)
    const naehe = l => Object.keys(jetzt.anker).reduce((s, p, n) => {
      const [ax, ay] = PKT[l.anker[p]], [bx, by] = PKT[jetzt.anker[p]], x = ax - 27, y = ay - 17, u = bx - 27, v = by - 17;
      return s + (n ? 1 : 3) * (x * u + y * v) / (Math.hypot(x, y) * Math.hypot(u, v));
    }, (l.ausf === jetzt.ausf ? 40 : 0) + (l.melder === jetzt.melder ? 20 : 0) + (l.seite === jetzt.seite ? 10 : 0));
    const beste = filter => ls.filter(filter).reduce((a, b) => !a || naehe(b) > naehe(a) + 1e-6 ? b : a, null);
    const haken = (l, an, text) => `<label class="schalter facette"><input type="checkbox" data-kachellage="${l.i}"${an ? " checked" : ""}> ${text}</label>`;
    const name = l => { const g = Object.entries(KACHELN).find(([n]) => n.split("_")[0] === l.form); return g?.[1].titel || l.form; };

    let h = "";
    const formen = [...new Set(ls.map(l => l.form))];
    if (formen.length > 1) h += `<div class="wahl-gitter" role="radiogroup" aria-label="Bauform">` + formen.map(f => {
      const an = f === jetzt.form, l = an ? jetzt : beste(q => q.form === f);
      return `<button type="button" role="radio" class="wahl${an ? " an" : ""}" aria-checked="${an}" data-kachellage="${l.i}">${kachelSvg(l.kachel)}<span>${esc(name(l))}</span></button>`;
    }).join("") + `</div>`;

    // Dieselbe Bauform seitenverkehrt: bei Weichen die Seite des Abzweigs, sonst welcher Strang wo liegt
    const typen = [...new Set(ls.filter(l => l.form === jetzt.form).map(l => l.typ))];
    const andere = typen.length > 1 && beste(l => l.form === jetzt.form && l.typ === typen[(typen.indexOf(jetzt.typ) + 1) % typen.length]);
    if (andere) h += haken(andere, jetzt.seite ? jetzt.seite === "links" : jetzt.typ !== typen[0], jetzt.seite ? "Abzweig nach links" : "Gespiegelt");

    const hier = l => l.typ === jetzt.typ && JSON.stringify(l.anker) === JSON.stringify(jetzt.anker);
    const ausf = Object.keys(AUSFUEHRUNGEN).filter(a => ls.some(l => hier(l) && l.ausf === a));
    if (ausf.length > 1) h += `<div class="facette"><div class="facette-titel">Ausführung</div><div class="zusaetze" role="radiogroup" aria-label="Ausführung">` + ausf.map(a => {
      const an = a === jetzt.ausf;
      return `<button type="button" role="radio" class="zusatz${an ? " an" : ""}" aria-checked="${an}" data-kachellage="${beste(l => hier(l) && l.ausf === a).i}">${AUSFUEHRUNGEN[a]}</button>`;
    }).join("") + `</div></div>`;
    const ohne = beste(l => hier(l) && l.ausf === jetzt.ausf && l.melder !== jetzt.melder);
    if (ohne) h += haken(ohne, jetzt.melder, "Gleismelder (Freimeldung)");
    return h;
  }

  /** Lage in Schritten: erst der Weg, dann Zieltaste, Pfeil, Bauform … – nur was es hier wirklich zur Wahl gibt. */
  function lagenWahl(k, alle, jetztKey) {
    const ls = alle.map((l, i) => ({...l, i, f: lageMerkmale(l)}));
    const jetzt = ls.find(l => l.key === jetztKey) || ls[0];
    const abstand = l => MERKMALE.filter(f => l.f[f] !== jetzt.f[f]).length;
    const beste = filter => ls.filter(filter).sort((a, b) => abstand(a) - abstand(b))[0];
    const wege = [...new Set(ls.map(l => l.f.weg))];
    let h = "";
    if (wege.length > 1) {
      h += `<div class="facette"><div class="facette-titel">${k.typ === "signal" ? "Gleis und Fahrtrichtung" : k.typ === "anschluss" ? "Gleisverlauf – Pfeil zeigt zum Tischrand" : "Gleisverlauf"}</div><div class="wahl-gitter" role="radiogroup">` +
        wege.map((w, n) => {
          const l = beste(q => q.f.weg === w), an = w === jetzt.f.weg;
          return `<button type="button" role="radio" class="wahl${an ? " an" : ""}" aria-checked="${an}" aria-label="Verlauf ${n + 1}" data-kachellage="${l.i}">${kachelSvg(l.kachel, wegBild(k, l))}</button>`;
        }).join("") + `</div></div>`;
    }
    const hier = ls.filter(l => l.f.weg === jetzt.f.weg);
    const werte = f => [...new Set(hier.map(l => l.f[f]))];
    const ziel = (f, v) => beste(l => l.f.weg === jetzt.f.weg && l.f[f] === v);
    const schalter = (f, text) => {
      const l = ziel(f, !jetzt.f[f]);
      return `<label class="schalter facette"><input type="checkbox" data-kachellage="${l.i}"${jetzt.f[f] ? " checked" : ""}> ${text}</label>`;
    };
    const segmente = (f, titel, name) => `<div class="facette"><div class="facette-titel">${titel}</div><div class="zusaetze" role="radiogroup">` +
      werte(f).map(v => { const an = v === jetzt.f[f]; return `<button type="button" role="radio" class="zusatz${an ? " an" : ""}" aria-checked="${an}" data-kachellage="${ziel(f, v).i}">${esc(name(v))}</button>`; }).join("") +
      `</div></div>`;
    if (werte("pfeil").length > 1) h += segmente("pfeil", "Richtungspfeil", v => PFEIL_NAME[v] || v);
    if (werte("ziel").length > 1) h += schalter("ziel", "Zieltaste – Fahrstraßen können hier enden");
    if (werte("links").length > 1) h += segmente("links", "Signal steht", v => v ? "links vom Gleis" : "rechts vom Gleis");
    if (werte("melder").length > 1) h += schalter("melder", "Gleismelder (Freimeldung)");
    if (werte("bauform").length > 1) h += segmente("bauform", "Bauform", v => (KACHELN[ziel("bauform", v).kachel].titel || v).replace(/, (linksstehend|ohne Gleismelder)$/, ""));
    const rest = hier.filter(l => MERKMALE.every(f => l.f[f] === jetzt.f[f]));
    if (rest.length > 1) {
      h += `<div class="facette"><div class="facette-titel">Variante</div><div class="wahl-gitter">` + rest.map(l =>
        `<button type="button" class="wahl${l.key === jetzt.key ? " an" : ""}" aria-pressed="${l.key === jetzt.key}" data-kachellage="${l.i}">${kachelSvg(l.kachel)}</button>`).join("") + `</div></div>`;
    }
    return h;
  }

  /** Kachel-Gitter mit Gruppen-Reitern: ein Reiter je Gruppe, darunter die Kacheln mit Namen. */
  function wahlGitter(name, gruppen, aktiv) {
    const offen = gruppen.find(g => g.eintraege.some(e => e.wert === aktiv)) || gruppen[0];
    let h = "";
    if (gruppen.length > 1) h += `<select class="wahl-reiter" data-reiter="${name}" aria-label="Gruppe">` + gruppen.map((g, i) =>
      `<option value="${name}:${i}"${g === offen ? " selected" : ""}>${esc(g.titel)} (${g.eintraege.length})</option>`).join("") + `</select>`;
    return h + gruppen.map((g, i) => `<div class="wahl-gitter" data-gitter="${name}:${i}"${g === offen ? "" : " hidden"}>` + g.eintraege.map(e =>
      `<button type="button" class="wahl${e.wert === aktiv ? " an" : ""}" aria-pressed="${e.wert === aktiv}" data-wahl="${name}" data-wert="${esc(e.wert)}"${e.hinweis ? ` title="${esc(e.hinweis)}"` : ""}>` +
      `${e.kachel ? kachelSvg(e.kachel) : `<svg class="stelltisch" viewBox="0 0 54 34">${Kern.hintergrund(0, 0, "feld")}${e.bild || ""}</svg>`}<span>${esc(e.titel)}</span></button>`).join("") + `</div>`).join("");
  }

  function wahlBinden(ziel, name, setze) {
    const reiter = ziel.querySelector(`[data-reiter="${name}"]`);
    if (reiter) reiter.onchange = () => ziel.querySelectorAll(`[data-gitter^="${name}:"]`).forEach(g => { g.hidden = g.dataset.gitter !== reiter.value; });
    ziel.querySelectorAll(`[data-wahl="${name}"]`).forEach(b => b.onclick = () => setze(b.dataset.wert));
  }

  /** Wohin die Anschlüsse des Knotens zeigen sollten: zu den Ankerpunkten der Nachbarn auf dem Tisch (in mm). */
  function nachbarRichtungen(id) {
    const p = Z.platz[id], r = [];
    if (!p) return r;
    for (const e of Object.values(A.topo.kanten)) {
      for (const [hier, dort] of [[e.a, e.b], [e.b, e.a]]) {
        const q = Z.platz[dort.knoten];
        if (hier.knoten !== id || dort.knoten === id || !q) continue;
        const [ax, ay] = ANKERPUNKT[wahl(dort.knoten)?.anker?.[dort.port]] || [FB / 2, FH / 2];
        const dx = (q.x - p.x) * FB + ax - FB / 2, dy = (q.y - p.y) * FH + ay - FH / 2;
        if (dx || dy) r.push({port: hier.port, dx, dy});
      }
    }
    return r;
  }

  /** Wie gut eine Lage zu den Nachbarn passt: Summe der Kosinusse zwischen Anschluss und Nachbar. */
  function passtZuNachbarn(l, ziele) {
    let w = 0;
    for (const z of ziele) {
      const a = ANKERPUNKT[l.anker[z.port]];
      if (!a) continue;
      const ax = a[0] - FB / 2, ay = a[1] - FH / 2;
      w += (ax * z.dx + ay * z.dy) / (Math.hypot(ax, ay) * Math.hypot(z.dx, z.dy) || 1);
    }
    return w;
  }

  /** Automatisch drehen: jede Weiche, jedes Signal so, dass die Anschlüsse zu den Nachbarn auf dem Tisch zeigen. */
  function ausrichten(ids, still = false) {
    let geaendert = 0, ohneNachbarn = 0;
    for (const id of ids) {
      const ziele = nachbarRichtungen(id), alle = lagen(id);
      if (!ziele.length) { ohneNachbarn++; continue; }
      if (alle.length < 2) continue;
      const jetzt = lageKey(wahl(id));
      let beste = alle.find(l => l.key === jetzt) || alle[0], wert = passtZuNachbarn(beste, ziele);
      for (const l of alle) { const w = passtZuNachbarn(l, ziele); if (w > wert + 1e-6) { beste = l; wert = w; } }
      if (beste.key !== jetzt) { setzeLage(id, beste); geaendert++; }
    }
    if (still) return geaendert;
    verlege(); zeichne();
    if (geaendert) melde(ids.length === 1 ? `${name(ids[0])}: zu den Nachbarn ausgerichtet` : `${geaendert} Knoten ausgerichtet`);
    else melde(ohneNachbarn === ids.length ? "Noch kein Nachbar auf dem Tisch – erst die Nachbarn platzieren" : "Passt schon zu den Nachbarn");
    return geaendert;
  }

  /** Für mehrere Knoten auf einmal: nur wer mehr als eine Form hat, ändert sich. */
  function fuerAlle(ids, tun) {
    for (const id of ids) tun(id, true);
    verlege(); zeichne();
  }

  /**
   * In 45°-Schritten drehen: jeder Anschluss rückt eine Ecke bzw. Kante weiter. Lagen, für die der
   * Kachelsatz die Form nicht hat, werden übersprungen (eine Y-Weiche dreht so in 90°-Schritten).
   */
  function drehen45(ids, richtung = 1) {
    ids = ids.filter(id => A.topo?.knoten[id]);
    if (!ids.length) return;
    const fest = [];
    for (const id of ids) {
      const basis = basisWahl(id), jetzt = Z.drehung[id] || 0;
      let neu = jetzt;
      for (let schritt = 1; schritt <= 8; schritt++) {
        const n = ((jetzt + richtung * schritt) % 8 + 8) % 8;
        if (!n || Topologie.drehVariante(A.topo.knoten[id], basis, n, KACHELN)) { neu = n; break; }
      }
      if (neu === jetzt) fest.push(id);
      if (neu) Z.drehung[id] = neu; else delete Z.drehung[id];
    }
    verlege(); zeichne();
    if (fest.length === ids.length) return melde("Diese Form gibt es im Kachelsatz nur in einer Lage");
    melde(ids.length === 1 ? `${name(ids[0])}: um ${(Z.drehung[ids[0]] || 0) * 45}° gedreht` : `${ids.length - fest.length} Knoten gedreht`);
  }

  /** Geraden und abzweigenden Strang tauschen – nur die Zeichnung; Befehle und Hp 1/Hp 2 folgen dem Planer. */
  function tauschen(ids) {
    ids = ids.filter(id => A.topo?.knoten[id]?.typ === "weiche");
    if (!ids.length) return melde("Stränge tauschen geht nur bei Weichen");
    const g = new Set(Z.getauscht);
    for (const id of ids) { if (g.has(id)) g.delete(id); else g.add(id); delete Z.wahlKachel[id]; delete Z.wahlKachel[id + "|anker"]; }
    Z.getauscht = [...g];
    aktualisiere();
    melde(ids.length === 1 ? `${name(ids[0])}: ${g.has(ids[0]) ? "Abzweig gerade gezeichnet" : "Stränge wie im Planer"}` : `${ids.length} Weichen getauscht`);
  }

  /**
   * Fahrtrichtung durch die Knoten umkehren: West- und Ostanschlüsse tauschen, der Abzweig bleibt
   * oben bzw. unten. Wer einen ganzen Rückweg umkehrt, bekommt die U-Bögen genau an dessen Enden.
   */
  function umkehren(ids) {
    ids = ids.filter(id => A.topo?.knoten[id]);
    if (!ids.length) return;
    const gedreht = new Set(Z.gedreht);
    for (const id of ids) {
      if (gedreht.has(id)) gedreht.delete(id); else gedreht.add(id);
      if (A.orient?.kippen && id in A.orient.kippen) A.orient.kippen[id] ^= 1;
      const w = basisWahl(id);
      if (w) {
        Z.wahlKachel[id + "|anker"] = Object.fromEntries(Object.entries(w.anker).map(([p, a]) => [p, SPIEGEL_X[a]]));
        delete Z.wahlKachel[id];
      }
    }
    Z.gedreht = [...gedreht];
    aktualisiere();
    melde(ids.length === 1 ? `${name(ids[0])}: Fahrtrichtung umgekehrt` : `${ids.length} Knoten umgekehrt`);
  }

  function inDieAblage(id, still = false) {
    delete Z.platz[id];
    delete Z.ablage[id];
    if (still) return;
    verlege(); zeichne();
    meldeUndo(`${name(id)} liegt jetzt in der Ablage`);
  }
  function mehrInDieAblage(ids) {
    ids = ids.filter(id => Z.platz[id]);
    if (!ids.length) return;
    for (const id of ids) inDieAblage(id, true);
    Z.auswahl = null;
    verlege(); zeichne();
    meldeUndo(ids.length === 1 ? `${name(ids[0])} liegt jetzt in der Ablage` : `${ids.length} Knoten liegen jetzt in der Ablage`);
  }

  function schnittEntfernen(kante) {
    const rest = Z.schnitte.filter(s => s.kante !== kante);
    const wende = [...Z.wende];
    const probe = () => { const t = Topologie.mitSchnitten(Z.basis, rest); return Topologie.orientiere(t, {}, wendeMenge(t, wende)); };
    let ergebnis = probe();
    if (ergebnis.art === "kehrschleife") { wende.push(kante); ergebnis = probe(); }
    if (ergebnis.art === "kehrschleife") return melde("Ohne diesen Schnitt bleibt eine weitere Kehrschleife ungelöst");
    Z.schnitte = rest;
    Z.wende = wende;
    Z.auswahl = {art: "kante", id: kante};
    aktualisiere();
    melde(wende.includes(kante) ? "Kehrschleife wird als liegendes U verlegt" :
          ergebnis.art === "kreis" ? "Oval ohne Schnitt – das Gleis läuft in U-Bögen herum (Platz lassen!)" : "Schnitt entfernt");
  }

  function entferneWegpunkt(kid, i) {
    const liste = (Z.wegpunkte[kid] || []).filter((_, j) => j !== i);
    if (liste.length) Z.wegpunkte[kid] = liste; else delete Z.wegpunkte[kid];
    Z.auswahl = {art: "kante", id: kid};
    verlege(); zeichne();
    melde(`Wegpunkt ${i + 1} entfernt`);
  }

  // ---------------------------------------------------------------- Mehrfachauswahl
  const knotenIn = zellen => { const m = new Set(zellen); return Object.keys(Z.platz).filter(id => m.has(sl(Z.platz[id].x, Z.platz[id].y))); };
  const TEILE = ["platz", "beschriftungen", "tasten", "nurImPlan", "farben", "bahnsteige", "pfeile", "zieltasten", "anzeiger", "kunstbauten", "wegpunkte", "fixiert", "decoderTyp"];
  const schnappschuss = () => JSON.parse(JSON.stringify(Object.fromEntries(TEILE.map(t => [t, Z[t]]))));
  const zurueck = stand => { for (const t of TEILE) Z[t] = JSON.parse(JSON.stringify(stand[t])); };

  /** Felder, die der Auswahl entsprechen – für Umschalt+Klick aus einer Einzelauswahl. */
  function auswahlZellen(a = Z.auswahl) {
    if (!a) return [];
    if (a.art === "mehrfach") return a.zellen.slice();
    if (a.art === "knoten" && Z.platz[a.id]) return [sl(Z.platz[a.id].x, Z.platz[a.id].y)];
    if (a.art === "feld") return [sl(a.x, a.y)];
    if (a.art === "kante" && a.zelle) return [sl(a.zelle.x, a.zelle.y)];
    return [];
  }

  /**
   * Alles in den Zellen um dx, dy verschieben: Knoten, Beschriftungen, Gruppentasten, Bahnsteige,
   * Pfeile, Zieltasten und Wegpunkte. Gleise werden neu verlegt. Ergebnis: die verschobene Auswahl –
   * ohne leere Felder, die jetzt auf fremdem Inhalt lägen – oder null, wenn etwas nicht hinpasst;
   * dann bleibt alles, wie es war.
   */
  function verschiebeZellen(zellen, dx, dy) {
    const menge = new Set(zellen);
    const drin = (x, y) => menge.has(sl(x, y));
    const imRaster = (x, y) => x >= 0 && y >= 0 && x < Z.raster.spalten && y < Z.raster.zeilen;
    const zellenVon = b => Array.from({length: b.breite || 1}, (_, i) => [b.x + i, b.y]);
    const xy = zelle => zelle.split(",").map(Number);
    const schilder = Z.beschriftungen.filter(b => zellenVon(b).some(([x, y]) => drin(x, y)));
    const bleibt = new Set();
    for (const p of Object.values(Z.platz)) if (!drin(p.x, p.y)) bleibt.add(sl(p.x, p.y));
    for (const b of Z.beschriftungen) if (!schilder.includes(b)) for (const [x, y] of zellenVon(b)) bleibt.add(sl(x, y));
    for (const zelle of Object.keys(Z.tasten)) if (!menge.has(zelle)) bleibt.add(zelle);
    const ziele = [];
    for (const p of Object.values(Z.platz)) if (drin(p.x, p.y)) ziele.push([p.x + dx, p.y + dy, true]);
    for (const b of schilder) for (const [x, y] of zellenVon(b)) ziele.push([x + dx, y + dy, true]);
    for (const zelle of Object.keys(Z.tasten)) if (menge.has(zelle)) { const [x, y] = xy(zelle); ziele.push([x + dx, y + dy, true]); }
    for (const art of ["bahnsteige", "pfeile", "farben", "zieltasten", "anzeiger", "kunstbauten"]) {
      for (const zelle of Object.keys(Z[art])) if (menge.has(zelle)) { const [x, y] = xy(zelle); ziele.push([x + dx, y + dy, false]); }
    }
    for (const liste of Object.values(Z.wegpunkte)) for (const q of liste) if (drin(q.x, q.y)) ziele.push([q.x + dx, q.y + dy, false]);
    if (ziele.some(([x, y, fest]) => !imRaster(x, y) || (fest && bleibt.has(sl(x, y))))) return null;
    const getragen = new Set(ziele.filter(([, , fest]) => fest).map(([x, y]) => sl(x, y)));
    const auswahl = zellen.map(z => { const [x, y] = xy(z); return sl(x + dx, y + dy); })
      .filter(z => { const [x, y] = xy(z); return imRaster(x, y) && (getragen.has(z) || !bleibt.has(z)); });

    for (const [id, p] of Object.entries(Z.platz)) if (drin(p.x, p.y)) Z.platz[id] = {x: p.x + dx, y: p.y + dy};
    for (const b of schilder) { b.x += dx; b.y += dy; }
    for (const art of ["tasten", "nurImPlan", "farben", "bahnsteige", "pfeile", "zieltasten", "anzeiger", "kunstbauten"]) {
      const neu = {};
      for (const [zelle, wert] of Object.entries(Z[art])) if (!menge.has(zelle)) neu[zelle] = wert;
      for (const [zelle, wert] of Object.entries(Z[art])) if (menge.has(zelle)) { const [x, y] = xy(zelle); neu[sl(x + dx, y + dy)] = wert; }
      Z[art] = neu;
    }
    for (const [kid, liste] of Object.entries(Z.wegpunkte)) {
      Z.wegpunkte[kid] = liste.map(q => drin(q.x, q.y) ? {x: q.x + dx, y: q.y + dy} : q);
    }
    for (const [kid, weg] of Object.entries(Z.fixiert)) {
      const teil = weg.filter(t => drin(t.x, t.y)).length;
      if (teil === weg.length) Z.fixiert[kid] = weg.map(t => ({...t, x: t.x + dx, y: t.y + dy}));
      else if (teil) delete Z.fixiert[kid];
    }
    return auswahl;
  }

  function verschiebeAuswahl(dx, dy) {
    const zellen = verschiebeZellen(Z.auswahl.zellen, dx, dy);
    if (!zellen) return melde("Dort ist kein Platz für die Auswahl");
    Z.auswahl = {art: "mehrfach", zellen};
    verlege(); zeichne();
  }

  /** Alle Felder mit Inhalt. */
  function alleZellen() {
    const zellen = new Set([...Object.values(Z.platz).map(p => sl(p.x, p.y)), ...zusatzZellen(),
      ...Object.keys(Z.bahnsteige), ...Object.keys(Z.pfeile), ...Object.keys(Z.farben), ...Object.values(A.wege).flat().map(t => sl(t.x, t.y))]);
    return [...zellen];
  }

  function verschiebe(id, dx, dy) {
    const p = Z.platz[id];
    if (!p) return;
    const x = p.x + dx, y = p.y + dy;
    if (x < 0 || y < 0 || x >= Z.raster.spalten || y >= Z.raster.zeilen) return;
    const belegt = belegtVon(x, y, id);
    if (belegt && belegt.art !== "weg") return;
    Z.platz[id] = {x, y};
    verlege(); zeichne();
  }

  function allesAnordnen() {
    if (!A.topo || !A.orient?.seite) return;
    const auswahl = {};
    for (const id of Object.keys(A.topo.knoten)) { const w = wahl(id); if (w) auswahl[id] = w; }
    const lage = Topologie.vorschlagAnordnung(A.topo, A.orient.seite, auswahl, {erstzeile: 1});
    Z.platz = {};
    for (const [id, p] of Object.entries(lage)) Z.platz[id] = {x: p.x, y: p.y};
    Z.fixiert = {};
    einpassen(false);
    aktualisiere();
    startAnsicht();
    meldeUndo("Alle Knoten neu angeordnet");
  }

  function einpassen(neuZeichnen = true) {
    let spalten = 8, zeilen = 4;
    for (const p of Object.values(Z.platz)) { spalten = Math.max(spalten, p.x + 2); zeilen = Math.max(zeilen, p.y + 2); }
    for (const zelle of [...zusatzZellen(), ...Object.keys(Z.farben)]) { const [x, y] = zelle.split(",").map(Number); spalten = Math.max(spalten, x + 1); zeilen = Math.max(zeilen, y + 1); }
    Z.raster = {spalten, zeilen};
    if (neuZeichnen) { verlege(); zeichne(); startAnsicht(); }
  }

  // ---------------------------------------------------------------- Ansicht: Zoom und Verschieben
  const ZOOM_MIN = 0.15, ZOOM_MAX = 6;
  const gesamtB = () => tischB() + 12, gesamtH = () => tischH() + 12;
  let ablageZoom = 0;               // 0 = noch nicht eingepasst
  /** Zwei Flächen, jede mit eigenem Zoom: der Tisch (plan) und die Ablage. */
  const FLAECHE = {
    plan: {rahmen: () => $("plan"), svg: () => $("welt-svg"), zoom: () => Z.zoom},
    ablage: {rahmen: () => $("ablage-plan"), svg: () => $("ablage-svg"), zoom: () => ablageZoom},
  };
  function wendeZoomAn() {
    $("welt-svg").style.width = `${gesamtB() * Z.zoom}px`;
    if (!ablageZoom) einpassenAblage(); else $("ablage-svg").style.width = `${gesamtB() * ablageZoom}px`;
  }
  function setzeZoom(z, f = "plan") {
    z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    if (f === "ablage") { ablageZoom = z; $("ablage-svg").style.width = `${gesamtB() * z}px`; }
    else { Z.zoom = z; $("welt-svg").style.width = `${gesamtB() * z}px`; }
  }

  /** Zoom so, dass der ganze Tisch in seine Fläche passt. */
  function einpassenAnsicht(lesbar = 0) {
    const rahmen = $("plan"), b = rahmen.clientWidth - 24, h = rahmen.clientHeight - 24;
    if (b < 100 || h < 60) return;
    setzeZoom(Math.max(lesbar, Math.min(b / gesamtB(), h / gesamtH(), 3)));
    rahmen.scrollLeft = rahmen.scrollTop = 0;
  }
  /** Die Ablage so, dass sie ganz in ihre Fläche passt. */
  function einpassenAblage() {
    const rahmen = $("ablage-plan"), b = rahmen.clientWidth - 12, h = rahmen.clientHeight - 8;
    if (b < 60 || h < 30) return;
    setzeZoom(Math.min(b / gesamtB(), h / (ablageH() + 12), 3), "ablage");
    rahmen.scrollLeft = rahmen.scrollTop = 0;
  }
  const startAnsicht = () => { einpassenAnsicht(0.8); einpassenAblage(); };   // ganz, aber nicht kleiner, als man noch lesen kann

  /** Auf einen Punkt zoomen, der dabei an derselben Stelle des Bildschirms bleibt. */
  function zoomUm(neu, clientX, clientY, f = "plan") {
    const anker = Kern.svgPunkt(FLAECHE[f].svg(), {clientX, clientY});
    setzeZoom(neu, f);
    haltePunkt(anker, clientX, clientY, f);
  }
  function haltePunkt(anker, clientX, clientY, f = "plan") {
    const m = FLAECHE[f].svg().getScreenCTM(), rahmen = FLAECHE[f].rahmen();
    rahmen.scrollLeft += m.a * anker.x + m.e - clientX;
    rahmen.scrollTop += m.d * anker.y + m.f - clientY;
  }
  function zoomMitte(faktor, f = "plan") {
    const r = FLAECHE[f].rahmen().getBoundingClientRect();
    zoomUm(FLAECHE[f].zoom() * faktor, r.left + r.width / 2, r.top + r.height / 2, f);
    sichere();
  }
  /** Über welcher Fläche liegt der Bildschirmpunkt? */
  function flaecheBei(x, y) {
    const r = $("ablage-bereich").getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? "ablage" : "plan";
  }
  /** Weltpunkt unter dem Zeiger – über die Fläche, in der er gerade ist. */
  const punkt = ev => Kern.svgPunkt(FLAECHE[flaecheBei(ev.clientX, ev.clientY)].svg(), ev);

  /** Die gewählte Stelle in den sichtbaren Teil des Plans holen (das Seitenfeld oder die Leisten können sie verdecken). */
  function zeigeAuswahl() {
    const a = Z.auswahl, rahmen = $("plan");
    let z = null;
    if (a?.art === "knoten" && Z.platz[a.id]) z = Z.platz[a.id];
    else if (a?.art === "feld") z = a;
    else if (a?.art === "kante" && a.zelle) z = a.zelle;
    else if (a?.art === "mehrfach" && a.zellen[0]) { const [x, y] = a.zellen[0].split(",").map(Number); z = {x, y}; }
    if (!z) return;
    const m = $("welt-svg").getScreenCTM(), r = rahmen.getBoundingClientRect();
    const x0 = m.a * z.x * FB + m.e, x1 = x0 + m.a * FB, y0 = m.d * z.y * FH + m.f, y1 = y0 + m.d * FH;
    const oben = r.top + 10, unten = r.bottom - 10, links = r.left + 10, rechts = r.right - 70;
    if (y0 < oben) rahmen.scrollTop -= oben - y0; else if (y1 > unten) rahmen.scrollTop += y1 - unten;
    if (x0 < links) rahmen.scrollLeft -= links - x0; else if (x1 > rechts) rahmen.scrollLeft += x1 - rechts;
  }

  // ================================================================ Maus und Tastatur
  const plan = $("plan"), flaechen = [plan, $("ablage-plan")];
  const zeiger = new Map();         // aufliegende Finger bzw. die Maus: pointerId → Bildschirmpunkt
  let geste = null;                 // zwei Finger: Zoomen und Verschieben

  /** Ein angefangenes Ziehen verwerfen (zweiter Finger, Abbruch). */
  function ziehenAbbrechen() {
    const z = ziehen;
    ziehen = null;
    if (!z) return;
    if (z.stand) zurueck(z.stand);
    $("ablage-bereich").classList.remove("drueber");
    if (z.aktiv || vorschau) { vorschau = null; verlege(); zeichne(); }
  }

  function starteGeste(f) {
    ziehenAbbrechen();
    const [a, b] = [...zeiger.values()];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    geste = {f, abstand: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), zoom: FLAECHE[f].zoom(), anker: Kern.svgPunkt(FLAECHE[f].svg(), {clientX: mx, clientY: my})};
  }
  function bewegeGeste() {
    const [a, b] = [...zeiger.values()];
    if (!b) return;
    setzeZoom(geste.zoom * Math.hypot(a.x - b.x, a.y - b.y) / geste.abstand, geste.f);
    haltePunkt(geste.anker, (a.x + b.x) / 2, (a.y + b.y) / 2, geste.f);
  }

  const aufBeiden = (art, fn, opt) => flaechen.forEach(el => el.addEventListener(art, fn, opt));
  aufBeiden("pointerdown", ev => {
    const plan = ev.currentTarget, flaeche = plan.id === "plan" ? "plan" : "ablage";
    if (ev.button !== 0) return;
    zeiger.set(ev.pointerId, {x: ev.clientX, y: ev.clientY});
    if (zeiger.size === 2) { if (ziehen?.malen) ziehenAbbrechen(); plan.setPointerCapture(ev.pointerId); return starteGeste(flaeche); }
    if (zeiger.size > 2) return;
    const p = punkt(ev);
    const chip = ev.target.closest("[data-chip]"), knoten = ev.target.closest("g.k[data-knoten]");
    const id = chip?.dataset.chip || knoten?.dataset.knoten;
    const weg = ev.target.closest("g.k.weg"), zusatz = ev.target.closest("g.k[data-zusatz]");
    const von = zelleBei(p);
    if (modus === "adressen") {                         // nur tippen: nichts verschieben, solange man Adressen einträgt
      ziehen = {adresse: true, ziel: ev.target};
      plan.setPointerCapture(ev.pointerId);
      return;
    }
    if (malWerkzeug && modus === "bauen") {
      ziehen = {malen: true, aktiv: true, gemalt: new Set(), stand: schnappschuss(), startPx: {x: ev.clientX, y: ev.clientY}};
      if (von) { ziehen.gemalt.add(sl(von.x, von.y)); maleFeld(von); zeichne(); }
      plan.setPointerCapture(ev.pointerId);
      return;
    }
    const inAuswahl = Z.auswahl?.art === "mehrfach" && von && Z.auswahl.zellen.includes(sl(von.x, von.y));
    if (ev.shiftKey || mehrfachModus) ziehen = {umschalt: true, von, start: p, aktiv: false, ziel: ev.target};
    else if (inAuswahl && !chip) ziehen = {gruppe: true, von, start: p, aktiv: false, ziel: ev.target};
    else if (!id && !weg && !zusatz && von) ziehen = {rahmen: true, von, start: p, aktiv: false, ziel: ev.target};
    else ziehen = {id, kante: !id && weg ? weg.dataset.kante : null, zusatz: zusatz ? zusatz.dataset.sl : null,
                   von, start: p, aktiv: false, ziel: ev.target};
    ziehen.startPx = {x: ev.clientX, y: ev.clientY};
    plan.setPointerCapture(ev.pointerId);
  });

  aufBeiden("pointermove", ev => {
    if (zeiger.has(ev.pointerId)) zeiger.set(ev.pointerId, {x: ev.clientX, y: ev.clientY});
    if (geste) return bewegeGeste();
    if (ziehen?.adresse) return;
    if (ziehen?.malen) {
      const zelle = zelleBei(punkt(ev));
      if (zelle && !ziehen.gemalt.has(sl(zelle.x, zelle.y))) { ziehen.gemalt.add(sl(zelle.x, zelle.y)); maleFeld(zelle); zeichne(); }
      return;
    }
    if (!ziehen?.id && !ziehen?.kante && !ziehen?.zusatz && !ziehen?.gruppe && !ziehen?.rahmen) return;
    const p = punkt(ev);
    if (!ziehen.aktiv && Math.hypot(ev.clientX - ziehen.startPx.x, ev.clientY - ziehen.startPx.y) < (ev.pointerType === "mouse" ? 4 : 9)) return;
    if (!ziehen.aktiv && ziehen.gruppe) ziehen.stand = schnappschuss();
    if (ziehen.gruppe || ziehen.rahmen) { ziehen.aktiv = true; return ziehen.gruppe ? zieheGruppe(p) : zieheRahmen(p); }
    if (!ziehen.aktiv && ziehen.kante) ziehen.einfuegen = einfuegeStelle(ziehen.kante, ziehen.von);
    if (!ziehen.aktiv) document.querySelector(".zettel")?.remove();     // eine Meldung soll die Ablage nicht verdecken
    ziehen.aktiv = true;
    const zelle = zelleBei(p);
    if (ziehen.kante) return zieheGleis(zelle);
    if (ziehen.zusatz) return zieheZusatz(zelle);
    const frei = zelle && !(() => { const b = belegtVon(zelle.x, zelle.y, ziehen.id); return b && b.art !== "weg"; })();
    if ($("ablage-bereich").classList.contains("zu")) $("ablage-bereich").classList.remove("zu");
    const ueber = ziehen.id && Z.platz[ziehen.id] && flaecheBei(ev.clientX, ev.clientY) === "ablage";
    $("ablage-bereich").classList.toggle("drueber", !!ueber);
    vorschau = {id: ziehen.id, zelle: zelle && frei && !ueber ? zelle : null, frei: !!frei && !ueber, ablage: zelle ? null : {x: p.x, y: p.y}, ueberAblage: !!ueber};
    if (zelle && !frei) vorschau.zelleNein = zelle;
    if (!rahmenGeplant) {
      rahmenGeplant = true;
      requestAnimationFrame(() => {
        rahmenGeplant = false;
        if (!ziehen?.aktiv) return;
        verlege(); zeichne();
        if (vorschau?.zelleNein) $("welt").insertAdjacentHTML("beforeend", rahmen(vorschau.zelleNein.x, vorschau.zelleNein.y, "ziel-nein"));
      });
    }
  });

  aufBeiden("pointercancel", ev => {
    zeiger.delete(ev.pointerId);
    if (geste && zeiger.size < 2) { geste = null; sichere(); }
    ziehenAbbrechen();
  });

  aufBeiden("wheel", ev => {
    if (!ev.ctrlKey) return;                           // ohne Strg scrollt der Plan selbst; Strg (und Trackpad-Pinch) zoomt
    ev.preventDefault();
    const f = ev.currentTarget.id === "plan" ? "plan" : "ablage";
    zoomUm(FLAECHE[f].zoom() * Math.exp(-ev.deltaY * 0.012), ev.clientX, ev.clientY, f);
    clearTimeout(wheel.t);
    wheel.t = setTimeout(() => sichere(), 300);
  }, {passive: false});
  const wheel = {t: 0};

  aufBeiden("pointerup", ev => {
    zeiger.delete(ev.pointerId);
    if (geste) { if (zeiger.size < 2) { geste = null; sichere(); } return; }
    const z = ziehen;
    ziehen = null;
    if (!z) return;
    if (z.malen) return zeichne();                   // ein Strich = ein Schritt zum Rückgängigmachen
    if (z.adresse) {
      const zelle = zelleBei(punkt(ev)), g = zelle && geraete().find(x => x.x === zelle.x && x.y === zelle.y);
      festschreiben();
      Z.auswahl = g ? g.auswahl : null;
      zeichne();
      if (g) requestAnimationFrame(() => $("i-adr")?.focus({preventScroll: true}));
      return;
    }
    if (z.aktiv && z.gruppe) {
      const g = vorschau?.gruppe;
      vorschau = null;
      zurueck(z.stand);
      if (g && (g.dx || g.dy)) verschiebeAuswahl(g.dx, g.dy); else { verlege(); zeichne(); }
      return;
    }
    if (z.aktiv && z.rahmen) {
      const r = vorschau?.rahmen;
      vorschau = null;
      const zellen = [];
      if (r) for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) zellen.push(sl(x, y));
      Z.auswahl = zellen.length > 1 ? {art: "mehrfach", zellen} : zellen.length ? {art: "feld", ...z.von} : null;
      zeichne();
      return;
    }
    if (z.umschalt) {
      const zelle = zelleBei(punkt(ev));
      if (!zelle) return;
      const zellen = auswahlZellen(), k = sl(zelle.x, zelle.y), i = zellen.indexOf(k);
      if (i >= 0) zellen.splice(i, 1); else zellen.push(k);
      Z.auswahl = zellen.length ? {art: "mehrfach", zellen} : null;
      zeichne();
      return;
    }
    if (z.aktiv && z.zusatz) {
      const v = vorschau;
      vorschau = null;
      if (v?.zusatz?.zelle) {
        verschiebeZusatz(z.zusatz, v.zusatz.zelle);
        Z.auswahl = {art: "feld", ...v.zusatz.zelle};
      }
      verlege(); zeichne();
      return;
    }
    if (z.aktiv && z.kante) {
      const v = vorschau;
      vorschau = null;
      if (v?.frei) {
        const vorher = Z.wegpunkte[z.kante];
        Z.wegpunkte[z.kante] = v.punkte;
        verlege();
        if (!A.wege[z.kante]) {
          if (vorher) Z.wegpunkte[z.kante] = vorher; else delete Z.wegpunkte[z.kante];
          verlege();
          melde("Dort kommt das Gleis nicht durch");
        }
      }
      Z.auswahl = {art: "kante", id: z.kante};
      zeichne();
      return;
    }
    if (z.aktiv) {
      const v = vorschau;
      vorschau = null;
      $("ablage-bereich").classList.remove("drueber");
      if (v?.ueberAblage) { inDieAblage(z.id); return; }
      if (v?.zelle) {
        const neuAufDemTisch = !Z.platz[z.id];
        Z.platz[z.id] = {x: v.zelle.x, y: v.zelle.y};
        Z.auswahl = {art: "knoten", id: z.id};
        // Zum ersten Mal auf dem Tisch und noch nie von Hand gedreht: gleich zu den Nachbarn ausrichten
        if (neuAufDemTisch && !Z.wahlKachel[z.id] && !Z.wahlKachel[z.id + "|anker"] && !Z.drehung[z.id]) ausrichten([z.id], true);
      }
      else if (v?.ablage && v.ablage.y > tischH()) { delete Z.platz[z.id]; Z.ablage[z.id] = v.ablage; }
      verlege(); zeichne();
      return;
    }
    // Klick – zweimal kurz hintereinander auf einen Wegpunkt entfernt ihn (selbst gezählt, weil das
    // Neuzeichnen nach dem ersten Klick das Element austauscht und der Browser kein dblclick meldet)
    const t = z.ziel;
    const kante = t.closest?.("[data-kante]")?.dataset.kante;
    const hier = zelleBei(punkt(ev)), jetzt = Date.now();
    if (kante && hier && letzterKlick?.kante === kante && letzterKlick.zelle === sl(hier.x, hier.y) && jetzt - letzterKlick.t < 450) {
      letzterKlick = null;
      const i = (Z.wegpunkte[kante] || []).findIndex(q => q.x === hier.x && q.y === hier.y);
      if (i >= 0) return entferneWegpunkt(kante, i);
    }
    letzterKlick = kante && hier ? {kante, zelle: sl(hier.x, hier.y), t: jetzt} : null;
    if (z.id) Z.auswahl = {art: "knoten", id: z.id};
    else if (kante) Z.auswahl = {art: "kante", id: kante, zelle: zelleBei(punkt(ev))};
    else {
      const zelle = zelleBei(punkt(ev));
      Z.auswahl = zelle ? {art: "feld", ...zelle} : null;
    }
    zeichne();
  });

  /** Wo ein gezogenes Gleisfeld in die Wegpunktliste gehört: ersetzt einen Wegpunkt oder kommt dazwischen. */
  function einfuegeStelle(kante, zelle) {
    const alt = Z.wegpunkte[kante] || [], weg = A.wege[kante] || [];
    const i = alt.findIndex(p => p.x === zelle?.x && p.y === zelle?.y);
    if (i >= 0) return {alt, ersetze: i};
    const idx = weg.findIndex(t => t.x === zelle?.x && t.y === zelle?.y);
    const vorher = alt.filter(p => { const j = weg.findIndex(t => t.x === p.x && t.y === p.y); return j >= 0 && j < idx; }).length;
    return {alt, vor: vorher};
  }

  /** Die ganze Auswahl verschieben, mit Gummiband: jeder Schritt startet beim Stand vor dem Ziehen. */
  function zieheGruppe(p) {
    const zelle = zelleBei(p);
    const dx = zelle ? zelle.x - ziehen.von.x : vorschau?.gruppe?.dx ?? 0, dy = zelle ? zelle.y - ziehen.von.y : vorschau?.gruppe?.dy ?? 0;
    if (vorschau?.gruppe && vorschau.gruppe.dx === dx && vorschau.gruppe.dy === dy) return;
    zurueck(ziehen.stand);
    const ok = !!verschiebeZellen(Z.auswahl.zellen, dx, dy);
    if (!ok) zurueck(ziehen.stand);
    vorschau = {gruppe: {dx, dy, ok}};
    if (!rahmenGeplant) {
      rahmenGeplant = true;
      requestAnimationFrame(() => { rahmenGeplant = false; if (ziehen?.aktiv) { verlege(); zeichne(); } });
    }
  }

  function zieheRahmen(p) {
    const zelle = zelleBei({x: Math.max(0, Math.min(p.x, tischB() - 1)), y: Math.max(0, Math.min(p.y, tischH() - 1))});
    if (!zelle) return;
    const r = {x0: Math.min(zelle.x, ziehen.von.x), y0: Math.min(zelle.y, ziehen.von.y),
               x1: Math.max(zelle.x, ziehen.von.x), y1: Math.max(zelle.y, ziehen.von.y)};
    vorschau = {rahmen: r};
    if (!rahmenGeplant) {
      rahmenGeplant = true;
      requestAnimationFrame(() => { rahmenGeplant = false; if (ziehen?.aktiv) zeichne(); });
    }
  }

  function zieheZusatz(zelle) {
    const [vx, vy] = ziehen.zusatz.split(",").map(Number);
    const eigen = beschriftungBei(vx, vy), breite = eigen?.breite || 1;
    if (zelle && ziehen.von) zelle = {x: zelle.x - (ziehen.von.x - vx), y: zelle.y};   // dort greifen, wo angefasst
    if (zelle && zelle.x < 0) zelle = null;
    let frei = !!zelle && zelle.x + breite <= Z.raster.spalten;
    for (let i = 0; frei && i < breite; i++) {
      const q = belegtVon(zelle.x + i, zelle.y);
      frei = !q || (eigen ? q.b === eigen : sl(zelle.x, zelle.y) === ziehen.zusatz);
    }
    vorschau = {zusatz: {von: ziehen.zusatz, zelle: frei ? zelle : null}, zelle, frei, zelleNein: frei ? null : zelle};
    if (!rahmenGeplant) {
      rahmenGeplant = true;
      requestAnimationFrame(() => {
        rahmenGeplant = false;
        if (!ziehen?.aktiv) return;
        verlege(); zeichne();
        if (vorschau?.zelleNein) $("welt").insertAdjacentHTML("beforeend", rahmen(vorschau.zelleNein.x, vorschau.zelleNein.y, "ziel-nein"));
      });
    }
  }

  function zieheGleis(zelle) {
    const {alt, ersetze, vor} = ziehen.einfuegen;
    const belegt = zelle && belegtVon(zelle.x, zelle.y);
    const frei = !!zelle && (!belegt || (belegt.art === "weg" && belegt.id === ziehen.kante));
    const punkte = !frei ? alt : ersetze !== undefined ? alt.map((p, j) => j === ersetze ? zelle : p)
                                                       : [...alt.slice(0, vor), zelle, ...alt.slice(vor)];
    vorschau = {kante: ziehen.kante, punkte, zelle, frei};
    if (!rahmenGeplant) {
      rahmenGeplant = true;
      requestAnimationFrame(() => { rahmenGeplant = false; if (ziehen?.aktiv) { verlege(); zeichne(); } });
    }
  }

  document.addEventListener("keydown", ev => {
    if (ev.target.closest("input, select, textarea, dialog") || modus === "probe") return;
    const a = Z.auswahl;
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z") { ev.preventDefault(); return ev.shiftKey ? wiederholen() : rueckgaengig(); }
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "y") { ev.preventDefault(); return wiederholen(); }
    if (ev.key === "Escape") { malWerkzeug = null; Z.auswahl = null; return zeichne(); }
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "a" && A.topo) {
      ev.preventDefault();
      Z.auswahl = {art: "mehrfach", zellen: alleZellen()};
      return zeichne();
    }
    if (a?.art === "mehrfach") {
      const pfeil = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[ev.key];
      if (pfeil) { ev.preventDefault(); return verschiebeAuswahl(...pfeil); }
      if (ev.key.toLowerCase() === "r") { ev.preventDefault(); return drehen45(knotenIn(a.zellen), ev.shiftKey ? -1 : 1); }
      if (ev.key.toLowerCase() === "t") { ev.preventDefault(); return tauschen(knotenIn(a.zellen)); }
      if (ev.key.toLowerCase() === "a" && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); return ausrichten(knotenIn(a.zellen)); }
      if (ev.key.toLowerCase() === "u") { ev.preventDefault(); return umkehren(knotenIn(a.zellen)); }
      if (ev.key === "Delete" || ev.key === "Backspace") { ev.preventDefault(); mehrInDieAblage(knotenIn(a.zellen)); }
      return;
    }
    if (a?.art !== "knoten") return;
    const tasten = {a: () => ausrichten([a.id]), f: () => spiegeln(a.id), v: () => naechsteForm(a.id), r: () => drehen45([a.id], ev.shiftKey ? -1 : 1),
                    t: () => tauschen([a.id]), u: () => umkehren([a.id]), Delete: () => inDieAblage(a.id),
                    Backspace: () => inDieAblage(a.id), ArrowLeft: () => verschiebe(a.id, -1, 0),
                    ArrowRight: () => verschiebe(a.id, 1, 0), ArrowUp: () => verschiebe(a.id, 0, -1),
                    ArrowDown: () => verschiebe(a.id, 0, 1)};
    const aktion = tasten[ev.key] || tasten[ev.key.toLowerCase()];
    if (aktion) { ev.preventDefault(); aktion(); }
  });

  // ================================================================ Oberfläche: Leisten, Aktionsleiste, Seitenfeld
  const ICON = n => `<svg class="icon" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  let sheetOffen = false, letzteAuswahl = "null";

  function auswahlTitel() {
    const a = Z.auswahl;
    if (L.an) return "Melder anlernen";
    if (modus === "adressen") { const g = geraetZuAuswahl(a); return g ? `${g.typ} ${g.name}` : "Adressen"; }
    if (a?.art === "knoten" && A.topo?.knoten[a.id]) return `${TYPNAME[A.topo.knoten[a.id].typ] || ""} ${name(a.id)}`;
    if (a?.art === "kante") return "Verbindung";
    if (a?.art === "feld") return `Feld ${a.x + 1} / ${a.y + 1}`;
    if (a?.art === "mehrfach") return `Auswahl: ${a.zellen.length} Feld${a.zellen.length === 1 ? "" : "er"}`;
    if (a?.art === "raster") return "Raster & Protokoll";
    if (a?.art === "bericht") return "Gleisplan übernommen";
    return Z.name || "Übersicht";
  }

  /** Was die Auswahl gerade kann – daraus entsteht die schwebende Aktionsleiste. */
  function aktionsLeiste() {
    const el = $("aktionen"), a = Z.auswahl;
    let ids = [], schieben = false;
    if (modus === "bauen" && A.topo) {
      if (a?.art === "knoten" && A.topo.knoten[a.id]) { ids = [a.id]; schieben = !!Z.platz[a.id]; }
      else if (a?.art === "mehrfach") { ids = knotenIn(a.zellen); schieben = true; }
      else if (a?.art === "feld") { const b = beschriftungBei(a.x, a.y), t = Z.tasten[sl(a.x, a.y)]; schieben = !!(b || t); }
    }
    const zz = a?.art === "feld" ? a : a?.art === "kante" ? a.zelle : null;     // angetipptes Feld
    const zielFeld = modus === "bauen" && zz && Topologie.RANGIERZIEL[gleisBei(zz.x, zz.y)?.kachel] ? sl(zz.x, zz.y) : null;
    if (malWerkzeug && modus === "bauen") {
      el.innerHTML = `<span class="mal-titel">Farbe</span>` + MALWERKZEUGE.map(([w, t]) => (w === "bahnsteig:oben" ? `<span class="mal-titel">Bahnsteig</span>` : ["kunstbau:bruecke", "radierer"].includes(w) ? `<span class="mal-trenner" aria-hidden="true"></span>` : "") +
        `<button type="button" class="aktion mal${w.startsWith("farbe:") ? " mal-farbe" : ""}${w === malWerkzeug ? " an" : ""}" title="${t}" aria-pressed="${w === malWerkzeug}" aria-label="${t}" data-mal="${w}">` +
        `<svg class="mal-muster stelltisch" viewBox="0 0 54 34" aria-hidden="true">${malMuster(w)}</svg><span>${t.replace(/^Bahnsteig /, "")}</span></button>`).join("") +
        `<button type="button" class="aktion" data-tat="mal-ende">${ICON("haken")}<span>Fertig</span></button>`;
      el.classList.remove("versteckt");
      return;
    }
    if (!ids.length && !schieben && !zielFeld) { el.classList.add("versteckt"); el.innerHTML = ""; return; }
    const knoeppfe = [];
    const k = (tat, icon, text, extra = "") => knoeppfe.push(`<button type="button" class="aktion${extra}" data-tat="${tat}">${ICON(icon)}<span>${text}</span></button>`);
    if (ids.length) {
      if (ids.some(id => Z.platz[id] && lagen(id).length > 1)) k("ausrichten", "ausrichten", "Ausrichten");
      k("dreh-l", "drehen-links", "Links");
      k("dreh-r", "drehen", "Rechts");
      if (ids.some(id => A.topo.knoten[id]?.typ === "weiche" && !KACHELN[basisWahl(id)?.kachel]?.y)) k("tauschen", "tauschen", "Tauschen");
      k("umkehren", "umkehren", "Umkehren");
      // Bei einem Knoten wählt man Spiegelung und Form im Seitenfeld (alle Lagen zum Antippen)
      if (ids.length > 1 && ids.some(id => (A.varianten[id] || []).length > 1)) { k("spiegeln", "spiegeln", "Spiegeln"); k("form", "form", "Form"); }
      if (ids.some(id => Z.platz[id])) k("ablage", "ablage", "Ablage", " gefahr");
    }
    if (zielFeld) {
      const an = !!Z.zieltasten[zielFeld]?.rangier;
      knoeppfe.push(`<button type="button" class="aktion${an ? " an" : ""}" data-tat="rangierziel" aria-pressed="${an}">${ICON("zieltaste")}<span>Rangierziel</span></button>`);
    }
    let h = knoeppfe.join("");
    if (schieben) {
      const pfeil = (dx, dy, icon, text) => `<button type="button" title="${text}" data-schieb="${dx},${dy}" aria-label="${text}">${ICON(icon)}</button>`;
      h += `<div class="schieben" role="group" aria-label="Um ein Feld verschieben">` + pfeil(-1, 0, "links", "Nach links") +
           pfeil(0, -1, "hoch", "Nach oben") + pfeil(0, 1, "runter", "Nach unten") + pfeil(1, 0, "rechts", "Nach rechts") + `</div>`;
    }
    el.innerHTML = h;
    el.classList.remove("versteckt");
  }

  $("aktionen").addEventListener("click", ev => {
    const b = ev.target.closest("button");
    if (!b) return;
    const a = Z.auswahl, ids = a?.art === "knoten" ? [a.id] : a?.art === "mehrfach" ? knotenIn(a.zellen) : [];
    if (b.dataset.mal) { malWerkzeug = letztesWerkzeug = b.dataset.mal; return aktionsLeiste(); }
    if (b.dataset.tat === "mal-ende") { malWerkzeug = null; return oberflaeche(); }
    if (b.dataset.schieb) return schiebe(...b.dataset.schieb.split(",").map(Number));
    ({ausrichten: () => ausrichten(ids), "dreh-l": () => drehen45(ids, -1), "dreh-r": () => drehen45(ids, 1), tauschen: () => tauschen(ids), umkehren: () => umkehren(ids),
      spiegeln: () => fuerAlle(ids, spiegeln), form: () => fuerAlle(ids, naechsteForm), ablage: () => mehrInDieAblage(ids),
      rangierziel: () => { const zz = a?.art === "feld" ? a : a?.zelle; if (zz) rangierzielUmschalten(zz.x, zz.y); }})[b.dataset.tat]?.();
  });

  /** Die Auswahl um ein Feld verschieben (Pfeiltasten und Tippflächen). */
  function schiebe(dx, dy) {
    const a = Z.auswahl;
    if (a?.art === "knoten") return verschiebe(a.id, dx, dy);
    if (a?.art === "mehrfach") return verschiebeAuswahl(dx, dy);
    if (a?.art === "feld") {
      const zellen = verschiebeZellen([sl(a.x, a.y)], dx, dy);
      if (!zellen) return melde("Dort ist kein Platz");
      const [x, y] = (zellen[0] || sl(a.x + dx, a.y + dy)).split(",").map(Number);
      Z.auswahl = {art: "feld", x, y};
      verlege(); zeichne();
    }
  }

  /** Zählt die Prüfung, färbt die Plakette und stellt Knöpfe, Banner und Seitenfeld auf den Stand. */
  function oberflaeche() {
    const leer = !Z.basis;
    $("leer").classList.toggle("versteckt", !leer || modus === "probe");
    $("welt-svg").classList.toggle("versteckt", leer);
    $("panel").classList.toggle("versteckt", leer || modus === "probe");
    $("buehne").classList.toggle("ohne-panel", leer || modus === "probe");
    $("zoomgruppe").classList.toggle("versteckt", leer || modus === "probe");
    $("ablage-bereich").classList.toggle("versteckt", leer || modus === "probe");
    $("rueckgaengig").disabled = !verlauf.zurueck.length;
    $("wiederholen").disabled = !verlauf.vor.length;
    for (const id of ["m-datei", "m-schnitte", "m-anordnen", "m-einpassen", "m-tasten", "m-raster"]) $(id).disabled = leer;
    $("malen").setAttribute("aria-pressed", String(!!malWerkzeug));
    $("malen").classList.toggle("aktiv", !!malWerkzeug);
    $("mehrfach").setAttribute("aria-pressed", String(mehrfachModus));
    $("mehrfach").classList.toggle("aktiv", mehrfachModus);
    document.querySelectorAll("#modi button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.modus === modus)));
    const fehler = punkte.filter(p => p[0] === "fehler").length, warn = punkte.filter(p => p[0] === "warn").length;
    $("pruef-zahl").textContent = fehler + warn;
    $("pruef-knopf").dataset.art = fehler ? "fehler" : warn ? "warn" : "ok";
    $("pruef-knopf").title = fehler + warn ? `Prüfung: ${fehler + warn} Hinweis${fehler + warn === 1 ? "" : "e"}` : "Prüfung: alles in Ordnung";
    $("pruef-knopf").setAttribute("aria-label", $("pruef-knopf").title);
    aktionsLeiste();
    $("griff-titel").textContent = auswahlTitel();
    const schl = JSON.stringify(Z.auswahl || null) + (L.an ? "m" : "") + (modus === "adressen" ? "a" : "");
    if (schl !== letzteAuswahl) {
      letzteAuswahl = schl;
      sheetOffen = !!Z.auswahl;
      if (Z.auswahl && !ziehen?.aktiv) requestAnimationFrame(zeigeAuswahl);
    }
    $("panel").toggleAttribute("data-zu", !sheetOffen);
    $("panel-griff").setAttribute("aria-expanded", String(sheetOffen));
    pruefeGleisplan();
  }

  $("inspektor").addEventListener("toggle", ev => {
    const d = ev.target.dataset?.d;
    if (d) ev.target.open ? geoeffnet.add(d) : geoeffnet.delete(d);
  }, true);

  // ================================================================ Leiste
  async function leseDatei(ev, verarbeite) {
    const datei = ev.target.files[0];
    ev.target.value = "";
    if (!datei) return;
    try { verarbeite(JSON.parse(await datei.text()), datei.name); }
    catch (fehler) { melde(`${datei.name}: ${fehler.message}`); }
  }
  $("import").addEventListener("change", async ev => {
    const datei = ev.target.files[0];
    ev.target.value = "";
    if (!datei) return;
    try {
      const bytes = new Uint8Array(await datei.arrayBuffer());
      const topo = await Planer.alsTopologie(bytes);
      planBytes = bytes; planDatei = datei.name;
      await uebernimm({...topo, name: topo.name || datei.name.replace(/\.(omrp|json)$/i, "").replace(/\.topology$/i, "")}, datei.name, {frage: true});
    } catch (fehler) { melde(`${datei.name}: ${fehler.message}`); }
  });
  $("oeffnen").addEventListener("change", ev => leseDatei(ev, d => ladeEditorDatei(d)));
  const beispiel = () => neueTopologie(BEISPIEL, "Beispiel: Oval (OpenModelRailwayPlanner)");
  $("m-import").onclick = $("leer-import").onclick = () => $("import").click();
  $("m-beispiel").onclick = $("leer-beispiel").onclick = beispiel;
  $("m-oeffnen").onclick = () => $("oeffnen").click();
  $("m-datei").onclick = speichereDatei;
  $("m-gleisplan").onclick = gleisplanDatei;
  $("m-pi-laden").onclick = piLaden;
  $("m-version").onclick = versionFesthalten;
  $("speichern").onclick = speichern;
  $("m-schnitte").onclick = () => {
    if (!Z.basis) return;
    Z.schnitte = Topologie.vorschlagSchnitte(Z.basis).schnitte;
    aktualisiere();
    meldeUndo(`${Z.schnitte.length} Schnitt${Z.schnitte.length === 1 ? "" : "e"} vorgeschlagen`);
  };
  $("m-anordnen").onclick = allesAnordnen;
  $("m-einpassen").onclick = () => einpassen();
  $("m-tasten").onclick = () => { if (A.topo) tastenreiheEinfuegen(); };
  $("m-raster").onclick = () => { if (modus !== "bauen") setzeModus("bauen"); Z.auswahl = {art: "raster"}; zeichne(); };
  $("kleiner").onclick = () => zoomMitte(1 / 1.25);
  $("groesser").onclick = () => zoomMitte(1.25);
  $("einpassen-ansicht").onclick = () => { einpassenAnsicht(); sichere(); };
  $("ablage-kleiner").onclick = () => zoomMitte(1 / 1.25, "ablage");
  $("ablage-groesser").onclick = () => zoomMitte(1.25, "ablage");
  $("ablage-einpassen").onclick = () => einpassenAblage();
  $("mehrfach").onclick = () => { mehrfachModus = !mehrfachModus; if (mehrfachModus) malWerkzeug = null; oberflaeche(); };
  $("malen").onclick = () => {
    malWerkzeug = malWerkzeug ? null : letztesWerkzeug;
    if (malWerkzeug) { mehrfachModus = false; Z.auswahl = null; return zeichne(); }
    oberflaeche();
  };

  /** Kleines Musterfeld für die Malpalette. */
  function malMuster(w) {
    const [art, wert] = w.split(":"), gleis = `<path d="M0 17H54" stroke="currentColor" stroke-width="4"/>`;
    if (art === "radierer") return `<rect width="54" height="34" fill="none" stroke="currentColor" stroke-dasharray="3 3"/><path d="M18 9l18 16M36 9L18 25" stroke="currentColor" stroke-width="3"/>`;
    if (art === "farbe") return Kern.hintergrund(0, 0, Kern.feldKlasse(wert), null);
    if (art === "bahnsteig") return Kern.hintergrund(0, 0, "feld", wert) + (wert === "links" || wert === "rechts" ? `<path d="M27 0V34" stroke="#000" stroke-width="4"/>` : gleis.replace("currentColor", "#000"));
    return wert === "bruecke" ? `<path d="M0 10H54M0 24H54" stroke="currentColor" stroke-width="2"/>` + gleis
                              : `<path d="M0 17H54" stroke="currentColor" stroke-width="4" stroke-dasharray="6 4"/>`;
  }
  $("rueckgaengig").onclick = rueckgaengig;
  $("wiederholen").onclick = wiederholen;
  $("gp-uebernehmen").onclick = $("leer-uebernehmen").onclick = $("banner-ja").onclick = holeGleisplan;
  $("banner-spaeter").onclick = () => { spaeterStand = piGleisplan?.stand ?? null; pruefeGleisplan(); };
  $("pruef-knopf").onclick = () => {
    if (modus !== "bauen") setzeModus("bauen");
    Z.auswahl = null;
    zeichne();
    sheetOffen = true;
    oberflaeche();
  };
  $("panel-griff").onclick = () => { sheetOffen = !sheetOffen; oberflaeche(); };
  document.querySelectorAll("#modi button").forEach(b => { b.onclick = () => setzeModus(b.dataset.modus); });

  function setzeModus(neu) {
    if (neu === modus) return;
    festschreiben();
    if (neu === "probe" && !A.topo) return melde("Erst einen Gleisplan laden");
    if (modus === "melder") { lerner.abbrechen(); L.nachricht = L.frage = null; }
    modus = neu;
    L.an = neu === "melder";
    L.auswahl = JSON.stringify(Z.auswahl || null);     // erst eine neue Auswahl startet das Warten
    $("probe-flaeche").classList.toggle("versteckt", neu !== "probe");
    $("plan").classList.toggle("versteckt", neu === "probe");
    if (neu === "probe") startProbe();
    history.replaceState(null, "", location.pathname + location.search + (neu === "melder" || neu === "adressen" ? "#" + neu : ""));
    zeichne();
  }
  window.addEventListener("hashchange", () => { if (location.hash === "#melder" || location.hash === "#adressen") setzeModus(location.hash.slice(1)); });

  // ================================================================ Adressen
  // Eigene Betriebsart: an jedem schaltbaren Gerät steht seine Decoderadresse, fehlende und doppelte fallen auf.
  // Tippen wählt ein Gerät, die Adresse wird gleich eingetippt; Enter springt zum nächsten ohne Adresse.
  const SCHALTBAR = ["weiche", "dreiweg", "dkw", "ekw", "signal"];
  const FELD_MIT_ADRESSE = {gleissperre: "Gleissperre", bue: "Bahnübergang"};
  const ADR_GRENZE = {mm: 320, dcc: 2048};
  /** Adresse -1 = virtuell: das Gerät gibt es nur im Stellwerk, es wird nichts gesendet. */
  const VIRTUELL = -1;
  const istVirtuell = liste => liste?.[0] === VIRTUELL;
  const adressEingabe = liste => istVirtuell(liste) ? "virtuell" : (liste || []).join(", ");
  /** Eingabetext → Adressliste; "-1", "v" oder "virtuell" (irgendwo in der Liste) gilt für das ganze Gerät. */
  function parseAdressen(text, grenze = Infinity) {
    const teile = String(text).split(/[\s,;]+/).filter(Boolean);
    if (teile.some(t => t === "-1" || /^v(irtuell)?$/i.test(t))) return [VIRTUELL];
    return teile.map(Number).filter(n => Number.isInteger(n) && n > 0 && n <= grenze);
  }
  const protokollVon = schl => Z.protokolle[schl] || Z.standardProtokoll;

  /** Wie viele Adressen ein Gerät braucht: Dreiwegweiche zwei, Signal je zwei Begriffe eine, sonst eine. */
  function adressBedarf(g) {
    if (g.art !== "knoten") return 1;
    const k = A.topo.knoten[g.id];
    if (k.typ === "dreiweg") return 2;
    if (k.typ === "signal") return Math.max(1, Math.ceil((Z.belegungen[g.id] || Topologie.signalBelegung(k)).filter(Boolean).length / 2));
    return 1;
  }

  /** Alle Geräte mit Decoder auf dem Tisch: Weichen, Signale und Gleissperren / Bahnübergänge auf Gleisfeldern. */
  function geraete() {
    if (!A.topo) return [];
    const liste = [];
    for (const [id, p] of Object.entries(Z.platz)) {
      const k = A.topo.knoten[id];
      if (!k || !SCHALTBAR.includes(k.typ)) continue;
      const g = {schl: id, art: "knoten", id, typ: TYPNAME[k.typ], name: name(id), x: p.x, y: p.y, auswahl: {art: "knoten", id}};
      if (istVirtuell(Z.adressen[id])) { Object.assign(g, {virtuell: true, adressen: []}); liste.push(g); continue; }
      const benutzt = new Set();
      for (const l of Object.values(stellbefehleVon(id))) for (const [, adr] of l) benutzt.add(adr);
      g.adressen = benutzt.size ? [...benutzt].sort((a, b) => a - b) : (Z.adressen[id] || []).slice();
      liste.push(g);
    }
    for (const [zelle, anz] of Object.entries(Z.anzeiger)) {
      const art = KACHELN[anz]?.art, [x, y] = zelle.split(",").map(Number);
      if (!FELD_MIT_ADRESSE[art] || gleisBei(x, y)?.kachel !== "gleis_W-O") continue;
      const schl = `A@${zelle}`;
      const virtuell = istVirtuell(Z.adressen[schl]);
      liste.push({schl, art: "feld", zelle, virtuell, typ: FELD_MIT_ADRESSE[art], name: Z.feldnamen[zelle] || `Feld ${x + 1} / ${y + 1}`, x, y,
                  adressen: virtuell ? [] : (Z.adressen[schl] || []).slice(0, 1), auswahl: {art: "feld", x, y}});
    }
    for (const g of liste) { g.protokoll = protokollVon(g.schl); g.bedarf = adressBedarf(g); }
    return liste.sort((a, b) => a.y - b.y || a.x - b.x);
  }

  function geraetZuAuswahl(a) {
    if (!a) return null;
    const alle = geraete();
    if (a.art === "knoten") return alle.find(g => g.id === a.id) || null;
    const z = a.art === "feld" ? a : a.art === "kante" ? a.zelle : null;
    return z ? alle.find(g => g.x === z.x && g.y === z.y) || null : null;
  }

  /** "mm:5" → Geräte, wenn mehr als eines die Adresse benutzt. */
  function doppelteAdressen(alle = geraete()) {
    const nach = new Map();
    for (const g of alle) for (const adr of g.adressen) {
      const schl = `${g.protokoll}:${adr}`;
      if (!nach.has(schl)) nach.set(schl, []);
      if (!nach.get(schl).includes(g)) nach.get(schl).push(g);
    }
    return [...nach].filter(([, l]) => l.length > 1).sort((a, b) => Number(a[0].split(":")[1]) - Number(b[0].split(":")[1]));
  }

  const protokollLage = (alle = geraete()) => Decoder.protokollLage(alle.map(g => Object.assign(g, {decoderId: Z.decoderTyp?.[g.schl]})));

  /** Erste Adresse, ab der `anzahl` Adressen frei sind (das Gerät selbst zählt nicht). */
  function freieAdresse(protokoll, anzahl, ohne) {
    const belegt = new Set(geraete().filter(g => g.schl !== ohne && g.protokoll === protokoll).flatMap(g => g.adressen));
    for (let a = 1; a + anzahl - 1 <= ADR_GRENZE[protokoll]; a++) {
      let frei = true;
      for (let i = 0; i < anzahl; i++) if (belegt.has(a + i)) { frei = false; break; }
      if (frei) return a;
    }
    return null;
  }

  const ohneAdresse = g => !g.virtuell && !g.adressen.length;
  const adressText = g => g.virtuell ? "virtuell" : !g.adressen.length ? "?" :
    (g.protokoll !== Z.standardProtokoll ? g.protokoll.toUpperCase() + " " : "") +
    (g.adressen.length > 2 && g.adressen.at(-1) - g.adressen[0] === g.adressen.length - 1 ? `${g.adressen[0]}–${g.adressen.at(-1)}` : g.adressen.join("·"));

  function adressSchicht() {
    const alle = geraete(), doppelt = new Set(doppelteAdressen(alle).flatMap(([, l]) => l)), gewaehlt = geraetZuAuswahl(Z.auswahl);
    let s = "";
    for (const g of alle) {
      const text = adressText(g), b = Math.max(9, text.length * 3.3 + 4.5), cx = g.x * FB + FB / 2, y = g.y * FH + 0.9;
      const klasse = g.virtuell ? "adr-virtuell" : !g.adressen.length ? "adr-fehlt" : doppelt.has(g) ? "adr-doppelt" : g.adressen.length < g.bedarf ? "adr-teil" : "adr-ok";
      s += `<g class="adr-schild ${klasse}${g === gewaehlt ? " adr-gewaehlt" : ""}"><rect x="${cx - b / 2}" y="${y}" width="${b}" height="7.6" rx="3.8"/>` +
           `<text x="${cx}" y="${y + 5.6}">${esc(text)}</text></g>`;
    }
    return s;
  }

  function naechstesOhneAdresse(nach) {
    const alle = geraete(), offen = alle.filter(ohneAdresse);
    if (!offen.length) return null;
    const i = nach ? alle.findIndex(g => g.schl === nach.schl) : -1;
    return offen.find(g => alle.indexOf(g) > i) || offen[0];
  }

  function waehleGeraet(g) {
    festschreiben();
    Z.auswahl = g ? g.auswahl : null;
    zeichne();
    if (g) requestAnimationFrame(() => { zeigeAuswahl(); $("i-adr")?.focus({preventScroll: true}); });
  }

  function adressInspektor(ziel, a) {
    const g = geraetZuAuswahl(a), alle = geraete();
    const doppelt = doppelteAdressen(alle), ohne = alle.filter(ohneAdresse), virtuelle = alle.filter(x => x.virtuell), pl = protokollLage(alle);
    if (!g) {
      const nach = [...alle].filter(x => x.adressen.length).sort((p, q) => p.protokoll.localeCompare(q.protokoll) || p.adressen[0] - q.adressen[0]);
      const listeZeile = x => `<button type="button" class="adr-zeile" data-geraet="${esc(x.schl)}"><span class="adr-nr">${esc(adressText(x))}</span>` +
        `<span>${esc(x.typ)} <b>${esc(x.name)}</b></span></button>`;
      ziel.innerHTML = `<div class="kopfzeile"><h2>Adressen</h2>${hilfeLink("editor-adressen")}</div>` +
        `<p class="sub">An jedem Gerät steht seine Decoderadresse. Tippe ein Gerät an und gib die Adresse ein – Enter springt zum nächsten ohne Adresse.</p>` +
        zeilen(`<div class="zaehlung"><span>Mit Adresse</span><b>${alle.length - ohne.length - virtuelle.length} / ${alle.length - virtuelle.length}</b><span>Doppelt</span><b>${doppelt.length}</b></div>`,
               zeile("Standard", `<select id="i-adr-std"><option value="mm">MM</option><option value="dcc">DCC</option></select>`)) +
        `<div class="knoepfe">${ohne.length ? `<button type="button" class="haupt" id="i-adr-start">Erstes ohne Adresse (${ohne.length})</button>` : ""}` +
        `<button type="button" id="i-dh-knopf">Decoder-Helfer</button></div>` +
        (pl.gemischt || pl.falsch.length ? `<p class="meldung warn">${pl.falsch.length ? `Kann nur MM, steht aber auf DCC: ${esc(pl.falsch.map(x => `${x.typ} ${x.name}`).join(", "))}. ` : ""}` +
          `${pl.gemischt ? `MM und DCC sind gemischt (${pl.mm.length} × MM, ${pl.dcc.length} × DCC). ` : ""}Die Mobile Station schaltet Magnetartikel nur in einem Format. k83, k84 und 74460 können nur MM.</p>` +
          `<div class="knoepfe"><button type="button" id="i-adr-allemm">Alle auf MM</button></div>` : "") +
        (doppelt.length ? `<h3>Doppelt</h3><div class="adr-liste">` + doppelt.map(([schl, l]) =>
          `<div class="adr-doppelt-zeile"><b>${esc(schl.replace(":", " ").toUpperCase())}</b> ${l.map(x =>
            `<button type="button" class="klein" data-geraet="${esc(x.schl)}">${esc(x.typ)} ${esc(x.name)}</button>`).join(" ")}</div>`).join("") + `</div>` : "") +
        (ohne.length ? `<h3>Ohne Adresse</h3><div class="adr-liste">${ohne.map(listeZeile).join("")}</div>` : "") +
        (virtuelle.length ? `<h3>Virtuell (${virtuelle.length})</h3><div class="adr-liste">${virtuelle.map(listeZeile).join("")}</div>` : "") +
        (nach.length ? `<h3>Belegt</h3><div class="adr-liste">${nach.map(listeZeile).join("")}</div>` : "");
      $("i-adr-std").value = Z.standardProtokoll;
      $("i-adr-std").onchange = ev => { Z.standardProtokoll = ev.target.value; zeichne(); };
      $("i-adr-allemm") && ($("i-adr-allemm").onclick = () => { Z.standardProtokoll = "mm"; Z.protokolle = {}; zeichne(); });
      $("i-dh-knopf").onclick = () => {
        Decoder.helferBinden($("decoder-dialog-inhalt"), {adresse: 1, protokoll: Z.standardProtokoll});
        $("decoder-dialog").showModal();
      };
      $("i-adr-start") && ($("i-adr-start").onclick = () => waehleGeraet(naechstesOhneAdresse(null)));
      ziel.querySelectorAll("[data-geraet]").forEach(b => b.onclick = () => waehleGeraet(alle.find(x => x.schl === b.dataset.geraet)));
      return;
    }
    const konflikt = doppelt.filter(([, l]) => l.includes(g)).map(([schl, l]) =>
      `${schl.replace(":", " ").toUpperCase()} hat auch ${l.filter(x => x !== g).map(x => `${x.typ} ${x.name}`).join(", ")}`);
    const frei = freieAdresse(g.protokoll, g.bedarf, g.schl), eingetragen = adressEingabe(Z.adressen[g.schl]);
    const bedarfText = g.bedarf > 1 ? `braucht ${g.bedarf} Adressen – die erste genügt, die weiteren zählen hoch` : "eine Adresse";
    ziel.innerHTML = `<div class="kopfzeile"><h2>${esc(g.typ)} ${esc(g.name)}</h2>${hilfeLink("editor-adressen")}</div>` +
      zeilen(zeile("Adresse", `<input type="text" id="i-adr" class="adr-eingabe" value="${esc(eingetragen)}" placeholder="${frei ?? ""}" inputmode="numeric" enterkeyhint="next" autocomplete="off">`),
             zeile("Protokoll", `<select id="i-adr-protokoll"><option value="">Standard (${Z.standardProtokoll.toUpperCase()})</option><option value="mm">MM</option><option value="dcc">DCC</option></select>`)) +
      `<p class="sub">${g.virtuell ? "Virtuell – existiert nur im Stellwerk, es wird nichts gesendet" : bedarfText}${g.adressen.length ? ` · belegt ${esc(g.protokoll.toUpperCase())} ${esc(g.adressen.join(", "))}` : ""}</p>` +
      (konflikt.length ? `<p class="meldung warn">${esc(konflikt.join(" · "))}</p>` : "") +
      `<div class="knoepfe">${frei ? `<button type="button" id="i-adr-frei">Nächste freie: ${frei}</button>` : ""}` +
      `${g.virtuell ? "" : `<button type="button" id="i-adr-virtuell" title="Existiert nur im Stellwerk, es wird nichts gesendet">Virtuell</button>`}` +
      `<button type="button" class="haupt" id="i-adr-weiter">Weiter →</button></div>` +
      (g.virtuell ? `<p class="sub">Virtuell – kein Decoder.</p>` :
        detail("decoderwahl", "Decoder einstellen", `<div id="i-dh"></div><p class="sub">${hilfeLink("decoder", "Hilfe zum Decoder-Helfer")}</p>`)) +
      (g.art === "knoten" && !g.virtuell ? detail("decoder", "Decoder und Test", `<div class="zeilen" id="i-decoder"></div>`) : "");
    const dh = g.virtuell ? {setze: () => {}} : Decoder.helferBinden($("i-dh"), {adresse: g.adressen[0] ?? null, protokoll: g.protokoll, decoderId: Z.decoderTyp?.[g.schl],
      beiWahl: z => { (Z.decoderTyp ||= {})[g.schl] = z.decoderId; }});
    const setze = text => {
      const liste = parseAdressen(text, ADR_GRENZE[g.protokoll]);
      if (liste.length) Z.adressen[g.schl] = g.art === "feld" ? liste.slice(0, 1) : liste; else delete Z.adressen[g.schl];
    };
    const schichtNeu = () => { if ($("adr-schicht")) $("adr-schicht").innerHTML = adressSchicht(); decoderTeil(g.schl); };
    eingabe("i-adr", v => { setze(v); schichtNeu(); dh.setze({adresse: Z.adressen[g.schl]?.[0] ?? null}); });
    $("i-adr").addEventListener("keydown", ev => {
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      setze(ev.target.value);
      sichere("adresse" + g.schl);
      waehleGeraet(naechstesOhneAdresse(g) || null);
    });
    $("i-adr-protokoll").value = Z.protokolle[g.schl] || "";
    $("i-adr-protokoll").onchange = ev => { if (ev.target.value) Z.protokolle[g.schl] = ev.target.value; else delete Z.protokolle[g.schl]; zeichne(); };
    $("i-adr-virtuell") && ($("i-adr-virtuell").onclick = () => { Z.adressen[g.schl] = [VIRTUELL]; zeichne(); });
    $("i-adr-frei") && ($("i-adr-frei").onclick = () => { Z.adressen[g.schl] = [frei]; zeichne(); });
    $("i-adr-weiter").onclick = () => {
      const i = alle.findIndex(x => x.schl === g.schl);
      waehleGeraet(naechstesOhneAdresse(g) || alle[(i + 1) % alle.length]);
    };
    if (g.art === "knoten") decoderTeil(g.id);
  }

  // ================================================================ Gleismelder anlernen
  // Die Melder hängen an den Gleisabschnitten der Topologie (Z.melder: "k:<Kante>" / "n:<Knoten>" → Kanäle),
  // nicht an Feldern. Die Felder auf dem Plan zeigen nur, was zur Kante oder zum Knoten gehört.
  const lerner = Anlernen.erzeuge({bescheid: anlernBescheid, geaendert: () => liveAuffrischen()});
  const kurz = schl => Stellwerk.kanalKurz(schl);
  const ZUSTAND = {true: ["besetzt", "BELEGT"], false: ["frei", "frei"], null: ["unbekannt", "unbekannt"]};
  const chip = (schl, wert, extra = "") => `<span class="kanal ${ZUSTAND[wert][0]}" data-kanal="${esc(schl)}"${extra}>` +
    `${esc(kurz(schl))} · <b>${ZUSTAND[wert][1]}</b></span>`;
  const simAn = () => L.quelle?.bus?.name === "simulation";

  async function anlageGewechselt(id) {
    const info = await fetch("api/info", {cache: "no-store"}).then(r => r.ok ? r.json() : null).catch(() => null);
    if (info) piGleisplan = info.gleisplan || null;
    const liste = await fetch("api/anlagen", {cache: "no-store"}).then(r => r.ok ? r.json() : null).catch(() => null);
    await folgeAnlage(id, liste?.anlagen?.find(a => a.id === id)?.name);
    pruefeGleisplan();
  }

  /** Ereignisse des Servers: Melderzustand fürs Anlernen. */
  function melderStrom() {
    Anzeige.strom(m => {
      if (m.typ === "stand") { L.quelle = m.verbindung?.melder || null; lerner.stand(m.melder); }
      else if (m.typ === "verbindung") { L.quelle = m.melder || null; liveAuffrischen(); }
      else if (m.typ === "melder") lerner.meldung(m);
      else if (m.typ === "melderstatus") lerner.status(m);
      else if (m.typ === "anlage") anlageGewechselt(m.id);
      else if (m.typ === "gleisplan") { piGleisplan = {...(piGleisplan || {}), name: m.name ?? piGleisplan?.name, stand: m.stand}; if (!schreibtGleisplan) pruefeGleisplan(); }
    }, undefined, nachRueckkehr);
  }

  /** Der Tab war verborgen: Wurde inzwischen die Anlage gewechselt oder der Gleisplan geändert? Ungespeichertes bleibt. */
  async function nachRueckkehr() {
    const holen = pfad => fetch(pfad, {cache: "no-store"}).then(r => r.ok ? r.json() : null).catch(() => null);
    const liste = await holen("api/anlagen");
    if (liste?.aktiv && liste.aktiv !== piAnlage) return anlageGewechselt(liste.aktiv);
    const info = await holen("api/info");
    if (!info) return;
    piGleisplan = info.gleisplan || null;
    if (!schreibtGleisplan) pruefeGleisplan();
  }

  /** Welche Gleisabschnitte der Topologie (Kanten, Knoten) die Auswahl meint. */
  function teileAusAuswahl(a = Z.auswahl) {
    if (!a) return [];
    const zellen = a.art === "mehrfach" ? a.zellen.map(z => z.split(",").map(Number)) : a.art === "feld" ? [[a.x, a.y]] : [];
    const teile = new Set();
    if (a.art === "kante" && A.wege[a.id]) teile.add(`k:${a.id}`);
    if (a.art === "knoten" && Z.platz[a.id]) teile.add(`n:${a.id}`);
    for (const [x, y] of zellen) {
      const b = belegtVon(x, y);
      if (b?.art === "weg") teile.add(`k:${b.id}`);
      if (b?.art === "knoten") teile.add(`n:${b.id}`);
    }
    return [...teile];
  }

  function teilName(t) {
    const ref = t.slice(2);
    if (t.startsWith("k:")) return A.topo?.kanten[ref] ? `Gleis ${kantenName(ref)}` : `Gleis ${ref} (fehlt)`;
    const k = A.topo?.knoten[ref];
    return k ? `${TYPNAME[k.typ] || k.typ} ${name(ref)}` : `${ref} (fehlt)`;
  }
  const nameFuer = teile => teile.length === 1 ? teilName(teile[0]) : `${teilName(teile[0])} + ${teile.length - 1} weitere`;

  /** Felder, auf denen ein Gleisabschnitt der Topologie gerade liegt (nur für die Anzeige im Editor). */
  function teilZellen(t) {
    const ref = t.slice(2);
    if (t.startsWith("k:")) return (A.wege[ref] || []).map(q => sl(q.x, q.y));
    return Z.platz[ref] ? [sl(Z.platz[ref].x, Z.platz[ref].y)] : [];
  }

  /** Belegung eines Gleisabschnitts aus den Meldungen seiner Kanäle: true, false, null (unbekannt). */
  function teilWert(t) {
    const werte = (Z.melder[t] || []).map(k => lerner.zustand(k));
    return werte.includes(true) ? true : werte.includes(null) ? null : false;
  }

  /** Auf dem Plan: jeder Gleisabschnitt mit Melder in der Farbe seiner Belegung, der gewählte gelb, dazu sein Kanal. */
  function anlernSchicht() {
    let s = "";
    const warten = new Set((lerner.wartetAuf()?.teile || []).flatMap(teilZellen));
    for (const t of Object.keys(Z.melder)) {
      const zellen = teilZellen(t), klasse = `ab-${ZUSTAND[teilWert(t)][0]}`;
      for (const z of zellen) { const [x, y] = z.split(",").map(Number); if (!warten.has(z)) s += rahmen(x, y, klasse); }
      if (zellen.length) {
        const [x, y] = zellen[Math.floor(zellen.length / 2)].split(",").map(Number), [adr, k] = Z.melder[t][0].split("/");
        s += `<text class="ab-kennung" x="${x * FB + 2.5}" y="${y * FH + 6}">${esc(adr.replace(/:/g, "").slice(-4))}/${k}</text>`;
      }
    }
    for (const z of warten) { const [x, y] = z.split(",").map(Number); s += rahmen(x, y, "ab-warten"); }
    return s;
  }

  let liveGeplant = false;
  /** Neue Meldungen: Plan und Liste auffrischen – die Liste nicht, während dort getippt wird. */
  function liveAuffrischen() {
    if (!L.an || liveGeplant) return;
    liveGeplant = true;
    setTimeout(() => {                 // gesammelt; kein requestAnimationFrame – das ruht in Hintergrund-Tabs
      liveGeplant = false;
      const tippt = $("inspektor").contains(document.activeElement) && document.activeElement.tagName === "INPUT";
      if (!tippt) anlernInspektor($("inspektor"));
      else if ($("anlern-schicht")) $("anlern-schicht").innerHTML = anlernSchicht();
    }, 40);
  }

  function anlernBescheid(b) {
    if (b.art === "mehrdeutig") {
      L.nachricht = {art: "warn", text: `${b.kanaele.map(kurz).join(" und ")} meldeten zugleich BELEGT – welcher gehört zu ` +
                     `„${b.ziel.name}“? Nur dort belegen und noch einmal.`};
      return liveAuffrischen();
    }
    zuordnung(b.kanal, b.ziel);
  }

  function zuordnung(kanal, ziel, mitAnderen) {
    const r = Anlernen.zuordnen(Z, kanal, ziel.teile, {mitAnderen, zusaetzlich: L.zusaetzlich});
    const andere = r.andere.map(teilName).join(", ");
    L.frage = r.art === "frage" ? {kanal, ziel} : null;
    const text = {
      zugeordnet: `${kurz(kanal)} → ${ziel.name}`,
      schon: `${kurz(kanal)} meldet schon „${ziel.name}“`,
      dazu: `${kurz(kanal)} → ${ziel.name} – dieselbe Melderschiene wie ${andere}`,
      umgehaengt: `${kurz(kanal)} → ${ziel.name}, nicht mehr ${andere}`,
      frage: `${kurz(kanal)} meldet schon ${andere}.`,
    }[r.art];
    L.nachricht = {art: r.art === "frage" ? "warn" : "ok", text};
    if (r.art !== "frage" && r.art !== "schon") melde(text + " – gilt am Stelltisch nach „Auf dem Pi speichern“");
    sichere();
    zeichne();
  }

  function warteAuf(ziel) {
    if (!ziel) return lerner.abbrechen();
    if (ziel.teile.some(t => t.startsWith("k:") && Z.ohneFreimeldung.includes(t.slice(2)))) {
      lerner.abbrechen();
      L.nachricht = {art: "warn", text: "Diese Verbindung ist „ohne Gleisfreimeldung“ – erst den Haken im Inspektor entfernen."};
      return;
    }
    L.frage = null;
    lerner.warte(ziel);
  }

  async function simSenden(befehl) {
    try {
      const r = await fetch("api/melder/sim", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(befehl)});
      if (!r.ok) melde(`Simulation: ${(await r.json().catch(() => ({}))).fehler || r.statusText}`);
    } catch (fehler) { melde(`Simulation: ${fehler.message}`); }
  }
  function simUmschalten(schl) {
    const [adresse, kanal] = schl.split("/"), n = lerner.melder.get(adresse);
    const belegt = Array.from({length: Math.max(n?.kanaele || 0, kanal)}, (_, i) => n?.belegt[i] === true);
    belegt[kanal - 1] = !belegt[kanal - 1];
    simSenden({adresse, belegt});
  }

  /** Zeile für Kanten- und Knoteninspektor: welcher Melder diesen Gleisabschnitt meldet. */
  function melderZeile(teil) {
    const ks = Z.melder[teil] || [];
    return zeile("Gleismelder", ks.length ? ks.map(k => esc(kurz(k))).join(", ") : `<span class="sub">keiner – „Melder anlernen“</span>`);
  }

  function anlernInspektor(ziel) {
    // Neue Auswahl auf dem Plan: auf ihren Kanal warten
    const auswahl = JSON.stringify(Z.auswahl || null);
    if (auswahl !== L.auswahl) {
      L.auswahl = auswahl;
      const teile = teileAusAuswahl();
      if (teile.length) { L.nachricht = null; warteAuf({teile, name: nameFuer(teile)}); }
    }
    const warten = lerner.wartetAuf(), q = L.quelle, sim = simAn();
    let h = `<div class="kopfzeile"><h2>Melder anlernen</h2>${hilfeLink("melder")}</div>`;
    if (!piDa) h += `<p class="fehler">Nur am Pi: dort meldet der Stelltisch-Server die Gleismelder. Hier lässt sich die Zuordnung ansehen und lösen.</p>`;
    else if (!q) h += `<p class="fehler">Der Bahn-Dienst liefert keine Gleismelder.</p>`;
    else h += `<p class="sub">Melderquelle: ${esc(q.bus?.name || q.ziel || "?")} – ${esc(q.verbunden ? q.bus?.text || "verbunden" : q.text || "getrennt")}</p>`;
    if (warten) {
      h += `<div class="anlern-warten"><b>Warte auf „${esc(warten.name)}“</b><br>Wagen hineinstellen oder Melderschiene brücken.` +
           `<label class="schalter"><input type="checkbox" id="l-zusaetzlich"${L.zusaetzlich ? " checked" : ""}> zusätzlicher Kanal ` +
           `(sonst ersetzt er den bisherigen)</label>` +
           `<div class="knoepfe"><button type="button" id="l-abbrechen">Abbrechen</button></div></div>`;
    } else {
      h += `<p class="sub">Gleis, Weiche oder Signal antippen (mehrere: Rahmen ziehen oder „Mehrere wählen“), dann draußen belegen.</p>`;
    }
    if (L.nachricht) h += `<p class="${L.nachricht.art === "ok" ? "ok" : "warn"}">${esc(L.nachricht.text)}</p>`;
    if (L.frage) {
      h += `<p class="sub">Liegt „${esc(L.frage.ziel.name)}“ an derselben Melderschiene? Sonst meldet der Kanal nur noch hier.</p>` +
           `<div class="knoepfe"><button type="button" id="l-dazu">Selbe Melderschiene</button>` +
           `<button type="button" id="l-umhaengen">Nur noch hier</button><button type="button" id="l-nein">Nichts ändern</button></div>`;
    }
    const zugeordnet = new Set(Anlernen.kanaeleIn(Z));
    const frei = lerner.kanaele().filter(k => k.online && !zugeordnet.has(k.schl));
    const simAttr = sim ? ` data-sim="1" title="Simulation: umschalten"` : "";
    h += `<h3>Melder ohne Zuordnung</h3>` + (frei.length
      ? `<div class="kanaele">${frei.map(k => chip(k.schl, k.belegt, simAttr)).join("")}</div>`
      : `<p class="sub">${q?.verbunden ? "Keine" : "–"}</p>`);
    h += `<h3>Zugeordnet</h3>`;
    if (!zugeordnet.size) h += `<p class="sub">Noch nichts</p>`;
    for (const k of zugeordnet) {
      h += `<div class="abschnitt"><div class="kanaele">${chip(k, lerner.zustand(k), simAttr)}</div>` +
           Anlernen.teileVon(Z, k).map(t => `<div class="teil">${esc(teilName(t))}` +
             `<button type="button" class="klein" data-loesen="${esc(t)}" data-kanal-weg="${esc(k)}" title="Kanal von diesem Gleisabschnitt lösen">×</button></div>`).join("") +
           `</div>`;
    }
    if (sim) {
      h += `<h3>Simulation</h3>` +
           [...lerner.melder.values()].map(n => `<div class="teil">${esc(n.adresse)} ` +
             `<button type="button" class="klein" data-sim-strom="${esc(n.adresse)}">${n.online ? "ausschalten" : "einschalten"}</button></div>`).join("") +
           `<div class="knoepfe"><button type="button" id="l-sim-neu">Simulierten Melder hinzufügen</button></div>`;
    }
    ziel.innerHTML = h;

    $("l-abbrechen") && ($("l-abbrechen").onclick = () => { lerner.abbrechen(); L.nachricht = null; zeichne(); });
    $("l-zusaetzlich") && ($("l-zusaetzlich").onchange = ev => { L.zusaetzlich = ev.target.checked; });
    $("l-dazu") && ($("l-dazu").onclick = () => zuordnung(L.frage.kanal, L.frage.ziel, true));
    $("l-umhaengen") && ($("l-umhaengen").onclick = () => zuordnung(L.frage.kanal, L.frage.ziel, false));
    $("l-nein") && ($("l-nein").onclick = () => { L.frage = null; L.nachricht = null; zeichne(); });
    ziel.querySelectorAll("[data-loesen]").forEach(b => {
      b.onclick = () => { Anlernen.loesen(Z, b.dataset.loesen, b.dataset.kanalWeg); sichere(); zeichne(); };
    });
    ziel.querySelectorAll("[data-sim]").forEach(el => { el.onclick = () => simUmschalten(el.dataset.kanal); });
    ziel.querySelectorAll("[data-sim-strom]").forEach(b => {
      b.onclick = () => { const n = lerner.melder.get(b.dataset.simStrom); simSenden({adresse: n.adresse, aus: n.online}); };
    });
    $("l-sim-neu") && ($("l-sim-neu").onclick = () => {
      const adresse = ["C0", ...Array.from({length: 5}, () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0"))].join(":").toUpperCase();
      simSenden({adresse, belegt: [false, false]});
    });
    if ($("anlern-schicht")) $("anlern-schicht").innerHTML = anlernSchicht();   // Warten und Zustände auf dem Plan
  }

  // ================================================================ Probebetrieb
  // Gleiche Bedienung wie am Stelltisch: Gruppentasten in der Leiste oben, der Plan lässt sich schieben und zoomen
  let probe = null;
  const probeLeiste = Anzeige.tastenleiste($("probe-leistenzeile"), () => probe?.leistenFelder || 0);
  const probeGesten = Anzeige.gesten($("probe-plan"), $("probe-svg"),
    {tippOk: ev => !$("probe-svg").matches(".besetztmodus,.zugmodus") && !probe?.trifftTaste(ev)});
  $("probe-groesser").onclick = () => probeGesten.groesser();
  $("probe-kleiner").onclick = () => probeGesten.kleiner();
  $("probe-passend").onclick = () => probeGesten.einpassen();

  // Züge: jeder Probebetrieb beginnt mit leeren Gleisen
  let zuege = null, zugMaler = null, zugBild = 0, zugUhr = 0, zugKarten = "";
  function zugModus(an) {
    if (an) besetztModus(false);
    $("probe-zug").setAttribute("aria-pressed", String(an));
    $("probe-svg").classList.toggle("zugmodus", an);
    $("probe-hinweis").classList.toggle("versteckt", !an);
  }
  function zugAutomatik(an) {
    if (an && !zuege.zuege.length && !zuege.stelleAuf(2)) melde("Kein Signal mit genug Gleis dahinter – setze einen Zug mit „Zug“ aufs Gleis");
    zuege.setzeAutomatik(an);
    $("probe-automatik").setAttribute("aria-pressed", String(an));
    if (an) zugModus(false);
  }
  /** Ein Bild: Züge weiterfahren (Tempo × Zeit, in kleinen Schritten) und malen – nur solange der Probebetrieb offen ist. */
  function zugTakt(t) {
    if (modus !== "probe") { zugBild = 0; return; }
    let dt = Math.min(0.1, (t - zugUhr) / 1000 || 0) * +$("probe-tempo").value;
    zugUhr = t;
    for (; dt > 0; dt -= 0.04) zuege.schritt(Math.min(0.04, dt));
    zugMaler.zeichne();
    zugListe();
    zugBild = requestAnimationFrame(zugTakt);
  }
  /** Karten der Züge: Name, was er gerade tut, wenden, wegnehmen. Neu gebaut nur, wenn sich die Züge ändern. */
  function zugListe() {
    const kennung = zuege.zuege.map(z => z.nr).join();
    if (kennung !== zugKarten) {
      zugKarten = kennung;
      $("probe-zuege").innerHTML = zuege.zuege.map(z => `<div class="zug-karte" style="--zug:${z.farbe}" data-zug="${z.nr}"><i></i><div><b>${z.name}</b><span></span></div>` +
        `<button type="button" data-tat="wenden" aria-label="${z.name}: Fahrtrichtung wechseln" title="Fahrtrichtung wechseln">${ICON("tauschen")}</button>` +
        `<button type="button" data-tat="weg" aria-label="${z.name} wegnehmen" title="Wegnehmen">${ICON("zu")}</button></div>`).join("");
    }
    for (const z of zuege.zuege) {
      const s = $("probe-zuege").querySelector(`[data-zug="${z.nr}"] span`);
      if (s && s.textContent !== z.grund) s.textContent = s.title = z.grund;
    }
  }
  $("probe-zuege").addEventListener("click", ev => {
    const b = ev.target.closest("button"), z = b && zuege.zuege.find(q => q.nr === +b.closest("[data-zug]").dataset.zug);
    if (z) b.dataset.tat === "weg" ? zuege.entferne(z) : zuege.wenden(z);
  });
  $("probe-svg").addEventListener("click", ev => {        // vor dem Stelltisch: im Zugmodus drückt ein Tipp keine Taste
    if (!$("probe-svg").classList.contains("zugmodus")) return;
    ev.stopPropagation();
    const p = Kern.svgPunkt($("probe-svg"), ev), zug = zuege.stelle(sl(Math.floor(p.x / FB), Math.floor(p.y / FH)));
    if (typeof zug === "string") return melde(zug);
    zugModus(false);
  }, true);

  function startProbe() {
    $("probe-protokoll").innerHTML = "";
    const plan = spurplan();
    probe = Stelltisch.erzeuge($("probe-svg"), plan, KACHELN, {log: probeLog, leiste: probeLeiste.svg, aenderung: s => { $("probe-auswahl").textContent = s.auswahl || "–"; }});
    zuege = Zuege.erzeuge(probe.stellwerk, {log: probeLog});
    zugMaler = Zuege.zeichner($("probe-svg"), zuege);
    zugKarten = "";
    $("probe-zuege").innerHTML = "";
    zugModus(false);
    besetztModus(false);
    $("probe-automatik").setAttribute("aria-pressed", "false");
    if (!zugBild) { zugUhr = performance.now(); zugBild = requestAnimationFrame(zugTakt); }
    probe.setzeKomfort($("probe-komfort").checked);
    probeLeiste.zeige(probe.leistenFelder > 0);
    probe.setzeAnsicht(probe.leistenFelder > 0);
    probeGesten.einpassen();
    probeLog(`Probebetrieb: ${plan.name} – ${plan.felder.length} Felder, ${Object.keys(plan.elemente).length} Elemente`);
  }
  function probeLog(text, rahmenListe, art) {
    const div = document.createElement("div");
    div.className = "eintrag" + (art ? " " + art : "");
    div.innerHTML = `<span class="zeit">${new Date().toLocaleTimeString("de-DE")}</span>${esc(text)}` +
      (rahmenListe || []).map(fr => `<div class="can">${esc(Stelltisch.cansend(fr))}</div>`).join("");
    $("probe-protokoll").prepend(div);
  }
  $("probe-komfort").addEventListener("change", ev => probe?.setzeKomfort(ev.target.checked));
  $("probe-zug").addEventListener("click", ev => zugModus(ev.currentTarget.getAttribute("aria-pressed") !== "true"));
  $("probe-automatik").addEventListener("click", () => zugAutomatik(!zuege.automatik));
  $("probe-log-knopf").addEventListener("click", () => $("protokoll-dialog").showModal());
  $("probe-besetzt").addEventListener("click", ev => besetztModus(!ev.currentTarget.classList.contains("aktiv")));
  function besetztModus(an) {
    if (an) zugModus(false);
    $("probe-besetzt").classList.toggle("aktiv", an);
    $("probe-svg").classList.toggle("besetztmodus", an);
    probe?.setzeBesetztModus(an);
  }

  // ================================================================ Start
  try {
    const alt = JSON.parse(localStorage.getItem(SPEICHER) || "null");
    if (alt?.version === 1 && alt.basis) Object.assign(Z, leererZustand(), alt, {auswahl: null, melder: gueltigeMelder(alt.melder)});
  } catch { /* kein Speicher – dann eben leer */ }
  aktualisiere({erhalteSeiten: false});
  if (!Number.isFinite(Z.zoom) || Z.zoom <= 0) Z.zoom = 1.6;
  if (location.hash === "#melder" || location.hash === "#adressen") setzeModus(location.hash.slice(1));
  piStart();
  window.addEventListener("resize", () => { if (Z.basis) wendeZoomAn(); });

  // für Tests und Neugierige
  window.StellwerkEditor = {Z, abgeleitet: () => A, neueTopologie, allesAnordnen, spurplan, aktualisiere, rueckgaengig, wiederholen,
                            abgleichen, verlauf: () => verlauf, zustand: () => ({modus, piGleisplan, bericht, jetztStand, gespeichertStand, ungespeichert: ungespeichert()})};
})();
