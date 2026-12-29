/* Stellwerk – Decoder-Helfer, ohne Abhängigkeit vom Editor (auch unter node testbar).
 *
 *  DECODER        die bekannten Zubehördecoder mit Einstellmethode und Quelle
 *  einstellung    Adresse + Decoder → Schalterstellung, Ausgang, CV-Werte, Schritte
 *  zeichneSchalter  SVG eines DIP-Schalterblocks
 *  helferHtml / helferBinden  das Bedienfeld (Auswahl, Adresse, Ergebnis)
 *
 *  Adresse = Märklin-Zubehöradresse (MM 1–320, DCC 1–2048). k83/k84/m83/m84 haben 4 Adressen je Decoder,
 *  die Einbau-Decoder für C-Gleis-Weichen nur eine (Dreiwegweiche: zwei).
 *  Nur Daten, die belegt sind. Was fehlt, steht als null/Hinweis da und wird nie geraten.
 */
(function (wurzel) {
  "use strict";

  const PDF = "https://www.maerklin.de/fileadmin/media/service/downloads/support/07420_Grundlagen-zusammengefuegt.pdf";
  const PDF_74462 = "https://static.maerklin.de/damcontent/8d/b3/8db3e9b08de498c2fdd7038db35a0c1b1760429571.pdf";
  const PDF_74466 = "https://static.maerklin.de/damcontent/57/0d/570d981ac2ccd395df4e57a4592b6cc81760429600.pdf";
  const SPEICHER = "stellwerk-decoder-wahl";
  const MM_MAX = 320, DCC_MAX = 2048;

  const DECODER = [
    {id: "k83", name: "Märklin k83 (6083, 60830)", hersteller: "Märklin", gruppe: "Märklin DIP",
     protokolle: ["mm"], schalter: 8, methode: "dip-trinaer", quelle: PDF,
     hinweis: "Nur Motorola – darum müssen an der Mobile Station alle anderen Decoder auch auf MM stehen. 8 Schalter in 4 Paaren, nicht binär. Ausgang 1 liegt unten links, gegen den Uhrzeigersinn bis Ausgang 4 oben links."},
    {id: "k84", name: "Märklin k84 (6084, 60840)", hersteller: "Märklin", gruppe: "Märklin DIP",
     protokolle: ["mm"], schalter: 8, methode: "dip-trinaer", quelle: PDF,
     hinweis: "Nur Motorola – darum müssen an der Mobile Station alle anderen Decoder auch auf MM stehen. Gleiche Schaltertabelle wie der k83."},
    {id: "m83", name: "Märklin m83 (60831, 60832)", hersteller: "Märklin", gruppe: "Märklin DIP",
     protokolle: ["mm", "dcc"], schalter: 10, methode: "dip-binaer", quelle: PDF,
     hinweis: "Gleiches Schema wie der m84. Änderungen gelten erst nach dem Spannungslos-Machen."},
    {id: "m84", name: "Märklin m84 (60841, 60842)", hersteller: "Märklin", gruppe: "Märklin DIP",
     protokolle: ["mm", "dcc"], schalter: 10, methode: "dip-binaer", quelle: PDF,
     hinweis: "Änderungen gelten erst nach dem Spannungslos-Machen."},
    {id: "c-typ4", name: "Märklin C-Gleis-Decoder (74461, 74462, 74467)", hersteller: "Märklin", gruppe: "Märklin DIP",
     protokolle: ["mm", "dcc"], schalter: 10, methode: "dip-adresse", adressen: 1, dccMax: 2044,
     quelle: PDF_74462, quelleText: "Märklin-Anleitung 74462",
     hinweis: "Ein Decoder je Weiche: Die Schalter sind direkt die Adresse, nicht eine Vierergruppe wie beim m84. Es gilt immer die letzte Einstellung, egal ob per Schalter oder CV."},
    {id: "c-74466", name: "Märklin C-Gleis-Decoder Dreiwegweiche (74466)", hersteller: "Märklin", gruppe: "Märklin DIP",
     protokolle: ["mm", "dcc"], schalter: 10, methode: "dip-adresse", adressen: 2, dccMax: 2043,
     quelle: PDF_74466, quelleText: "Märklin-Anleitung 74466",
     hinweis: "Die Schalter sind direkt die erste Adresse. Es gilt immer die letzte Einstellung, egal ob per Schalter oder CV."},
    {id: "c-74460", name: "Märklin C-Gleis-Decoder (74460)", hersteller: "Märklin", gruppe: "Märklin DIP",
     protokolle: ["mm"], schalter: 10, methode: "dip-trinaer", quelle: PDF,
     hinweis: "Nur Motorola – darum müssen an der Mobile Station alle anderen Decoder auch auf MM stehen. Ein Decoder je Weiche. Schalter 1–8 wie beim k83, Schalter 9 und 10 wählen, welchem Ausgang des k83 er entspricht. Schalter 10 ist am Block mit 0 beschriftet."},
    {id: "lernen", name: "Decoder mit Lerntaste", hersteller: "", gruppe: "Andere",
     protokolle: ["mm", "dcc"], schalter: 0, methode: "lernen", quelle: "",
     hinweis: "Gilt für alle Decoder, die ihre Adresse per Tastendruck lernen."},
    {id: "cv", name: "DCC-Decoder per CV", hersteller: "", gruppe: "Andere",
     protokolle: ["dcc"], schalter: 0, methode: "cv", quelle: "",
     hinweis: "Programmiergleis nötig. Manche Hersteller zählen mit einem Versatz von 4 Adressen."},
  ];

  const finde = id => DECODER.find(d => d.id === id) || null;
  const dreier = (n) => { const t = []; for (let i = 0; i < 4; i++) { t.push(n % 3); n = Math.floor(n / 3); } return t; };
  const liste = arr => arr.join(", ");

  /* Schalter 1..8 für Decoder-Nr. d (1..80) nach der trinären Tabelle; true = ON (oben). */
  function trinaerSchalter(d) {
    const s = [];
    for (const t of dreier(d)) s.push(t === 0, t === 1);
    return s;
  }
  /* Schalter 1..9 binär (Werte 1,2,4,…,256). */
  function binaerSchalter(g) {
    const s = [];
    for (let i = 0; i < 9; i++) s.push(((g >> i) & 1) === 1);
    return s;
  }
  const einSchalter = s => s.map((v, i) => v ? i + 1 : 0).filter(Boolean);

  function einstellung(decoderId, adresse, opt) {
    opt = opt || {};
    const dec = finde(decoderId);
    const protokoll = opt.protokoll === "dcc" ? "dcc" : "mm";
    const versatz = !!opt.versatz;
    const e = {decoderId, decoder: dec, adresse, protokoll, decoderNr: null, gruppe: null, ausgang: null,
               adressenVonBis: null, schalter: [], cv: null, schritte: [], warnungen: [], bestaetigt: false};
    if (!dec) { e.warnungen.push("Unbekannter Decoder."); return e; }
    e.schalter = new Array(dec.schalter).fill(null);
    const a = Number(adresse);
    if (!Number.isInteger(a) || a < 1) { e.warnungen.push("Gib eine ganze Adresse ab 1 ein."); return e; }
    const max = protokoll === "dcc" ? dec.dccMax || DCC_MAX : MM_MAX;
    if (a > max) e.warnungen.push(protokoll === "dcc" && dec.dccMax ? `Dieser Decoder kennt nur Adressen bis ${max}.` : `${protokoll === "dcc" ? "DCC" : "MM"} kennt nur Adressen bis ${max}.`);
    if (protokoll === "dcc" && !dec.protokolle.includes("dcc"))
      e.warnungen.push(`${dec.name} kann nur Motorola (MM), kein DCC.`);
    else if (protokoll === "mm" && !dec.protokolle.includes("mm"))
      e.warnungen.push(`${dec.name} kann kein Motorola (MM).`);

    const g = Math.ceil(a / 4);
    e.decoderNr = e.gruppe = g;
    e.ausgang = (a - 1) % 4 + 1;
    e.adressenVonBis = [4 * g - 3, 4 * g];
    let sicher = !e.warnungen.length;

    if (dec.methode === "dip-adresse") {
      // Einzeldecoder: Schalter 1–9 = Adresse binär (Tabelle in der Anleitung, 1–511), keine Vierergruppen
      e.decoderNr = e.gruppe = e.ausgang = null;
      e.adressenVonBis = [a, a + dec.adressen - 1];
      const dcc = protokoll === "dcc";
      if (a <= 511) {
        const s = binaerSchalter(a), ein = einSchalter(s);
        for (let i = 0; i < 9; i++) e.schalter[i] = s[i];
        e.schalter[9] = dcc;
        e.schritte.push("Mach den Decoder spannungslos.");
        e.schritte.push(`Stelle ${ein.length > 1 ? "die Schalter" : "den Schalter"} ${liste(ein)} auf ON (oben), die übrigen von 1–9 auf OFF. Die Werte ${ein.map(i => 2 ** (i - 1)).join(" + ")} ergeben die Adresse ${a}.`);
        e.schritte.push(`Schalter 10 auf ${dcc ? "ON (DCC)" : "OFF (Motorola)"}.`);
        e.schritte.push("Schalte die Spannung wieder ein. Erst dann liest der Decoder die Schalter.");
      } else if (dcc && a <= max) {
        e.warnungen.push("Mit den Schaltern gehen nur Adressen bis 511. Nimm die CV-Programmierung.");
      }
      if (dcc && a <= max) {
        e.cv = {cv1: a % 256, cv9: Math.floor(a / 256)};
        e.schritte.push(`${a <= 511 ? "Alternativ per CV" : "Per CV"} auf dem Programmiergleis: CV1 = ${e.cv.cv1} und CV9 = ${e.cv.cv9}.`);
      }
      if (dec.adressen === 2) e.schritte.push(`Die Dreiwegweiche belegt auch die Folgeadresse ${a + 1}. Vergib sie nirgends sonst.`);
    } else if (dec.methode === "dip-trinaer") {
      if (g > 80) {
        e.warnungen.push("Mit 4 Schalterpaaren sind nur Decoder 1–80 (Adresse 1–320) möglich.");
      } else {
        const s = trinaerSchalter(g);
        for (let i = 0; i < 8; i++) e.schalter[i] = s[i];
        if (a > 256) {
          e.warnungen.push("Berechnet, nicht von Märklin bestätigt: Die Tabelle von Märklin reicht nur bis Adresse 256.");
          sicher = false;
        }
        const ein = einSchalter(s);
        e.schritte.push(ein.length ? `Stelle die Schalter ${liste(ein)} auf ON (oben), alle anderen auf OFF (unten).`
                                   : "Stelle alle Schalter auf OFF (unten).");
        if (dec.id === "c-74460") {
          // Ratgeber Tabelle 5: 1 = beide ON, 2 = nur 10, 3 = nur 9, 4 = beide OFF
          e.schalter[8] = e.ausgang === 1 || e.ausgang === 3;
          e.schalter[9] = e.ausgang === 1 || e.ausgang === 2;
          e.schritte.push(`Schalter 9 auf ${e.schalter[8] ? "ON" : "OFF"}, Schalter 10 (am Block „0“) auf ${e.schalter[9] ? "ON" : "OFF"}. Das ist Ausgang ${e.ausgang} von Decoder ${g}, also Adresse ${a}.`);
        } else
        e.schritte.push(`Die Adresse ${a} liegt auf Ausgang ${e.ausgang} dieses Decoders (Adressen ${e.adressenVonBis[0]}–${e.adressenVonBis[1]}).`);
        e.schritte.push("Schalte die Stromversorgung kurz aus und wieder ein, wenn der Decoder schon lief.");
      }
    } else if (dec.methode === "dip-binaer") {
      const s9 = g <= 511;
      if (!s9) e.warnungen.push("Mit 9 Schaltern sind nur Gruppen bis 511 möglich. Nimm die CV-Programmierung.");
      else {
        const s = binaerSchalter(g);
        for (let i = 0; i < 9; i++) e.schalter[i] = s[i];
      }
      const ein = s9 ? einSchalter(binaerSchalter(g)) : [];
      if (s9) {
        const werte = ein.map(i => 2 ** (i - 1));
        e.schritte.push(`Stelle die Schalter ${ein.length ? liste(ein) : "keinen"} auf ON (oben), die übrigen von 1–9 auf OFF. Die Werte ${werte.length ? werte.join(" + ") : "0"} ergeben Gruppe ${g}.`);
      }
      e.schalter[9] = protokoll === "dcc";
      e.schritte.push(`Schalter 10 auf ${protokoll === "dcc" ? "ON (DCC)" : "OFF (Motorola)"}.`);
      e.schritte.push(`Gruppe ${g} deckt die Adressen ${e.adressenVonBis[0]}–${e.adressenVonBis[1]} ab. Adresse ${a} liegt auf Ausgang ${e.ausgang}.`);
      e.schritte.push("Trenne den Decoder kurz von der Spannung. Die Schalter gelten erst nach dem Einschalten.");
      e.cv = {cv1: g % 64, cv9: Math.floor(g / 64)};
      e.schritte.push(`Alternativ per CV auf dem Programmiergleis: alle Schalter 1–9 auf OFF, dann CV1 = ${e.cv.cv1} und CV9 = ${e.cv.cv9}.`);
    } else if (dec.methode === "cv") {
      const gv = g + (versatz ? 1 : 0);
      e.cv = {cv1: gv % 64, cv9: Math.floor(gv / 64)};
      e.schritte.push("Stelle den Decoder aufs Programmiergleis.");
      e.schritte.push(`Schreibe CV1 = ${e.cv.cv1} und CV9 = ${e.cv.cv9}.`);
      e.schritte.push(`Das ist die Gruppe ${gv}: CV1 = Gruppe mod 64, CV9 = Gruppe geteilt durch 64 (abgerundet).`);
      e.schritte.push(`Adresse ${a} liegt auf Ausgang ${e.ausgang}.`);
      if (versatz) e.schritte.push("Versatz 4 ist aktiv: Die Gruppe ist um 1 höher, weil dieser Hersteller mit Adresse 5 statt 1 beginnt.");
      else e.schritte.push("Zählt dein Hersteller mit Versatz 4, schalte den Haken „Hersteller zählt mit Versatz 4“ ein. Prüfe sonst die Anleitung.");
      e.warnungen.push("Berechnet nach dem Märklin-Schema, nicht für deinen Decoder bestätigt. Prüfe die Anleitung.");
      sicher = false;
    } else { // lernen
      e.schritte.push("Drücke die Lerntaste am Decoder. Die LED zeigt den Lernmodus.");
      e.schritte.push(`Schalte die Adresse ${a} am Stelltisch oder mit dem Testknopf im Editor.`);
      e.schritte.push("Der Decoder übernimmt die Adresse. Die LED zeigt es an.");
      e.schritte.push("Teste mit einem weiteren Schaltbefehl.");
      e.warnungen.push("Ablauf je nach Modell verschieden: Lies die Anleitung deines Decoders.");
      e.adressenVonBis = null; e.decoderNr = e.gruppe = e.ausgang = null; sicher = false;
    }
    e.bestaetigt = sicher && dec.methode.startsWith("dip") && !e.schalter.includes(null);
    return e;
  }

  /** Die Mobile Station schaltet Magnetartikel nur in einem Format, MM und DCC gehen nicht nebeneinander.
   *  geraete: [{protokoll, adressen, virtuell, decoderId}] → {gemischt, mm, dcc, falsch: Geräte auf DCC, deren Decoder nur MM kann} */
  function protokollLage(geraete) {
    const echte = geraete.filter(g => !g.virtuell && g.adressen.length);
    const nur = g => { const d = finde(g.decoderId); return !!d && !d.protokolle.includes("dcc"); };
    const mm = echte.filter(g => g.protokoll !== "dcc"), dcc = echte.filter(g => g.protokoll === "dcc");
    return {gemischt: mm.length > 0 && dcc.length > 0, mm, dcc, falsch: dcc.filter(nur)};
  }

  /* ---- SVG ---- */
  const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));

  function zeichneSchalter(e, praefix) {
    const sch = e.schalter || [];
    const n = sch.length;
    if (!n) return "";
    const trinaer = e.decoder && e.decoder.methode === "dip-trinaer";
    const koerper = trinaer ? "#b3261e" : "#1f58b8";
    const dunkel = trinaer ? "#7d1812" : "#12396f";
    const bw = 30, rand = 14, w = rand * 2 + bw * n, h = 112;
    const id = (praefix || "dsch") + "-schraffur";
    const ein = einSchalter(sch);
    const label = `Schalterblock mit ${n} Schaltern. ON: ${ein.length ? liste(ein) : "keiner"}.` +
      (sch.includes(null) ? ` Unbekannt: ${liste(sch.map((v, i) => v === null ? i + 1 : 0).filter(Boolean))}.` : "");
    let svg = `<svg class="dh-schalter" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">` +
      `<defs><pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
      `<rect width="6" height="6" fill="#c9ccc6"/><rect width="3" height="6" fill="#8f938c"/></pattern></defs>` +
      `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="6" fill="${koerper}" stroke="${dunkel}" stroke-width="2"/>` +
      `<text x="${rand}" y="17" font-size="11" font-weight="700" fill="#fff" font-family="sans-serif">ON</text>`;
    sch.forEach((v, i) => {
      const x = rand + i * bw + 4, sw = bw - 8;
      const mulde = {y: 26, h: 56};
      svg += `<rect x="${x}" y="${mulde.y}" width="${sw}" height="${mulde.h}" rx="3" fill="${dunkel}"/>`;
      if (v === null) {
        svg += `<rect x="${x + 2}" y="${mulde.y + 2}" width="${sw - 4}" height="${mulde.h - 4}" rx="2" fill="url(#${id})" stroke="#fff" stroke-dasharray="3 2"/>` +
               `<text x="${x + sw / 2}" y="${mulde.y + mulde.h / 2 + 5}" text-anchor="middle" font-size="14" font-weight="700" fill="#1b1f1b" font-family="sans-serif">?</text>`;
      } else {
        const gy = v ? mulde.y + 2 : mulde.y + mulde.h / 2;
        svg += `<rect x="${x + 2}" y="${gy}" width="${sw - 4}" height="${mulde.h / 2 - 2}" rx="2" fill="#f6f6f2" stroke="#ccc" />`;
      }
      svg += `<text x="${x + sw / 2}" y="100" text-anchor="middle" font-size="12" font-weight="700" fill="#fff" font-family="sans-serif">${i + 1}</text>`;
    });
    return svg + "</svg>";
  }

  /* ---- Bedienfeld ---- */
  function gemerkt() {
    try { return wurzel.localStorage && wurzel.localStorage.getItem(SPEICHER) || ""; } catch (x) { return ""; }
  }
  function merke(id) {
    try { if (wurzel.localStorage) wurzel.localStorage.setItem(SPEICHER, id); } catch (x) { /* privat/voll */ }
  }

  function ergebnisHtml(state) {
    const e = einstellung(state.decoderId, state.adresse, state);
    const dec = e.decoder;
    if (!dec) return `<p class="dh-leer">Wähle einen Decoder.</p>`;
    let h = "";
    if (e.schalter.length) h += `<div class="dh-zeichnung">${zeichneSchalter(e)}</div>`;
    if (e.ausgang) h += `<p class="dh-kopf">Ausgang <b>${e.ausgang}</b> von Decoder <b>${e.decoderNr}</b> · Adressen ${e.adressenVonBis[0]}–${e.adressenVonBis[1]}</p>`;
    else if (dec.adressen && e.adressenVonBis) h += `<p class="dh-kopf">${dec.adressen === 2 ? `Adressen <b>${e.adressenVonBis[0]}</b> und <b>${e.adressenVonBis[1]}</b>` : `Adresse <b>${e.adresse}</b>`}</p>`;
    if (e.cv) h += `<p class="dh-cv">CV1 = <b>${e.cv.cv1}</b> · CV9 = <b>${e.cv.cv9}</b></p>`;
    if (e.schritte.length) h += `<ol class="dh-schritte">${e.schritte.map(s => `<li>${esc(s)}</li>`).join("")}</ol>`;
    for (const w of e.warnungen) h += `<p class="dh-warnung" role="alert">${esc(w)}</p>`;
    if (dec.hinweis) h += `<p class="dh-hinweis">${esc(dec.hinweis)}</p>`;
    if (dec.quelle) h += `<p class="dh-quelle"><a href="${esc(dec.quelle)}" target="_blank" rel="noopener">Quelle: ${esc(dec.quelleText || "Märklin Elektrik-Ratgeber")}</a></p>`;
    return h;
  }

  function helferHtml(state) {
    state = state || {};
    const wahl = state.decoderId || gemerkt() || DECODER[0].id;
    const s = Object.assign({}, state, {decoderId: wahl});
    const gruppen = [];
    for (const d of DECODER) { if (!gruppen.includes(d.gruppe)) gruppen.push(d.gruppe); }
    const opts = gruppen.map(g => `<optgroup label="${esc(g)}">` + DECODER.filter(d => d.gruppe === g)
      .map(d => `<option value="${d.id}"${d.id === wahl ? " selected" : ""}>${esc(d.name)}</option>`).join("") + "</optgroup>").join("");
    const prot = s.protokoll === "dcc" ? "dcc" : "mm";
    return `<div class="decoder-helfer">` +
      `<label class="dh-feld">Decoder<select class="dh-decoder">${opts}</select></label>` +
      `<div class="dh-zeile">` +
      `<label class="dh-feld">Adresse<input class="dh-adresse" type="number" inputmode="numeric" min="1" max="${DCC_MAX}" value="${s.adresse == null ? "" : esc(s.adresse)}"></label>` +
      `<label class="dh-feld">Protokoll<select class="dh-protokoll"><option value="mm"${prot === "mm" ? " selected" : ""}>MM</option><option value="dcc"${prot === "dcc" ? " selected" : ""}>DCC</option></select></label>` +
      `</div>` +
      `<label class="dh-versatz"><input type="checkbox" class="dh-versatz-box"${s.versatz ? " checked" : ""}> Hersteller zählt mit Versatz 4</label>` +
      `<div class="dh-ergebnis" aria-live="polite">${ergebnisHtml(s)}</div></div>`;
  }

  function helferBinden(container, opt) {
    opt = opt || {};
    container.innerHTML = helferHtml(opt);
    const q = k => container.querySelector(k);
    const dec = q(".dh-decoder"), adr = q(".dh-adresse"), prot = q(".dh-protokoll"), vers = q(".dh-versatz-box");
    const erg = q(".dh-ergebnis"), versZeile = q(".dh-versatz");
    const lies = () => ({decoderId: dec.value, adresse: adr.value === "" ? null : Number(adr.value),
                         protokoll: prot.value, versatz: vers.checked});
    const zeige = () => {
      const z = lies(), d = finde(z.decoderId);
      versZeile.hidden = !(d && d.methode === "cv");
      erg.innerHTML = ergebnisHtml(z);
      return z;
    };
    zeige();
    dec.addEventListener("change", () => {
      merke(dec.value);
      const d = finde(dec.value);
      if (d && !d.protokolle.includes(prot.value)) prot.value = d.protokolle[0];
      const z = zeige(); if (opt.beiWahl) opt.beiWahl(z);
    });
    for (const el of [adr, prot, vers]) el.addEventListener(el === adr ? "input" : "change", () => { const z = zeige(); if (opt.beiWahl) opt.beiWahl(z); });
    const setze = patch => {
      if ("adresse" in patch) adr.value = patch.adresse == null ? "" : patch.adresse;
      if (patch.protokoll) prot.value = patch.protokoll;
      return zeige();
    };
    return {lies, zeige, setze};
  }

  const Decoder = {DECODER, einstellung, protokollLage, zeichneSchalter, helferHtml, helferBinden, ergebnisHtml};
  if (typeof module !== "undefined" && module.exports) module.exports = Decoder;
  else wurzel.Decoder = Decoder;
})(typeof globalThis !== "undefined" ? globalThis : this);
