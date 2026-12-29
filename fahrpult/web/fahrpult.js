/* Fahrpult – Bedienung. Der Server weiß, was am Gleis gilt; hier wird nur gezeigt und befohlen. */
"use strict";
(() => {
const {el, symbol, api, meldung} = Suite;
const $ = id => document.getElementById(id);
const platzName = new URLSearchParams(location.search).get("platz");
const RAILCOM_ALT = 10;                 // Sekunden ohne neue Meldung: dann verschwindet die RailCom-Zeile
const S = {loks: {}, zustaende: {}, railcom: {}, plaetze: {}, einstellungen: {}, nachbarn: {},
  anlage: {bahn: false, gleisspannung: null, bus: {ok: false, text: ""}}, verbunden: false, geladen: false};
const pulte = [], sender = new Map(), gehalten = new Set();
const geraet = Math.random().toString(36).slice(2, 10);
let folge = 0;
/* Jeder Fahrbefehl trägt Gerät und laufende Nummer: der Server verwirft, was unterwegs überholt wurde */
const befehl = daten => ({...daten, geraet, folge: ++folge});
const rund = w => Math.max(0, Math.min(1000, Math.round(w)));
const fehler = e => meldung(e.message, "fehler");

const zustand = lok => (lok && S.zustaende[lok.can_id]) || {tempo: null, richtung: null, funktionen: {}, bestaetigt: true};
const kennung = lok => lok.protokoll == null ? "ohne Decoder" :
  (lok.protokoll === "mfx" ? "mfx " : lok.protokoll.toUpperCase() + " ") + (lok.adresse ?? "– noch nicht angelernt");
const sperre = () => !S.verbunden || !S.anlage.bahn || !S.anlage.bus.ok || S.anlage.nur_lesen;
const zentrale = () => Suite.zentrale(S.anlage.zentrale);
const halt_aktiv = () => S.verbunden && S.anlage.angehalten;
function railcomMerken(r) { S.railcom[r.can] = {...r, bis: performance.now() + (RAILCOM_ALT - (r.alter || 0)) * 1000}; }
const bildUrl = l => `api/loks/${l.id}/bild?${l.bild.slice(0, 8)}`;

/* Tippen über Pointer-Ereignisse: geht auch mit dem zweiten Finger, während der erste den Regler hält */
function tippen(e, tun, sofort) {
  let p = null;
  e.addEventListener("pointerdown", v => {
    if (v.button > 0) return;
    if (sofort) tun(); else p = {id: v.pointerId, x: v.clientX, y: v.clientY};
  });
  e.addEventListener("pointerup", v => {
    if (p && p.id === v.pointerId && Math.hypot(v.clientX - p.x, v.clientY - p.y) < 14) tun();
    p = null;
  });
  e.addEventListener("pointercancel", () => { p = null; });
  e.addEventListener("click", v => { if (v.detail === 0) tun(); });     // Tastatur
  return e;
}

/* ---------------------------------------------------------------- Tempo: höchstens eine Anfrage unterwegs */
function regler(id) {
  let r = sender.get(id);
  if (r) return r;
  r = {soll: null, wert: null, laeuft: null, letzte: 0, haelt: 0, ruheBis: 0, uhr: 0};
  const pumpe = () => {
    clearTimeout(r.uhr);
    if (r.laeuft || r.soll == null) return;
    const warten = 80 - (performance.now() - r.letzte);
    if (warten > 0) { r.uhr = setTimeout(pumpe, warten); return; }
    const w = r.soll;
    r.soll = null;
    r.letzte = performance.now();
    r.laeuft = api("POST", `api/loks/${id}/tempo`, befehl({wert: w}))
      .catch(e => { r.soll = null; r.ruheBis = 0; r.wert = null; fehler(e); })
      .finally(() => {
        r.laeuft = null;
        if (r.soll != null) return pumpe();
        if (r.wert != null) r.ruheBis = performance.now() + 500;
        setTimeout(zeichnen, 520);
        zeichnen();
      });
  };
  r.setzen = w => { r.wert = r.soll = w; pumpe(); zeichnen(); };
  r.verwerfen = () => { r.soll = null; r.wert = null; r.ruheBis = 0; clearTimeout(r.uhr); };
  /* eigener Wert, solange der Finger hält oder unterwegs ist; sonst gilt, was der Server meldet */
  r.gezeigt = sonst => r.wert != null && (r.haelt || r.laeuft || r.soll != null || performance.now() < r.ruheBis) ? r.wert : sonst;
  sender.set(id, r);
  return r;
}

function halt(lok) {
  const r = regler(lok.id), unterwegs = r.laeuft;
  r.verwerfen();
  const senden = () => api("POST", `api/loks/${lok.id}/halt`, befehl({})).catch(fehler);
  senden();
  unterwegs?.then(senden);                    // sonst könnte das alte Tempo nach dem Halt ankommen
  zeichnen();
}

function stopp() {
  const laufende = [...sender.values()].map(r => { const l = r.laeuft; r.verwerfen(); return l; }).filter(Boolean);
  Suite.stopp();
  if (laufende.length) Promise.all(laufende).then(() => Suite.stopp());    // ein spätes Tempo gleich wieder überholen
}

/* ---------------------------------------------------------------- Momentfunktion: an, solange gedrückt */
function momentKnopf(knopf, lokId, nr) {
  let an = null, kette = Promise.resolve();
  const ruf = daten => api("POST", `api/loks/${lokId}/funktion`, {nr, ...daten});
  const los = () => {
    if (!an) return;
    clearInterval(an.uhr);
    gehalten.delete(los);
    an = null;
    knopf.setAttribute("aria-pressed", "false");
    kette = kette.then(() => ruf({an: false})).catch(fehler);    // erst nach dem „an“
  };
  const druck = zeiger => {
    if (an) return;
    an = {zeiger, uhr: setInterval(() => ruf({an: true, erneuern: true}).catch(() => {}), 3000)};
    gehalten.add(los);
    knopf.setAttribute("aria-pressed", "true");
    kette = kette.then(() => ruf({an: true})).catch(fehler);
  };
  knopf.addEventListener("pointerdown", v => {
    if (v.button > 0 || an) return;
    try { knopf.setPointerCapture(v.pointerId); } catch { /* Zeiger schon weg */ }
    druck(v.pointerId);
  });
  for (const typ of ["pointerup", "pointercancel", "lostpointercapture"])
    knopf.addEventListener(typ, v => { if (an && v.pointerId === an.zeiger) los(); });
  knopf.addEventListener("keydown", v => { if ((v.key === " " || v.key === "Enter") && !v.repeat) { v.preventDefault(); druck("taste"); } });
  knopf.addEventListener("keyup", v => { if (v.key === " " || v.key === "Enter") los(); });
  knopf.addEventListener("blur", los);
  knopf.momentAn = () => !!an;
}
const allesLoslassen = () => [...gehalten].forEach(los => los());
addEventListener("blur", allesLoslassen);
addEventListener("pagehide", allesLoslassen);
document.addEventListener("visibilitychange", () => document.hidden && allesLoslassen());

/* ---------------------------------------------------------------- Ein Fahrpult */
function pultBauen(platz, mitZahnrad) {
  const p = {platz, bau: null, gefragt: null, offenSeit: 0, offenUhr: 0};
  const lok = () => S.loks[S.plaetze[platz]];
  p.wahl = tippen(el("button", {type: "button", class: "wahl"}), () => lokliste(platz));
  const zahnrad = mitZahnrad && tippen(el("button", {type: "button", class: "nur-icon", "aria-label": "Einstellungen"},
    symbol("zahnrad")), einstellungen);
  p.schnell = el("div", {class: "schnell"});
  p.anzeige = el("div", {class: "anzeige"});
  p.railcom = el("div", {class: "railcom"});
  p.hinweis = el("div", {class: "kann-nicht"});
  p.fuellung = el("div", {class: "fuellung"});
  p.griff = el("div", {class: "griff"});
  p.bahn = el("div", {class: "bahn"},
    [25, 50, 75].map(m => el("div", {class: "marke", style: `bottom:calc(22px + (100% - 44px)*${m / 100})`})),
    p.fuellung, el("div", {class: "nullmarke"}), p.griff);
  p.regler = el("div", {class: "regler", role: "slider", tabindex: 0, "aria-label": "Tempo", "aria-valuemin": 0,
    "aria-valuemax": 1000, "aria-orientation": "vertical"}, p.bahn);

  const jetzt = () => { const l = lok(); return l && l.can_id != null ? regler(l.id).gezeigt(zustand(l).tempo) ?? 0 : null; };
  const aendern = d => { const l = lok(), w = jetzt(); if (w != null) regler(l.id).setzen(rund(w + d)); };

  let zug = null;
  p.regler.addEventListener("pointerdown", v => {
    const l = lok();
    if (zug || v.button > 0 || !l || l.can_id == null) return;
    try { p.regler.setPointerCapture(v.pointerId); } catch { /* egal */ }
    const r = regler(l.id), start = jetzt();
    zug = {id: v.pointerId, y: v.clientY, start, r, bewegt: false, weg: Math.max(1, p.bahn.clientHeight - 44)};
    r.wert = start;
    r.haelt++;
    p.regler.classList.add("haelt");
  });
  p.regler.addEventListener("pointermove", v => {
    if (!zug || v.pointerId !== zug.id) return;
    const dy = zug.y - v.clientY;
    if (!zug.bewegt && Math.abs(dy) < 6) return;          // Berühren allein ändert nichts
    zug.bewegt = true;
    const roh = zug.start + dy / zug.weg * 1000;
    const w = roh < 45 ? 0 : rund(roh);                    // Rastung bei 0
    if (w !== zug.r.wert) zug.r.setzen(w);
  });
  const zugEnde = v => {
    if (!zug || v.pointerId !== zug.id) return;
    const z = zug;
    zug = null;
    p.regler.classList.remove("haelt");
    z.r.haelt--;
    if (z.bewegt) z.r.ruheBis = performance.now() + 500;
    else if (v.type === "pointerup") {
      const g = p.griff.getBoundingClientRect();
      if (v.clientY < g.top) aendern(100);
      else if (v.clientY > g.bottom) aendern(-100);
    }
    setTimeout(zeichnen, 520);
    zeichnen();
  };
  for (const typ of ["pointerup", "pointercancel", "lostpointercapture"]) p.regler.addEventListener(typ, zugEnde);
  p.regler.addEventListener("keydown", v => {
    const d = {ArrowUp: 25, ArrowRight: 25, ArrowDown: -25, ArrowLeft: -25, PageUp: 100, PageDown: -100, Home: -1000, End: 1000}[v.key];
    if (d) { v.preventDefault(); aendern(d); }
  });

  const stufe = (text, d, name) => {
    const b = el("button", {type: "button", class: "stufe", "aria-label": name}, text);
    let uhr;
    const ende = () => { clearTimeout(uhr); clearInterval(uhr); };
    b.addEventListener("pointerdown", v => {
      if (v.button > 0) return;
      ende();
      aendern(d);
      uhr = setTimeout(() => { uhr = setInterval(() => aendern(d), 150); }, 400);
    });
    for (const typ of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(typ, ende);
    b.addEventListener("click", v => { if (v.detail === 0) aendern(d); });
    return b;
  };
  const richtung = (wert, pfeil, text, name) => tippen(el("button", {type: "button", class: "bedien", "aria-pressed": "false",
    "aria-label": name}, el("span", {class: "pfeil"}, pfeil), el("small", {}, text)), () => {
    const l = lok();
    if (!l || l.can_id == null || zustand(l).richtung === wert) return;
    regler(l.id).verwerfen();
    api("POST", `api/loks/${l.id}/richtung`, befehl({richtung: wert})).catch(fehler);
  });
  p.zurueck = richtung(2, "◄", "zurück", "Richtung rückwärts");
  p.vor = richtung(1, "►", "vor", "Richtung vorwärts");
  p.halt = tippen(el("button", {type: "button", class: "halt"}, "HALT"), () => { const l = lok(); if (l && l.can_id != null) halt(l); }, true);
  p.funktionen = el("div", {class: "funktionen bedien"});
  p.wurzel = el("section", {class: "pult", "aria-label": "Fahrpult " + platz},
    el("div", {class: "pult-kopf"}, p.wahl, zahnrad),
    p.schnell, p.anzeige, p.railcom,
    el("div", {class: "regler-reihe bedien"}, stufe("−", -25, "langsamer"), p.regler, stufe("+", 25, "schneller")),
    el("div", {class: "fahrt"}, p.zurueck, p.halt, p.vor),
    p.funktionen, p.hinweis);
  p.wurzel.addEventListener("contextmenu", v => v.preventDefault());

  p.zeichnen = () => {
    const l = lok(), z = zustand(l), fahrbar = !!l && l.can_id != null;
    // Kopf und Funktionen nur neu bauen, wenn sich die Lok ändert: ein gehaltener Knopf darf nie verschwinden
    const z0 = zentrale();
    const bau = JSON.stringify(l ? [l.id, l.name, l.protokoll, l.adresse, l.bild, l.funktionen,
      z0.name, z0.protokolle, z0.funktion_max] : null);
    if (bau !== p.bau) {
      allesLoslassen();
      p.bau = bau;
      p.wahl.replaceChildren(l?.bild ? el("img", {src: bildUrl(l), alt: ""}) : symbol("lok"),
        el("span", {class: "text"}, el("b", {}, l ? l.name : "Lok wählen"), el("small", {}, l ? kennung(l) : "antippen")));
      p.funktionen.replaceChildren(...(l ? l.funktionen.filter(f => f.sichtbar).map(f => {
        const nein = Suite.kannNicht(z0, l.protokoll, f.nr);
        const b = el("button", {type: "button", class: "fkt" + (f.art === "moment" ? " moment" : ""), "aria-pressed": "false",
          disabled: !!nein, title: nein,
          "aria-label": `${f.name || Suite.SYMBOLE[f.symbol]}, F${f.nr}${f.art === "moment" ? ", gedrückt halten" : ""}${nein ? ". " + nein : ""}`,
          dataset: {nr: f.nr}},
          el("span", {class: "nr"}, "F" + f.nr), symbol(f.symbol), el("span", {class: "name"}, f.name || Suite.SYMBOLE[f.symbol]));
        if (f.art === "moment") momentKnopf(b, l.id, f.nr);
        else tippen(b, () => api("POST", `api/loks/${l.id}/funktion`,
          {nr: f.nr, an: !zustand(S.loks[l.id]).funktionen[f.nr]}).catch(fehler));
        return b;
      }) : []));
      // eine Lok, die hier gar nicht fährt, erklärt schon die Anzeige
      p.hinweis.textContent = l && !Suite.kannNicht(z0, l.protokoll)
        ? l.funktionen.filter(f => f.sichtbar).map(f => Suite.kannNicht(z0, l.protokoll, f.nr)).find(Boolean) || "" : "";
      if (!p.funktionen.children.length && l) p.funktionen.append(el("div", {class: "keine"}, "Keine Funktionen eingetragen."));
    }
    for (const b of p.funktionen.querySelectorAll(".fkt"))
      if (!b.momentAn?.()) b.setAttribute("aria-pressed", String(!!z.funktionen[b.dataset.nr]));

    const andere = Object.values(S.loks).filter(x => x.zuletzt && x.id !== l?.id).sort((a, b) => b.zuletzt - a.zuletzt).slice(0, 3);
    const schnellBau = JSON.stringify(andere.map(x => [x.id, x.name]));
    if (schnellBau !== p.schnellBau) {
      p.schnellBau = schnellBau;
      p.schnell.replaceChildren(...andere.map(x => tippen(el("button", {type: "button"}, el("span", {}, x.name)),
        () => setzen(platz, x.id))));
    }

    const nichtHier = fahrbar ? Suite.kannNicht(z0, l.protokoll) : null;
    const rc = fahrbar && !nichtHier && S.railcom[l.can_id];
    const frisch = rc && rc.bis > performance.now() && (rc.kmh != null || rc.guete != null);
    p.railcom.textContent = frisch ? ["RailCom", rc.kmh != null && `${rc.kmh} km/h`, rc.guete != null && `Empfang ${rc.guete} %`]
      .filter(Boolean).join(" · ") : "";
    clearTimeout(p.rcUhr);
    if (frisch) p.rcUhr = setTimeout(zeichnen, rc.bis - performance.now() + 50);
    const wert = fahrbar ? regler(l.id).gezeigt(z.tempo) : null;
    const einheit = l?.vmax ? "km/h" : "%", zahl = w => l?.vmax ? Math.round(w * l.vmax / 1000) : Math.round(w / 10);
    if (fahrbar && z.bestaetigt === false) {
      if (!p.offenSeit) { p.offenSeit = performance.now(); p.offenUhr = setTimeout(zeichnen, 900); }
    } else { p.offenSeit = 0; clearTimeout(p.offenUhr); }
    const offen = p.offenSeit && performance.now() - p.offenSeit > 800;
    if (l && !fahrbar) p.anzeige.replaceChildren(el("span", {class: "satz"},
      l.protokoll === "mfx" ? "Adresse noch unbekannt: bitte anlernen." : "Kein Decoder eingetragen."));
    else if (nichtHier) p.anzeige.replaceChildren(el("span", {class: "satz"}, nichtHier));
    else p.anzeige.replaceChildren(el("span", {class: "zahl"}, wert == null ? "–" : String(zahl(wert))),
      el("span", {class: "einheit"}, wert == null ? (l ? "unbekannt" : "") : einheit),
      offen ? el("span", {class: "offen"}, "nicht bestätigt") : "");

    p.griff.style.bottom = `calc((100% - 44px)*${(wert ?? 0) / 1000})`;
    p.fuellung.style.height = wert ? `calc(22px + (100% - 44px)*${wert / 1000})` : "0";
    p.griff.textContent = wert === 0 ? "0" : "";
    p.griff.toggleAttribute("data-null", wert === 0);
    p.regler.classList.toggle("unbekannt", fahrbar && wert == null);
    p.regler.setAttribute("aria-valuenow", wert ?? 0);
    p.regler.setAttribute("aria-valuetext", wert == null ? "unbekannt" : `${zahl(wert)} ${einheit}`);
    p.zurueck.setAttribute("aria-pressed", String(z.richtung === 2));
    p.vor.setAttribute("aria-pressed", String(z.richtung === 1));
    p.wurzel.classList.toggle("gesperrt", sperre() || !!S.anlage.exklusiv || !fahrbar || !!nichtHier);
    p.wurzel.classList.toggle("angehalten", !!halt_aktiv());     // Richtung und Funktionen gehen, Tempo nicht
    p.wurzel.classList.toggle("ohne-halt", sperre() || !fahrbar || !!nichtHier);      // HALT geht auch während „exklusiv“
    // beim Auflegen auf ein Pult einmal den echten Zustand erfragen
    if (fahrbar && !nichtHier && !sperre() && !S.anlage.exklusiv && p.gefragt !== l.id) {
      p.gefragt = l.id;
      api("POST", `api/loks/${l.id}/abfragen`, {}).catch(() => {});
    } else if (sperre()) p.gefragt = null;
  };
  return p;
}

async function setzen(platz, id) {
  allesLoslassen();
  S.plaetze[platz] = id;
  zeichnen();
  await api("POST", `api/plaetze/${encodeURIComponent(platz)}`, {lok: id}).catch(fehler);
}

/* ---------------------------------------------------------------- Seite */
let zweispaltig = null;
function aufbauen() {
  const zwei = !platzName && !Suite.eingebettet && innerWidth >= 760;
  if (zwei === zweispaltig) return;
  zweispaltig = zwei;
  allesLoslassen();
  const erster = platzName && /^[A-Za-z0-9_-]{1,30}$/.test(platzName) ? platzName : "haupt";
  pulte.splice(0, pulte.length, ...(zwei ? [erster, "haupt-2"] : [erster]).map((n, i) => pultBauen(n, Suite.eingebettet && i === 0)));
  $("pulte").classList.toggle("zwei", zwei);
  $("pulte").replaceChildren(...pulte.map(p => p.wurzel));
  zeichnen();
}

function streifen() {
  const a = S.anlage, f = [];
  const imHub = Suite.eingebettet;           // Bahn, Bus, Strom und Simulation zeigt dann schon die Leiste des Hubs
  if (!S.verbunden) { if (S.geladen) f.push(["fehler", "Keine Verbindung"]); }
  else if (imHub) {
    if (a.exklusiv) f.push(["warn", "Pausiert: " + (a.exklusiv.grund || "Bus belegt")]);
    if (a.angehalten) f.push(["warn", "Halt aktiv, „Fahrt frei“ drücken"]);
  }
  else if (!a.bahn) f.push(["fehler", "Der Bahn-Dienst läuft nicht"]);
  else if (!a.bus.ok) f.push(["fehler", "Bus: " + a.bus.text]);
  else {
    if (a.nur_lesen) f.push(["warn", "Nur lesen: es wird nichts gesendet, auch kein STOPP"]);
    if (a.exklusiv) f.push(["warn", "Pausiert: " + (a.exklusiv.grund || "Bus belegt")]);
    if (a.gleisspannung === false) f.push(["warn", "Gleisspannung aus"]);
    if (a.angehalten) f.push(["warn", "Halt aktiv, „Fahrt frei“ drücken"]);
    if (!zentrale().stopp_bestaetigt) f.push(["warn", `${zentrale().name} bestätigt STOPP nicht: nachsehen, ob alles steht`]);
  }
  const s = $("streifen"), simulation = !imHub && !!a.simulation;
  s.hidden = !f.length && !simulation;
  s.dataset.art = f[0]?.[0] ?? "";
  const text = f.map(x => x[1]).join(" · ");
  const bau = JSON.stringify([simulation, text]);
  if (s.dataset.bau === bau) return;
  s.dataset.bau = bau;
  s.replaceChildren(...[simulation && el("b", {}, el("span", {}, "SIMULATION")), simulation && text ? " " : "", text].filter(Boolean));
}

let geplant = false;
function zeichnen() {
  if (geplant) return;
  geplant = true;
  queueMicrotask(() => {
    geplant = false;
    const a = S.anlage, an = S.verbunden && a.bahn ? a.gleisspannung : null;
    const lampe = $("gleis");
    const haelt = halt_aktiv() && an !== false;
    lampe.dataset.st = haelt ? "halt" : an === true ? "an" : an === false ? "aus" : "";
    lampe.textContent = haelt ? "Halt" : an === true ? "Gleis an" : an === false ? "Gleis aus" : "Gleis ?";
    $("gleis-ein").hidden = an === true && !haelt || sperre() || !!a.exklusiv;
    $("gleis-ein").textContent = haelt ? "Fahrt frei" : "Gleis ein";
    streifen();
    pulte.forEach(p => p.zeichnen());
  });
}

function uebernehmen(d) {
  if (d.loks) S.loks = Object.fromEntries(d.loks.map(l => [l.id, l]));
  for (const k of ["plaetze", "einstellungen", "nachbarn", "anlage", "zustaende"]) if (d[k]) S[k] = d[k];
  if (d.railcom) { S.railcom = {}; Object.values(d.railcom).forEach(railcomMerken); }
}

let strom = null, ausfaelle = 0;
function verbinden() {
  strom?.schliessen();
  strom = Suite.ereignisse("api/ereignisse", (typ, d) => {
    if (typ === "stand") { uebernehmen(d); S.geladen = true; verbunden(true); }
    else if (typ === "liste") uebernehmen(d);
    else if (typ === "anlage") S.anlage = d;
    else if (typ === "zustand") S.zustaende[d.can] = d;
    else if (typ === "zustaende") S.zustaende = d;
    else if (typ === "railcom") railcomMerken(d);
    zeichnen();
  }, da => { if (!da) verbunden(false); });
}
function verbunden(ja) {
  if (S.verbunden === ja) return;
  S.verbunden = ja;
  if (!ja) {
    allesLoslassen();
    for (const r of sender.values()) r.verwerfen();
    for (const p of pulte) p.gefragt = null;
  }
  zeichnen();
}
async function herzschlag() {
  try {
    await api("POST", "api/da", {geraet}, {zeit: 2500});
    ausfaelle = 0;
    if (!S.verbunden && S.geladen) verbinden();          // der alte Strom kann tot sein, ohne es zu merken
  } catch {
    if (++ausfaelle >= 2) { S.geladen = true; verbunden(false); zeichnen(); }
  }
  setTimeout(herzschlag, 2000);
}

/* ---------------------------------------------------------------- Dialoge */
function dialog(titel, {blatt = true, beimSchliessen} = {}) {
  const inhalt = el("div");
  const d = el("dialog", {class: blatt ? "blatt" : "", onclose: () => { d.remove(); beimSchliessen?.(); }},
    el("div", {class: "dialog-kopf"}, el("h2", {}, titel),
      // ein offener Dialog sperrt die Kopfzeile: STOPP muss trotzdem erreichbar bleiben
      !Suite.eingebettet && tippen(el("button", {type: "button", class: "stopp"}, "STOPP"), stopp, true),
      el("button", {type: "button", class: "nur-icon still", "aria-label": "Schließen", onclick: () => d.close()}, symbol("schliessen"))),
    inhalt);
  document.body.append(d);
  d.showModal();
  return {d, inhalt, zu: () => d.close()};
}
const knopf = (text, tun, klasse, zeichen) => el("button", {type: "button", class: klasse, onclick: tun}, zeichen && symbol(zeichen), text);

function lokliste(platz) {
  allesLoslassen();
  const {inhalt, zu} = dialog("Lok wählen");
  const suche = el("input", {type: "search", placeholder: "Suchen …", "aria-label": "Lok suchen", oninput: () => fuellen()});
  const liste = el("ul", {class: "liste lokliste"});
  const fuellen = () => {
    const s = suche.value.trim().toLowerCase();
    const loks = Object.values(S.loks).filter(l => !s || (l.name + " " + kennung(l)).toLowerCase().includes(s))
      .sort((a, b) => b.favorit - a.favorit || b.zuletzt - a.zuletzt || a.name.localeCompare(b.name, "de"));
    liste.replaceChildren(...loks.map(l => el("li", {},
      el("button", {type: "button", class: "eintrag", "aria-current": S.plaetze[platz] === l.id ? "true" : null,
        onclick: () => { zu(); setzen(platz, l.id); }},
        l.bild ? el("img", {src: bildUrl(l), alt: ""}) : el("span", {class: "ohne-bild"}),
        el("span", {class: "eintrag-text"}, el("b", {}, l.name), el("span", {class: "sub"}, kennung(l)))),
      el("button", {type: "button", class: "nur-icon still", "aria-pressed": String(l.favorit), "aria-label": "Favorit: " + l.name,
        onclick: () => api("POST", `api/loks/${l.id}/favorit`, {an: !l.favorit}).then(() => { l.favorit = !l.favorit; fuellen(); }).catch(fehler)},
        symbol("stern")),
      el("button", {type: "button", class: "nur-icon still", "aria-label": "Bearbeiten: " + l.name,
        onclick: () => { zu(); bearbeiten(l, platz); }}, symbol("stift")))));
    if (!loks.length) liste.replaceChildren(el("li", {class: "eintrag sub"}, s ? "Nichts gefunden." : "Noch keine Loks."));
  };
  inhalt.append(suche, el("div", {style: "height:8px"}), liste, el("div", {class: "knoepfe"},
    knopf("Neue Lok", () => { zu(); bearbeiten(null, platz); }, "haupt", "plus"),
    knopf("Anlernen", () => { zu(); anlernen(platz); }, "", "suche"),
    knopf("Ein- und ausgeben", () => { zu(); importieren(); }, "", "hochladen")));
  fuellen();
}

function bearbeiten(lok, platz) {
  const {inhalt, zu} = dialog(lok ? "Lok bearbeiten" : "Neue Lok");
  const m = lok ? structuredClone(lok) : {name: "", protokoll: "dcc", adresse: 3, vmax: null,
    funktionen: [{nr: 0, name: "Licht", symbol: "licht", art: "dauer", dauer_s: null, sichtbar: true}]};
  const zahl = v => v.trim() === "" ? null : Number(v.replace(",", "."));
  const feld = (text, e) => el("label", {class: "feld"}, el("span", {}, text), e);
  const auswahl = (werte, wert, tun, name) => el("select", {value: wert, "aria-label": name, onchange: e => tun(e.target.value)},
    werte.map(([v, t, aus]) => el("option", {value: v, disabled: !!aus}, t)));
  const c = zentrale(), grund = el("div", {class: "kann-nicht"});
  /* gespeichert werden darf alles (die Lok kann auch an einer anderen Anlage fahren), nur gesagt wird es */
  const pruefen = () => {
    const nein = Suite.kannNicht(c, m.protokoll) || m.funktionen.map(f => Suite.kannNicht(c, m.protokoll, f.nr)).find(Boolean);
    grund.textContent = nein || "";
  };
  const liste = el("div");
  const funktionen = () => {
    liste.replaceChildren(...m.funktionen.map(f => el("div", {class: "fzeile"},
      el("input", {type: "number", min: 0, max: 31, inputmode: "numeric", value: f.nr, "aria-label": "F-Nummer",
        oninput: e => { f.nr = zahl(e.target.value); pruefen(); }}),
      el("input", {class: "fname", value: f.name, maxlength: 40, placeholder: "Name", "aria-label": "Name der Funktion",
        oninput: e => { f.name = e.target.value; }}),
      el("button", {type: "button", class: "nur-icon still", "aria-label": "Funktion entfernen",
        onclick: () => { m.funktionen.splice(m.funktionen.indexOf(f), 1); funktionen(); }}, symbol("papierkorb")),
      auswahl(Object.entries(Suite.SYMBOLE), f.symbol, v => { f.symbol = v; }, "Symbol"),
      auswahl([["dauer", "an / aus"], ["moment", "solange gedrückt"], ["zeit", "für eine Zeit"]], f.art,
        v => { f.art = v; f.dauer_s = v === "zeit" ? f.dauer_s || 5 : null; funktionen(); }, "Art"),
      f.art === "zeit" && el("label", {class: "schalter"}, el("input", {type: "number", min: 0.1, step: 0.1, value: f.dauer_s,
        inputmode: "decimal", oninput: e => { f.dauer_s = zahl(e.target.value); }}), "s"),
      el("label", {class: "schalter"}, el("input", {type: "checkbox", checked: f.sichtbar,
        onchange: e => { f.sichtbar = e.target.checked; }}), "sichtbar"))));
    pruefen();
  };
  let basis = lok?.stand;                       // worauf die Änderung beruht: nie still überschreiben
  const speichern = async e => {
    e?.preventDefault();
    const daten = {name: m.name, protokoll: m.protokoll, adresse: m.adresse, vmax: m.vmax, funktionen: m.funktionen,
      mfx_uid: m.mfx_uid ?? null, stand: basis};
    try {
      const a = await api(lok ? "PUT" : "POST", lok ? `api/loks/${lok.id}` : "api/loks", daten);
      S.loks[a.lok.id] = a.lok;
      zu();
      if (a.warnung) meldung(a.warnung, "warn"); else meldung("Gespeichert", "ok");
      if (!lok) setzen(platz, a.lok.id);
      zeichnen();
    } catch (f) {
      if (f.status !== 409 || !f.daten?.lok) return fehler(f);
      inzwischen(daten, f.daten.lok);
    }
  };
  const inzwischen = (mein, jetzt) => {
    const d = dialog("Inzwischen geändert", {blatt: false});
    d.inhalt.append(el("p", {}, "Diese Lok wurde woanders geändert, während sie hier offen war."),
      el("ul", {class: "liste"}, unterschiede(mein, jetzt).map(([was, meins, deren]) => el("li", {class: "eintrag"},
        el("span", {class: "eintrag-text unterschied"}, el("b", {}, was), el("span", {}, "hier: " + meins),
          el("span", {}, "gespeichert: " + deren))))),
      el("div", {class: "knoepfe ende"},
        knopf("Gespeichertes laden", () => { d.zu(); zu(); S.loks[jetzt.id] = jetzt; zeichnen(); bearbeiten(jetzt, platz); }),
        knopf("Meine Fassung speichern", () => { d.zu(); basis = jetzt.stand; speichern(); }, "haupt")));
  };
  inhalt.append(el("form", {onsubmit: speichern, novalidate: true},
    feld("Name", el("input", {value: m.name, maxlength: 60, oninput: e => { m.name = e.target.value; }})),
    feld("Protokoll", auswahl(Object.entries(Suite.PROTOKOLLE).map(([v, t]) =>
      Suite.kannNicht(c, v) ? [v, `${t} – nicht mit ${c.name}`, v !== m.protokoll] : [v, t]), m.protokoll ?? "dcc",
      v => { m.protokoll = v; pruefen(); }, "Protokoll")),
    feld("Adresse", el("input", {inputmode: "numeric", value: m.adresse ?? "", oninput: e => { m.adresse = zahl(e.target.value); }})),
    feld("Höchstgeschwindigkeit in km/h (leer: Anzeige in %)", el("input", {inputmode: "numeric", value: m.vmax ?? "",
      oninput: e => { m.vmax = zahl(e.target.value); }})),
    grund,
    el("h3", {}, "Funktionen"), liste,
    knopf("Funktion hinzufügen", () => {
      let nr = 0;
      while (m.funktionen.some(f => f.nr === nr)) nr++;
      const max = Suite.funktionMax(c, m.protokoll);
      if (nr > max) return meldung(`Mehr als F${max} gibt es hier nicht.`, "warn");
      m.funktionen.push({nr, name: "", symbol: "funktion", art: "dauer", dauer_s: null, sichtbar: true});
      funktionen();
    }, "", "plus"),
    el("div", {class: "knoepfe ende"},
      lok && knopf("Löschen", async () => {
        if (!await Suite.fragen({titel: `„${lok.name}“ löschen?`, ja: "Löschen", gefahr: true,
          text: "Die Lok kommt in den Papierkorb der Lokliste, für alle Module."})) return;
        api("DELETE", `api/loks/${lok.id}`).then(() => { zu(); meldung("Gelöscht", "ok"); }).catch(fehler);
      }, "gefahr"),
      lok && S.nachbarn.betriebswerk && knopf("Akte öffnen", () => Suite.oeffnen("betriebswerk", "#/fahrzeug/" + lok.id), "", "datei"),
      el("button", {type: "submit", class: "haupt"}, "Speichern"))));
  funktionen();
}

/* [Feld, hier, gespeichert] für alles, was sich unterscheidet */
function unterschiede(a, b) {
  const funktion = f => f ? `${f.name || "Funktion"} (${Suite.SYMBOLE[f.symbol]}, ${{dauer: "an/aus", moment: "gedrückt",
    zeit: f.dauer_s + " s"}[f.art]}${f.sichtbar ? "" : ", unsichtbar"})` : "fehlt";
  const zeilen = [["Name", a.name, b.name], ["Adresse", kennung(a), kennung(b)],
    ["Höchstgeschwindigkeit", a.vmax ?? "keine", b.vmax ?? "keine"]];
  const nr = [...new Set([...a.funktionen, ...b.funktionen].map(f => f.nr))].sort((x, y) => x - y);
  for (const n of nr) zeilen.push(["F" + n, funktion(a.funktionen.find(f => f.nr === n)), funktion(b.funktionen.find(f => f.nr === n))]);
  return zeilen.filter(([, x, y]) => String(x) !== String(y));
}

function anlernen(platz) {
  let uhr = 0, offen = true, alt = "";
  const {inhalt, zu} = dialog("Anlernen", {beimSchliessen: () => { offen = false; clearTimeout(uhr); }});
  const liste = el("ul", {class: "liste"});
  const womit = zentrale().ms2 ? "an der MS2" : `mit einem anderen Regler an der ${zentrale().name}`;
  inhalt.append(el("p", {}, `Die Lok ${womit} fahren. Sie erscheint dann hier.`), liste);
  const zuordnen = (can_id, lok) => api("POST", "api/unbekannt", {can_id, lok}).then(a => {
    S.loks[a.lok.id] = a.lok;
    zu();
    setzen(platz, a.lok.id);
    bearbeiten(a.lok, platz);
  }).catch(fehler);
  const laden = async () => {
    try {
      const {loks} = await api("GET", "api/unbekannt");
      const ohne = Object.values(S.loks).filter(l => l.protokoll === "mfx" && l.adresse == null);
      const neu = JSON.stringify([loks.map(l => l.can_id), ohne.map(l => l.id)]);
      if (neu !== alt) {
        alt = neu;
        liste.replaceChildren(...loks.map(u => el("li", {class: "eintrag", style: "flex-wrap:wrap"},
          el("span", {class: "eintrag-text"}, el("b", {}, `${u.protokoll === "mfx" ? "mfx, SID" : u.protokoll.toUpperCase()} ${u.adresse}`),
            el("span", {class: "sub"}, "ist gefahren")),
          knopf("Neue Lok", () => zuordnen(u.can_id), "haupt"),
          u.protokoll === "mfx" && ohne.map(l => knopf("Ist " + l.name, () => zuordnen(u.can_id, l.id))))));
        if (!loks.length) liste.replaceChildren(el("li", {class: "eintrag sub"}, "Noch nichts gesehen …"));
      }
    } catch (f) { fehler(f); }
    if (offen) uhr = setTimeout(laden, 1500);
  };
  laden();
}

function importieren() {
  const {inhalt, zu} = dialog("Loks ein- und ausgeben");
  Einlesen.zeigen(inhalt, {fertig: zu});
}

function einstellungen() {
  allesLoslassen();
  const {inhalt, zu} = dialog("Einstellungen");
  const halten = el("input", {type: "checkbox", role: "switch", checked: S.einstellungen.stopp_bei_trennung});
  inhalt.append(...[
    el("label", {class: "schalter"}, halten, "Loks anhalten, wenn das letzte Gerät die Verbindung verliert"),
    el("label", {class: "feld"}, el("span", {}, "Darstellung"), el("select", {value: Suite.thema(), onchange: v => Suite.thema(v.target.value)},
      [["auto", "wie das Gerät"], ["hell", "hell"], ["dunkel", "dunkel"]].map(([w, t]) => el("option", {value: w}, t)))),
    !Suite.eingebettet && el("p", {}, el("a", {href: "/hub/"}, "Einstellungen des Hubs")),
    el("div", {class: "knoepfe ende"}, knopf("Speichern", () =>
      api("PUT", "api/einstellungen", {stopp_bei_trennung: halten.checked})
        .then(n => { S.einstellungen = n; zu(); meldung("Gespeichert", "ok"); }).catch(fehler), "haupt"))].filter(Boolean));
}

/* ---------------------------------------------------------------- Start */
tippen($("stopp"), stopp, true);
tippen($("gleis-ein"), () => api("POST", "api/gleisspannung", {ein: true}, {zeit: 25000}).catch(fehler));
$("einstellungen").append(symbol("zahnrad"));
$("einstellungen").addEventListener("click", einstellungen);
$("zum-hub").append(symbol("teilen"));
addEventListener("resize", aufbauen);
document.addEventListener("gesturestart", v => v.preventDefault());
aufbauen();
verbinden();
herzschlag();
})();
