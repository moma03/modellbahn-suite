/* Betriebswerk – Oberfläche. Felder speichern sich selbst (Vergleichen-und-Setzen je Feld). */
"use strict";

const {el, symbol, api, meldung, fragen} = Suite;
const $ = id => document.getElementById(id);
const main = document.querySelector("main"), listeEl = $("liste"), blatt = $("blatt");

const ARTEN = {lok: "Lok", triebzug: "Triebzug", steuerwagen: "Steuerwagen", personenwagen: "Personenwagen",
  gueterwagen: "Güterwagen", sonstiges: "Sonstiges"};
const DOKTYPEN = {anleitung: "Anleitung", decoder: "Decoder", ersatzteilblatt: "Ersatzteilblatt", rechnung: "Rechnung",
  foto: "Foto", sonstiges: "Sonstiges"};
const PROTOKOLL = {mm: "MM", dcc: "DCC", mfx: "mfx"};
const FUNKART = {dauer: "Dauer", moment: "Moment", zeit: "Zeit"};
const REITER = {"": "Übersicht", funktionen: "Funktionen", dokumente: "Dokumente", wartung: "Wartung", teile: "Teile",
  umbauten: "Umbauten", decoder: "Decoder & CVs"};
const STATUS = {faellig: ["fehler", "fällig"], bald: ["warn", "bald fällig"], unbekannt: ["", "unbekannt"], ok: ["ok", "in Ordnung"]};

const heute = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const datumText = s => s ? s.slice(0, 10).split("-").reverse().join(".") : "–";
const komma = x => x == null ? "" : String(x).replace(".", ",");
const groesse = b => b >= 1 << 20 ? komma((b / (1 << 20)).toFixed(1)) + " MB" : Math.max(1, Math.round(b / 1024)) + " kB";
const adresse = f => f.protokoll ? PROTOKOLL[f.protokoll] + " " + (f.adresse ?? "Adresse offen") : "ohne Decoder";
const chip = (art, text, zeichen) => el("span", {class: "chip " + art}, zeichen && symbol(zeichen), text);
const knopf = (text, onclick, attrs = {}) => el("button", {type: "button", onclick, ...attrs}, text);
const feld = (text, ...inhalt) => el("label", {class: "feld"}, el("span", {}, text), ...inhalt);
const optionen = liste => Object.entries(liste).map(([w, t]) => el("option", {value: w}, t));
const leer = (titel, text, ...mehr) => el("div", {class: "leer"}, el("h2", {}, titel), el("p", {}, text), ...mehr);

/** Aktion mit Fehlermeldung; danach neu zeichnen. */
async function tun(versprechen, gut) {
  try {
    const r = await versprechen;
    if (gut) meldung(gut, "ok");
    await zeigen();
    return r ?? true;
  } catch (e) { meldung(e.message, "fehler"); return null; }
}

/* ---------------------------------------------------------------- Selbstspeichernde Felder */
const offen = new Set();           // Eingaben, die noch nicht sicher gespeichert sind
let standUhr;

function standZeigen(gerade) {
  const s = $("stand");
  clearTimeout(standUhr);
  const fehler = [...offen].some(b => b.fehler);
  s.className = fehler ? "fehler" : "";
  s.textContent = fehler ? "nicht gespeichert" : offen.size ? "speichert …" : gerade ? "✓ gespeichert" : "";
  if (!offen.size && gerade) standUhr = setTimeout(() => s.textContent = "", 2500);
}

const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** elemente: die Eingaben; lesen() → Wert (undefined = noch unvollständig, Error = ungültig); setzen(wert) zeigt;
 *  senden(alt, neu) speichert; feldname: unter diesem Schlüssel meldet der Server beim Konflikt den heutigen Wert. */
function binden({elemente, basis, lesen, setzen, senden, feldname, text = w => w ?? "leer", tipp}) {
  const box = el("div", {class: "feldmeldung", hidden: true, role: "alert"});
  const b = {basis, uhr: null, laeuft: null, fehler: false, box};

  function hinweis(inhalt, art = "", ...knoepfe) {
    box.className = "feldmeldung " + art;
    box.replaceChildren(el("span", {}, inhalt), ...knoepfe);
    box.hidden = false;
  }

  function fertig() {
    b.fehler = false;
    box.hidden = true;
    offen.delete(b);
  }

  b.sofort = async () => {
    clearTimeout(b.uhr);
    if (b.laeuft) return b.laeuft.then(b.sofort);
    if (!offen.has(b)) return;
    let neu;
    try { neu = lesen(); } catch (e) { b.fehler = true; hinweis(e.message); standZeigen(); return; }
    if (neu === undefined) { hinweis(tipp || "Unvollständig – noch nicht gespeichert.", "tipp"); offen.delete(b); standZeigen(); return; }
    if (gleich(neu, b.basis)) { fertig(); standZeigen(); return; }
    b.laeuft = senden(b.basis, neu).then(() => {
      b.basis = neu;
      let jetzt;
      try { jetzt = lesen(); } catch { jetzt = undefined; }
      if (gleich(jetzt, neu)) fertig(); else { b.fehler = false; box.hidden = true; b.uhr = setTimeout(b.sofort, 300); }
      standZeigen(true);
    }, e => {
      b.fehler = true;
      const dort = e.status === 409 && e.daten?.felder;
      if (dort && Object.hasOwn(dort, feldname)) {
        const wert = dort[feldname];
        hinweis(`Woanders geändert auf „${text(wert)}“.`, "",
          knopf("Meine Eingabe speichern", () => { b.basis = wert; b.fehler = false; b.sofort(); }),
          knopf("Die andere übernehmen", () => { setzen(wert); b.basis = wert; fertig(); standZeigen(); nachholen(); }));
      } else {
        hinweis(e.message, "", knopf("Erneut speichern", () => { b.fehler = false; b.sofort(); }));
      }
      if (!box.isConnected) meldung("Nicht gespeichert: " + e.message, "fehler");
      standZeigen();
    }).finally(() => b.laeuft = null);
    return b.laeuft;
  };

  for (const e of elemente) {
    e.addEventListener("input", () => { offen.add(b); b.fehler = false; standZeigen(); clearTimeout(b.uhr); b.uhr = setTimeout(b.sofort, 700); });
    e.addEventListener("change", () => { offen.add(b); b.sofort(); });
    e.addEventListener("blur", () => b.sofort());
  }
  return b;
}

/** Eine Eingabe für ein Feld eines Eintrags: PUT pfad {alt:{feld}, neu:{feld}}. */
function eingabe(pfad, name, wert, {typ = "text", wahl, zeilen, ...attrs} = {}) {
  const e = wahl ? el("select", attrs, optionen(wahl))
    : zeilen ? el("textarea", {rows: zeilen, ...attrs})
    : el("input", {type: typ === "zahl" ? "text" : typ, inputmode: typ === "zahl" ? "decimal" : null, autocomplete: "off", ...attrs});
  const zeige = w => e.value = typ === "zahl" ? komma(w) : w ?? "";
  zeige(wert);
  const b = binden({elemente: [e], basis: wert ?? null, setzen: zeige, feldname: name,
    senden: (alt, neu) => api("PUT", pfad, {alt: {[name]: alt}, neu: {[name]: neu}}),
    lesen: () => {
      const s = e.value;
      if (typ === "zahl") {
        if (!s.trim()) return null;
        const x = Number(s.trim().replace(",", "."));
        if (!Number.isFinite(x)) throw new Error("Das ist keine Zahl.");
        return x;
      }
      return s.trim() ? s : null;
    }});
  return [e, b.box];
}

/* Die Meldung eines Feldes steht unter ihm */
function f(text, pfad, name, wert, o = {}) {
  const {breit, ...rest} = o;
  const [e, box] = eingabe(pfad, name, wert, rest);
  return el("div", {class: breit ? "breit" : null}, feld(text, e), box);
}

const tipptGerade = () => blatt.contains(document.activeElement) && document.activeElement.matches("input:not([type=checkbox],[type=file]),textarea");
let veraltet = false;
function nachholen() { if (veraltet && !offen.size && !tipptGerade() && !document.querySelector("dialog[open]")) zeigen(true); }
document.addEventListener("focusout", () => setTimeout(nachholen, 200));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") offen.forEach(b => b.sofort()); });
addEventListener("beforeunload", e => { if (offen.size) { offen.forEach(b => b.sofort()); e.preventDefault(); } });

/* ---------------------------------------------------------------- Aufklappbare Posten behalten ihren Zustand */
const aufgeklappt = new Set();
function posten(schluessel, kopf, ...inhalt) {
  const d = el("details", {class: "posten", open: aufgeklappt.has(schluessel)},
    el("summary", {}, ...kopf), el("div", {class: "innen"}, ...inhalt));
  d.addEventListener("toggle", () => d.open ? aufgeklappt.add(schluessel) : aufgeklappt.delete(schluessel));
  return d;
}
const titelzeile = (titel, sub) => el("span", {class: "eintrag-text"}, el("b", {}, titel), sub && el("span", {class: "sub"}, sub));

async function loeschenFragen(was, pfad, danach) {
  if (!await fragen({titel: was + " löschen?", text: "Das lässt sich nicht rückgängig machen.", ja: "Löschen", gefahr: true})) return;
  await tun(api("DELETE", pfad), "Gelöscht");
  danach?.();
}

/* ---------------------------------------------------------------- Liste links */
let fahrzeuge = null, filter = {q: "", art: "", sort: "name"}, sucheUhr, treffer = [];
const zeilen = el("div");

const bildAdresse = (id, sha) => `api/bild/${id}?v=${sha.slice(0, 16)}`;
function bildchen(id, sha, art) {
  return sha ? el("img", {class: "bildchen", src: bildAdresse(id, sha), alt: "", loading: "lazy"})
    : el("span", {class: "bildchen"}, symbol(art === "lok" || art === "triebzug" ? "lok" : "wagen"));
}

function listeBauen() {
  const suche = el("input", {type: "search", placeholder: "Name, Nummer, Anleitung …", "aria-label": "Suchen", value: filter.q,
    oninput: e => { filter.q = e.target.value; zeilenZeichnen(); clearTimeout(sucheUhr); sucheUhr = setTimeout(volltext, 350); }});
  const art = el("select", {"aria-label": "Art", value: filter.art, onchange: e => { filter.art = e.target.value; zeilenZeichnen(); }},
    el("option", {value: ""}, "Alle Arten"), optionen(ARTEN));
  const sort = el("select", {"aria-label": "Sortierung", value: filter.sort, onchange: e => { filter.sort = e.target.value; zeilenZeichnen(); }},
    optionen({name: "nach Name", adresse: "nach Adresse", artikelnr: "nach Artikelnr.", geaendert: "zuletzt geändert"}));
  listeEl.replaceChildren(
    el("div", {class: "zeile-kopf"}, suche, el("button", {type: "button", class: "haupt", onclick: neuesFahrzeug}, symbol("plus"), "Neu")),
    el("div", {class: "filter"}, art, sort), zeilen);
}

async function volltext() {
  const q = filter.q.trim();
  let neu = [];
  if (q.length >= 2) {
    try { neu = (await api("GET", "/api/suche?q=" + encodeURIComponent(q))).treffer; } catch (e) { meldung(e.message, "fehler"); }
  }
  if (q === filter.q.trim()) { treffer = neu; zeilenZeichnen(); }
}

function zeilenZeichnen() {
  if (!fahrzeuge) return;
  const woerter = filter.q.toLowerCase().split(/\s+/).filter(Boolean);
  const text = x => [x.name, x.artikelnr, x.hersteller, x.baureihe, x.betriebsnummer, x.bahngesellschaft, x.standort, x.adresse].join(" ").toLowerCase();
  const weitere = new Set(treffer.filter(t => t.art === "fahrzeug" && woerter.length).map(t => t.ziel.split("/")[2]));
  const alle = fahrzeuge.filter(x => !x.geloescht_am);
  const liste = alle.filter(x => (!filter.art || x.art === filter.art) && (woerter.every(w => text(x).includes(w)) || weitere.has(x.id)));
  const nach = {name: x => x.name, adresse: x => x.adresse ?? 1e9, artikelnr: x => x.artikelnr || "\uffff", geaendert: x => x.geaendert}[filter.sort];
  liste.sort((a, b) => (filter.sort === "geaendert" ? -1 : 1) * (typeof nach(a) === "number" ? nach(a) - nach(b) : nach(a).localeCompare(nach(b), "de", {numeric: true})));
  const aktiv = route().id;
  const inhalt = [];
  if (!alle.length) inhalt.push(leer("Noch keine Fahrzeuge", "Mit „Neu“ anlegen – der Name genügt."));
  else if (!liste.length && !treffer.length) inhalt.push(leer("Nichts gefunden", "Anderen Suchbegriff oder „Alle Arten“ wählen."));
  if (liste.length) inhalt.push(el("ul", {class: "liste"}, liste.map(x => el("li", {},
    el("a", {class: "eintrag", href: "#/fahrzeug/" + x.id, "aria-current": x.id === aktiv ? "true" : null},
      bildchen(x.id, x.bild, x.art),
      el("span", {class: "eintrag-text"}, el("b", {}, x.name), el("span", {class: "sub"}, [adresse(x), x.artikelnr].filter(Boolean).join(" · "))),
      x.wartung && chip(STATUS[x.wartung][0], x.wartung === "faellig" ? "fällig" : "bald", "warnung"))))));
  const sonst = woerter.length ? treffer.filter(t => t.art !== "fahrzeug") : [];
  if (sonst.length) inhalt.push(el("h2", {}, "Treffer in Unterlagen"), el("ul", {class: "liste"}, sonst.map(t => el("li", {},
    el("a", {class: "eintrag doppelt", href: t.dokument ? `api/dokumente/${t.dokument}/datei` + (t.seite ? "#page=" + t.seite : "") : t.ziel,
        target: t.dokument ? "_blank" : null},
      symbol(t.dokument ? "datei" : "werkzeug"),
      el("span", {class: "eintrag-text"}, el("b", {}, t.titel + (t.seite ? " – Seite " + t.seite : "")), el("span", {class: "sub"}, t.auszug)))))));
  zeilen.replaceChildren(...inhalt);
}

function neuesFahrzeug() {
  const name = el("input", {required: true, maxlength: 60, autocomplete: "off"});
  const art = el("select", {value: "lok"}, optionen(ARTEN));
  const d = el("dialog", {onclose: () => d.remove()});
  d.append(el("form", {onsubmit: async e => {
    e.preventDefault();
    if (!name.value.trim()) return;
    try {
      const r = await api("POST", "/api/fahrzeuge", {name: name.value, art: art.value});
      d.close();
      location.hash = "#/fahrzeug/" + r.id;
    } catch (x) { meldung(x.message, "fehler"); }
  }}, el("h2", {}, "Neues Fahrzeug"), feld("Name", name), feld("Art", art),
    el("p", {class: "sub"}, "Adresse, Funktionen und Unterlagen kommen später."),
    el("div", {class: "knoepfe ende"}, knopf("Abbrechen", () => d.close()), el("button", {class: "haupt"}, "Anlegen"))));
  document.body.append(d);
  d.showModal();
  name.focus();
}

/* ---------------------------------------------------------------- Dokumente (in Akte und Gesamtliste) */
function hochladeKnopf(beschriftung, fahrzeug, {typ, accept, fertig} = {}) {
  const wahl = el("select", {"aria-label": "Art des Dokuments"}, el("option", {value: ""}, "Art: selbst erkennen"), optionen(DOKTYPEN));
  const fortschritt = el("div");
  const datei = el("input", {type: "file", multiple: true, accept, onchange: async () => {
    for (const d of [...datei.files]) {
      const balken = el("progress", {max: 1, value: 0, "aria-label": d.name});
      const zeile = el("div", {class: "fortschritt"}, d.name, balken);
      fortschritt.append(zeile);
      offen.add(zeile);                       // währenddessen nicht neu zeichnen
      try {
        if (d.size > 100 * 1024 * 1024) throw new Error(`${d.name} ist zu groß (höchstens 100 MB).`);
        const q = new URLSearchParams({name: d.name, typ: typ || wahl.value, ...(fahrzeug ? {fahrzeug} : {})});
        const r = await Suite.hochladen("/api/dokumente?" + q, d, x => balken.value = x);
        if (r.schon_da) meldung(`${d.name} war schon vorhanden und wurde verknüpft.`, "ok");
        await fertig?.(r.id);
      } catch (e) { meldung(e.message, "fehler"); }
      offen.delete(zeile);
      zeile.remove();
    }
    datei.value = "";
    zeigen();
  }});
  return el("div", {}, el("div", {class: "knopfreihe"},
    el("button", {type: "button", class: "haupt", onclick: () => datei.click()}, symbol("hochladen"), beschriftung),
    !typ && wahl, datei), fortschritt);
}

const PDF = d => d.mime === "application/pdf";

function textStand(d) {
  if (!PDF(d)) return null;
  return {wartet: chip("warn", "Text wird noch gelesen"), laeuft: chip("warn", "Text wird gelesen …"),
    fehler: chip("fehler", "Text nicht lesbar", "warnung"), ohne: chip("", "ohne Texterkennung"),
    fertig: d.text_meldung ? chip("warn", "Text unvollständig") : null}[d.text_status];
}

const oeffnenKnopf = d => el("a", {class: "knopf", href: `api/dokumente/${d.id}/datei`, target: "_blank"}, symbol("datei"),
  PDF(d) || d.mime.startsWith("image/") ? "Öffnen" : "Herunterladen");

function dokumentPosten(d, ...aktionen) {
  const pfad = "/api/dokumente/" + d.id;
  return posten("dok" + d.id, [d.mime.startsWith("image/")
      ? el("img", {class: "bildchen", src: `api/dokumente/${d.id}/datei`, alt: "", loading: "lazy"}) : symbol("datei"),
    titelzeile(d.titel, [DOKTYPEN[d.typ], d.seiten && d.seiten + (d.seiten === 1 ? " Seite" : " Seiten"), groesse(d.groesse)].filter(Boolean).join(" · ")),
    textStand(d)],
    d.text_meldung && el("p", {class: "hinweis warn"}, d.text_meldung),
    d.mime === "application/octet-stream" && el("p", {class: "sub"}, "Kein PDF und kein Bild: wird nur heruntergeladen."),
    el("div", {class: "felder"}, f("Titel", pfad, "titel", d.titel, {maxlength: 200}), f("Art", pfad, "typ", d.typ, {wahl: DOKTYPEN})),
    el("div", {class: "knopfreihe"}, oeffnenKnopf(d),
      PDF(d) && d.text_status === "fehler" && knopf("Text erneut lesen", () => tun(api("POST", pfad + "/erkennen"))),
      ...aktionen));
}

/* ---------------------------------------------------------------- Akte */
async function akteBauen(id, reiter) {
  const a = await api("GET", "/api/fahrzeuge/" + id);
  const k = a.konfig, pfad = "/api/fahrzeuge/" + id;
  const faellig = a.aufgaben.filter(x => x.status === "faellig").length;
  const inhalt = await (AKTENSEITEN[reiter] || AKTENSEITEN[""])(a, pfad);
  const tabs = el("nav", {class: "reiter", "aria-label": "Akte"}, Object.entries(REITER).map(([w, t]) =>
    el("a", {href: `#/fahrzeug/${id}` + (w ? "/" + w : ""), "aria-current": w === reiter ? "page" : null}, t)));
  return [
    el("div", {class: "akte-kopf"},
      el("a", {class: "knopf nur-icon nur-schmal", href: "#/", "aria-label": "Zur Liste"}, symbol("zurueck")),
      bildchen(id, a.titelbild, a.art),
      el("div", {}, el("h1", {}, k.name), el("div", {class: "sub"}, [ARTEN[a.art], adresse(k), a.artikelnr].filter(Boolean).join(" · "))),
      faellig ? chip("fehler", faellig + " fällig", "warnung") : null),
    a.geloescht_am && el("div", {class: "hinweis warn"}, symbol("papierkorb"), el("div", {}, "Liegt im Papierkorb seit " + datumText(a.geloescht_am) + ".",
      el("div", {class: "knopfreihe"}, knopf("Wiederherstellen", () => tun(api("POST", pfad + "/wiederherstellen"), "Wiederhergestellt")),
        knopf("Endgültig löschen", () => loeschenFragen(`Akte „${k.name}“ endgültig`, pfad + "?endgueltig=1", () => location.hash = "#/"), {class: "gefahr"})))),
    tabs, ...inhalt];
}

/** Protokoll und Adresse gehören zusammen und werden gemeinsam gespeichert. */
function adressFeld(pfad, k) {
  const prot = el("select", {"aria-label": "Protokoll"}, el("option", {value: ""}, "kein Decoder"), optionen(PROTOKOLL));
  const adr = el("input", {type: "text", inputmode: "numeric", "aria-label": "Adresse", placeholder: "Adresse", autocomplete: "off"});
  /* wählbar ist alles (die Lok kann auch an einer anderen Anlage fahren); was hier nicht fährt, ist markiert */
  const nein = el("div", {class: "hinweis warn", hidden: true});
  let zentrale = null;
  const markieren = () => {
    for (const o of prot.options) if (o.value)
      o.textContent = PROTOKOLL[o.value] + (Suite.kannNicht(zentrale, o.value) ? ` – nicht mit ${Suite.zentrale(zentrale).name}` : "");
    const grund = Suite.kannNicht(zentrale, prot.value);
    nein.hidden = !grund;
    nein.textContent = grund ? grund + " Diese Lok fährt an der angeschlossenen Anlage nicht." : "";
  };
  const setzen = w => { prot.value = w.protokoll ?? ""; adr.value = w.adresse ?? ""; adr.disabled = !prot.value; markieren(); };
  setzen(k);
  prot.addEventListener("change", markieren);
  api("GET", "api/stand", undefined, {hub: true}).then(s => { zentrale = s.zentrale; markieren(); }).catch(() => {});
  const b = binden({elemente: [prot, adr], basis: {protokoll: k.protokoll, adresse: k.adresse}, setzen, feldname: "protokoll",
    tipp: "Adresse fehlt – noch nicht gespeichert.",
    lesen: () => {
      adr.disabled = !prot.value;
      if (!prot.value) return {protokoll: null, adresse: null};
      const s = adr.value.trim();
      if (!s) return prot.value === "mfx" ? {protokoll: "mfx", adresse: null} : undefined;
      if (!/^\d+$/.test(s)) throw new Error("Die Adresse ist eine ganze Zahl.");
      return {protokoll: prot.value, adresse: Number(s)};
    },
    senden: async (alt, neu) => {
      try { await api("PUT", pfad, {alt, neu}); } catch (e) {
        if (e.status === 409) { const d = e.daten.felder; e.daten.felder = {protokoll: {...alt, ...d}}; }
        throw e;
      }
    },
    text: w => adresse(w)});
  return el("div", {}, el("div", {class: "feld"}, el("span", {}, "Protokoll und Adresse"), el("div", {class: "paar"}, prot, adr)), nein, b.box);
}

/** Titelbild im Browser auf höchstens 1200 px verkleinern und als JPEG senden. */
async function bildSenden(pfad, datei) {
  const url = URL.createObjectURL(datei);
  try {
    const bild = new Image();
    bild.src = url;
    await bild.decode().catch(() => { throw new Error("Dieses Bild kann der Browser nicht lesen."); });
    const faktor = Math.min(1, 1200 / Math.max(bild.naturalWidth, bild.naturalHeight));
    const c = el("canvas", {width: Math.round(bild.naturalWidth * faktor), height: Math.round(bild.naturalHeight * faktor)});
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bild, 0, 0, c.width, c.height);
    const jpeg = await new Promise(ok => c.toBlob(ok, "image/jpeg", .85));
    await Suite.hochladen(pfad + "/bild", jpeg, null, {methode: "PUT"});
  } finally { URL.revokeObjectURL(url); }
}

const AKTENSEITEN = {
  async ""(a, pfad) {
    const k = a.konfig;
    const datei = el("input", {type: "file", accept: "image/*", onchange: () => datei.files[0] && tun(bildSenden(pfad, datei.files[0]), "Bild gespeichert")});
    const t = (text, name, o) => f(text, pfad, name, a[name], o);
    return [
      el("div", {class: "felder"},
        f("Name", pfad, "name", k.name, {maxlength: 60}), t("Art", "art", {wahl: ARTEN}), adressFeld(pfad, k),
        f("Höchstgeschwindigkeit (km/h)", pfad, "vmax", k.vmax, {typ: "zahl"}),
        k.protokoll === "mfx" && f("mfx-UID (8 Zeichen)", pfad, "mfx_uid", k.mfx_uid, {maxlength: 8})),
      el("h2", {}, "Modell"),
      el("div", {class: "felder"}, t("Hersteller", "hersteller"), t("Artikelnummer", "artikelnr"), t("Baureihe", "baureihe"),
        t("Betriebsnummer", "betriebsnummer"), t("Bahngesellschaft", "bahngesellschaft"), t("Epoche", "epoche"),
        t("Standort", "standort"), t("Zustand", "zustand")),
      el("h2", {}, "Kauf"),
      el("div", {class: "felder"}, t("Gekauft am", "gekauft_am", {typ: "date"}), t("Preis", "preis"), t("Händler", "haendler")),
      el("div", {class: "felder"}, t("Notizen", "notizen", {zeilen: 4, breit: true})),
      el("h2", {}, "Titelbild"),
      a.titelbild && el("img", {class: "titelbild", src: bildAdresse(k.id, a.titelbild), alt: "Titelbild"}),
      el("div", {class: "knopfreihe"}, knopf(a.titelbild ? "Anderes Bild" : "Bild wählen", () => datei.click()), datei,
        a.titelbild && knopf("Bild entfernen", () => tun(api("DELETE", pfad + "/bild")))),
      !a.geloescht_am && el("div", {class: "knoepfe"}, el("button", {type: "button", class: "gefahr", onclick: async () => {
        if (await fragen({titel: "In den Papierkorb?", text: `„${k.name}“ lässt sich unter Einstellungen wiederherstellen.`, ja: "In den Papierkorb", gefahr: true}))
          if (await tun(api("DELETE", pfad), "Im Papierkorb")) location.hash = "#/";
      }}, symbol("papierkorb"), "In den Papierkorb"))];
  },

  async funktionen(a, pfad) {
    const k = a.konfig;
    const zeilenF = k.funktionen.map(fn => funktionsZeile(pfad, fn));
    const frei = [...Array(32).keys()].filter(n => !k.funktionen.some(f => f.nr === n));
    const nr = el("select", {"aria-label": "Nummer der neuen Funktion"}, frei.map(n => el("option", {value: n}, "F" + n)));
    return [
      zeilenF.length ? el("div", {class: "tafel"}, zeilenF)
        : leer("Keine Funktionen", "Einzeln hinzufügen oder unten aus der Anleitung vorschlagen lassen."),
      frei.length ? el("div", {class: "neu"}, nr, knopf("Funktion hinzufügen", () => tun(api("PUT", pfad + "/funktionen",
        {aenderungen: [{nr: +nr.value, alt: null, neu: {nr: +nr.value, name: "", symbol: +nr.value === 0 ? "licht" : "funktion"}}]})))) : null,
      el("h2", {}, "Aus der Anleitung vorschlagen"), vorschlagsBereich(a, pfad)];
  },

  async dokumente(a, pfad) {
    const alle = (await api("GET", "/api/dokumente"));
    const andere = alle.dokumente.filter(d => !a.dokumente.some(x => x.id === d.id));
    const wahl = el("select", {"aria-label": "Vorhandenes Dokument"}, andere.map(d => el("option", {value: d.id}, d.titel)));
    return [
      hochladeKnopf("Datei hochladen", a.id),
      !alle.texterkennung && el("p", {class: "hinweis warn"}, "Texterkennung nicht verfügbar (pdftotext fehlt). Suche in Dokumenten und Vorschläge gehen erst danach."),
      ...(a.dokumente.length ? a.dokumente.map(d => dokumentPosten(d, knopf("Von diesem Fahrzeug lösen",
          () => tun(api("POST", `/api/dokumente/${d.id}/verknuepfen`, {fahrzeug: a.id, an: false}), "Gelöst"))))
        : [leer("Keine Unterlagen", "Anleitung als PDF hochladen – der Text wird durchsuchbar.")]),
      andere.length ? el("div", {class: "neu"}, wahl, knopf("Vorhandenes verknüpfen",
        () => tun(api("POST", `/api/dokumente/${wahl.value}/verknuepfen`, {fahrzeug: a.id})))) : null];
  },

  async wartung(a, pfad) {
    const titel = el("input", {maxlength: 120, autocomplete: "off"});
    const tage = el("input", {inputmode: "numeric", autocomplete: "off"}), std = el("input", {inputmode: "decimal", autocomplete: "off"});
    const zahl = e => e.value.trim() ? Number(e.value.replace(",", ".")) : null;
    const anlegen = (werte) => tun(api("POST", pfad + "/aufgaben", werte));
    const vorlagen = [["Ölen", 180, null], ["Haftreifen prüfen", 365, 20], ["Räder und Schleifer reinigen", 90, 10]]
      .filter(([t]) => !a.aufgaben.some(x => x.titel === t));
    return [
      el("p", {}, "Betriebsstunden: ", el("b", {}, a.stunden == null ? "unbekannt" : komma(a.stunden) + " h"),
        a.laufzeit_stunden ? el("span", {class: "sub"}, ` (davon ${komma(a.laufzeit_stunden)} h vom Fahrpult gezählt)`) : null),
      el("div", {class: "felder"}, f("Stand vor der Zählung (h)", pfad, "start_stunden", a.start_stunden, {typ: "zahl", placeholder: "unbekannt"})),
      el("h2", {}, "Aufgaben"),
      ...(a.aufgaben.length ? a.aufgaben.map(x => aufgabePosten(a, x)) : [leer("Kein Wartungsplan", "Eine Vorlage antippen oder eine eigene Aufgabe anlegen.")]),
      vorlagen.length ? el("div", {class: "knopfreihe"}, vorlagen.map(([t, d, h]) => el("button", {type: "button",
        onclick: () => anlegen({titel: t, intervall_tage: d, intervall_stunden: h})}, symbol("plus"), t))) : null,
      el("form", {class: "neu", onsubmit: e => { e.preventDefault(); anlegen({titel: titel.value, intervall_tage: zahl(tage), intervall_stunden: zahl(std)}); }},
        feld("Eigene Aufgabe", titel), el("label", {class: "feld schmal"}, el("span", {}, "alle … Tage"), tage),
        el("label", {class: "feld schmal"}, el("span", {}, "alle … Std."), std), el("button", {}, "Anlegen")),
      a.log.length ? el("h2", {}, "Erledigt") : null,
      a.log.length ? el("ul", {class: "liste"}, a.log.map(l => el("li", {class: "eintrag doppelt"},
        el("span", {class: "eintrag-text"}, el("b", {}, `${datumText(l.datum)} – ${l.titel}`),
          el("span", {class: "sub"}, [l.stunden == null ? "Stunden unbekannt" : komma(l.stunden) + " h", l.notiz].filter(Boolean).join(" · "))),
        el("button", {type: "button", class: "still nur-icon", "aria-label": "Eintrag löschen", onclick: () => loeschenFragen("Eintrag", "/api/wartungslog/" + l.id)}, symbol("papierkorb"))))) : null];
  },

  async teile(a, pfad) {
    const alle = (await api("GET", "/api/teile")).teile;
    const andere = alle.filter(t => !a.teile.some(x => x.id === t.id));
    const wahl = el("select", {"aria-label": "Vorhandenes Teil"}, andere.map(t => el("option", {value: t.id}, t.bezeichnung)));
    return [
      neuesTeil(a.id),
      ...(a.teile.length ? a.teile.map(t => teilPosten(t, knopf("Von diesem Fahrzeug lösen",
          () => tun(api("POST", `/api/teile/${t.id}/fahrzeug`, {fahrzeug: a.id, an: false}), "Gelöst"))))
        : [leer("Keine Ersatzteile", "Haftreifen, Schleifer oder Lämpchen mit Artikelnummer eintragen.")]),
      andere.length ? el("div", {class: "neu"}, wahl, knopf("Vorhandenes zuordnen",
        () => tun(api("POST", `/api/teile/${wahl.value}/fahrzeug`, {fahrzeug: a.id})))) : null];
  },

  async umbauten(a, pfad) {
    const teile = (await api("GET", "/api/teile")).teile;
    const titel = el("input", {maxlength: 200, autocomplete: "off"}), datum = el("input", {type: "date", value: heute()});
    return [
      el("form", {class: "neu", onsubmit: async e => {
        e.preventDefault();
        const r = await tun(api("POST", pfad + "/umbauten", {titel: titel.value, datum: datum.value}));
        if (r) { aufgeklappt.add("umbau" + r.id); zeigen(); }
      }}, feld("Neuer Umbau", titel), el("label", {class: "feld schmal"}, el("span", {}, "Datum"), datum), el("button", {class: "haupt"}, "Anlegen")),
      ...(a.umbauten.length ? a.umbauten.map(u => umbauPosten(a, u, teile))
        : [leer("Keine Umbauten", "Titel eintragen, dann Beschreibung, Fotos und verbaute Teile ergänzen.")])];
  },

  async decoder(a, pfad) {
    const t = (text, name, o) => f(text, pfad, name, a[name], o);
    const nr = el("input", {inputmode: "numeric", autocomplete: "off"}), wert = el("input", {inputmode: "numeric", autocomplete: "off"});
    const notiz = el("input", {autocomplete: "off"});
    return [
      el("div", {class: "felder"}, t("Hersteller", "dec_hersteller"), t("Typ", "dec_typ"), t("Firmware", "dec_firmware"),
        t("Schnittstelle", "dec_schnittstelle"), t("Notizen zum Decoder", "dec_notizen", {zeilen: 3, breit: true})),
      el("h2", {}, "CVs"), el("p", {class: "sub"}, "Nur eigene Notizen: In den Decoder wird nichts geschrieben."),
      a.cvs.length ? el("div", {class: "tafel"}, a.cvs.map(c => cvZeile(pfad, c))) : leer("Keine CVs notiert", "Geänderte Werte hier festhalten."),
      el("form", {class: "neu", onsubmit: e => {
        e.preventDefault();
        const n = Number(nr.value), w = wert.value.trim() ? Number(wert.value) : null;
        if (!Number.isInteger(n) || n < 1) return meldung("Bitte eine CV-Nummer eingeben.", "warn");
        if (a.cvs.some(c => c.nummer === n)) return meldung(`CV ${n} steht schon in der Liste.`, "warn");
        tun(api("PUT", `${pfad}/cv/${n}`, {alt: null, neu: {wert: w, notiz: notiz.value, datum: heute()}}));
      }}, el("label", {class: "feld schmal"}, el("span", {}, "CV"), nr), el("label", {class: "feld schmal"}, el("span", {}, "Wert"), wert),
        feld("Notiz", notiz), el("button", {}, "Eintragen"))];
  },
};

function funktionsZeile(pfad, fn) {
  const name = el("input", {type: "text", value: fn.name, maxlength: 40, placeholder: "Name", "aria-label": `Name von F${fn.nr}`, autocomplete: "off"});
  const sym = el("select", {class: "fsymbol", "aria-label": `Symbol von F${fn.nr}`, value: fn.symbol}, optionen(Suite.SYMBOLE));
  const art = el("select", {class: "fart", "aria-label": `Art von F${fn.nr}`, value: fn.art}, optionen(FUNKART));
  const dauer = el("input", {type: "text", inputmode: "decimal", value: komma(fn.dauer_s), "aria-label": `Dauer von F${fn.nr} in Sekunden`});
  const dauerZeile = el("label", {class: "wahl", hidden: fn.art !== "zeit"}, "Dauer (s)", dauer);
  const sicht = el("input", {type: "checkbox", checked: fn.sichtbar});
  const setzen = w => {
    if (!w) return zeigen();
    name.value = w.name; sym.value = w.symbol; art.value = w.art; dauer.value = komma(w.dauer_s); sicht.checked = w.sichtbar;
    dauerZeile.hidden = w.art !== "zeit";
  };
  const b = binden({elemente: [name, sym, art, dauer, sicht], basis: fn, setzen, feldname: "f" + fn.nr,
    text: w => w ? `${w.name || "ohne Name"} (${Suite.SYMBOLE[w.symbol]}, ${FUNKART[w.art]})` : "gelöscht",
    tipp: "Dauer fehlt – noch nicht gespeichert.",
    lesen: () => {
      dauerZeile.hidden = art.value !== "zeit";
      let s = null;
      if (art.value === "zeit") {
        if (!dauer.value.trim()) return undefined;
        s = Number(dauer.value.replace(",", "."));
        if (!(s >= .1 && s <= 3600)) throw new Error("Die Dauer liegt zwischen 0,1 und 3600 Sekunden.");
        s = Math.round(s * 10) / 10;
      }
      return {nr: fn.nr, name: name.value.trim(), symbol: sym.value, art: art.value, dauer_s: s, sichtbar: sicht.checked};
    },
    senden: (alt, neu) => api("PUT", pfad + "/funktionen", {aenderungen: [{nr: fn.nr, alt, neu}]})});
  return el("div", {class: "funktion"}, el("b", {}, "F" + fn.nr), el("div", {class: "fname"}, name), sym, art,
    el("button", {type: "button", class: "still nur-icon weg", "aria-label": `F${fn.nr} entfernen`, onclick: async () => {
      if (await fragen({titel: `F${fn.nr} entfernen?`, text: fn.name, ja: "Entfernen", gefahr: true}))
        tun(api("PUT", pfad + "/funktionen", {aenderungen: [{nr: fn.nr, alt: b.basis, neu: null}]}));
    }}, symbol("papierkorb")),
    el("div", {class: "unten"}, el("label", {class: "wahl"}, sicht, "im Fahrpult zeigen"), dauerZeile, b.box));
}

const gewaehlt = new Map();         // Fahrzeug → Dokument, dessen Vorschläge offen sind

function vorschlagsBereich(a, pfad) {
  const pdfs = a.dokumente.filter(PDF);
  if (!pdfs.length) return el("p", {class: "sub"}, "Erst unter „Dokumente“ eine Anleitung als PDF hochladen.");
  const wahl = el("select", {"aria-label": "Anleitung", value: gewaehlt.get(a.id) || pdfs[0].id}, pdfs.map(d => el("option", {value: d.id}, d.titel)));
  const ziel = el("div");
  async function holen() {
    const did = +wahl.value;
    gewaehlt.set(a.id, did);
    try {
      const r = await api("GET", `/api/dokumente/${did}/funktionen`, undefined, {zeit: 60000});
      ziel.replaceChildren(pruefListe(a, pfad, did, r));
    } catch (e) { meldung(e.message, "fehler"); }
  }
  wahl.onchange = holen;
  if (gewaehlt.has(a.id)) holen();
  return el("div", {}, el("div", {class: "neu"}, wahl, knopf("Vorschläge zeigen", holen)), ziel);
}

function pruefListe(a, pfad, did, r) {
  const grund = {wartet: "Der Text wird noch gelesen. Gleich noch einmal versuchen.", laeuft: "Der Text wird gerade gelesen. Gleich noch einmal versuchen.",
    ohne: "Texterkennung ist nicht verfügbar (pdftotext fehlt).", fehler: "Der Text dieses PDFs ließ sich nicht lesen.", nicht_noetig: "Das ist kein PDF."}[r.status];
  if (grund) return el("p", {class: "hinweis warn"}, grund);
  const jetzt = new Map(a.konfig.funktionen.map(f => [f.nr, f]));
  const offene = r.vorschlaege.filter(v => jetzt.get(v.nr)?.name !== v.name);
  if (!offene.length) return el("p", {class: "hinweis"}, r.vorschlaege.length
    ? "Alle erkannten Funktionen stehen schon so in der Liste." : "In diesem Dokument wurde keine Funktionstabelle erkannt.");
  const zeilenV = offene.map(v => {
    const alt = jetzt.get(v.nr);
    const haken = el("input", {type: "checkbox", checked: v.sicherheit === "sicher" && !alt?.name, "aria-label": `F${v.nr} übernehmen`});
    const name = el("input", {type: "text", value: v.name, maxlength: 40, "aria-label": `Name für F${v.nr}`});
    const sym = el("select", {"aria-label": `Symbol für F${v.nr}`, value: v.symbol}, optionen(Suite.SYMBOLE));
    return {v, alt, haken, name, sym, el: el("div", {class: "vorschlag"}, el("label", {}, haken), el("b", {}, "F" + v.nr), el("div", {},
      el("div", {class: "paar"}, name, sym),
      el("p", {class: "quelle"}, chip(v.sicherheit === "sicher" ? "ok" : "warn", v.sicherheit), " ",
        alt?.name ? el("b", {}, `Jetzt: „${alt.name}“. `) : null, `„${v.zeile}“ `,
        el("a", {href: `api/dokumente/${did}/datei#page=${v.seite}`, target: "_blank"}, "Seite " + v.seite))))};
  });
  return el("div", {}, el("p", {class: "sub"}, "Prüfen, ändern, anhaken. Übernommen wird nur, was angehakt ist."),
    el("div", {class: "tafel"}, zeilenV.map(z => z.el)),
    knopf("Angehakte übernehmen", async () => {
      const aenderungen = zeilenV.filter(z => z.haken.checked).map(z => ({nr: z.v.nr, alt: z.alt ?? null,
        neu: {nr: z.v.nr, name: z.name.value.trim(), symbol: z.sym.value, art: z.alt?.art ?? "dauer", dauer_s: z.alt?.dauer_s ?? null, sichtbar: z.alt?.sichtbar ?? true}}));
      if (!aenderungen.length) return meldung("Nichts angehakt.", "warn");
      await tun(api("PUT", pfad + "/funktionen", {aenderungen}), aenderungen.length + " übernommen");
    }, {class: "haupt"}));
}

function cvZeile(pfad, c) {
  const wert = el("input", {inputmode: "numeric", value: c.wert ?? "", "aria-label": `Wert von CV ${c.nummer}`});
  const notiz = el("input", {value: c.notiz ?? "", placeholder: "Notiz", "aria-label": `Notiz zu CV ${c.nummer}`});
  const basis = {wert: c.wert, notiz: c.notiz, datum: c.datum};
  const datum = el("span", {class: "datum"}, "Stand " + datumText(c.datum));
  const b = binden({elemente: [wert, notiz], basis, feldname: "cv" + c.nummer,
    setzen: w => { if (!w) return zeigen(); wert.value = w.wert ?? ""; notiz.value = w.notiz ?? ""; },
    text: w => w ? `${w.wert ?? "–"} ${w.notiz ?? ""}` : "gelöscht",
    lesen: () => {
      const s = wert.value.trim();
      if (s && !/^\d+$/.test(s)) throw new Error("Der Wert ist eine ganze Zahl.");
      const w = s ? Number(s) : null, n = notiz.value.trim() ? notiz.value : null;
      const gleichAlt = w === b.basis.wert && n === b.basis.notiz;
      return gleichAlt ? b.basis : {wert: w, notiz: n, datum: heute()};
    },
    senden: (alt, neu) => api("PUT", `${pfad}/cv/${c.nummer}`, {alt, neu})});
  return el("div", {class: "cv"}, el("b", {}, "CV " + c.nummer), wert, el("div", {class: "cvnotiz"}, notiz),
    el("button", {type: "button", class: "still nur-icon weg", "aria-label": `CV ${c.nummer} entfernen`, onclick: async () => {
      if (await fragen({titel: `CV ${c.nummer} entfernen?`, ja: "Entfernen", gefahr: true}))
        tun(api("PUT", `${pfad}/cv/${c.nummer}`, {alt: b.basis, neu: null}));
    }}, symbol("papierkorb")), datum, b.box);
}

function aufgabePosten(a, x) {
  const pfad = "/api/aufgaben/" + x.id;
  return posten("aufgabe" + x.id, [titelzeile(x.titel, x.satz), chip(STATUS[x.status][0], STATUS[x.status][1], x.status === "faellig" || x.status === "bald" ? "warnung" : x.status === "ok" ? "haken" : null)],
    el("div", {class: "knopfreihe"}, el("button", {type: "button", class: "haupt", onclick: () => erledigtDialog(a, x)}, symbol("haken"), "Erledigt …")),
    el("div", {class: "felder"}, f("Aufgabe", pfad, "titel", x.titel), f("alle … Tage", pfad, "intervall_tage", x.intervall_tage, {typ: "zahl"}),
      f("alle … Betriebsstunden", pfad, "intervall_stunden", x.intervall_stunden, {typ: "zahl"}),
      f("zuletzt am", pfad, "zuletzt_datum", x.zuletzt_datum, {typ: "date"}), f("zuletzt bei Stunden", pfad, "zuletzt_stunden", x.zuletzt_stunden, {typ: "zahl", placeholder: "unbekannt"})),
    knopf("Aufgabe löschen", () => loeschenFragen(`Aufgabe „${x.titel}“`, pfad), {class: "gefahr"}));
}

function erledigtDialog(a, x) {
  const datum = el("input", {type: "date", value: heute(), required: true});
  const std = el("input", {inputmode: "decimal", value: komma(a.stunden), placeholder: "unbekannt"});
  const notiz = el("textarea", {rows: 2});
  const d = el("dialog", {onclose: () => { d.remove(); nachholen(); }});
  d.append(el("form", {onsubmit: async e => {
    e.preventDefault();
    const s = std.value.trim() ? Number(std.value.replace(",", ".")) : null;
    if (Number.isNaN(s)) return meldung("Die Stunden sind keine Zahl.", "warn");
    if (await tun(api("POST", `/api/aufgaben/${x.id}/erledigt`, {datum: datum.value, stunden: s, notiz: notiz.value}), "Eingetragen")) d.close();
  }}, el("h2", {}, x.titel), feld("Erledigt am", datum), feld("Betriebsstunden dabei", std), feld("Notiz", notiz),
    el("div", {class: "knoepfe ende"}, knopf("Abbrechen", () => d.close()), el("button", {class: "haupt"}, "Eintragen"))));
  document.body.append(d);
  d.showModal();
}

function neuesTeil(fahrzeug) {
  const name = el("input", {maxlength: 200, autocomplete: "off"}), nr = el("input", {autocomplete: "off"});
  return el("form", {class: "neu", onsubmit: async e => {
    e.preventDefault();
    const r = await tun(api("POST", "/api/teile", {bezeichnung: name.value, artikelnr: nr.value, ...(fahrzeug ? {fahrzeug} : {})}));
    if (r) { aufgeklappt.add("teil" + r.id); zeigen(); }
  }}, feld("Neues Teil", name), feld("Artikelnummer", nr), el("button", {class: "haupt"}, "Anlegen"));
}

function teilPosten(t, ...aktionen) {
  const pfad = "/api/teile/" + t.id;
  const knapp = t.bestand != null && t.mindestbestand != null && t.bestand < t.mindestbestand;
  return posten("teil" + t.id, [titelzeile(t.bezeichnung, [t.artikelnr, t.lieferant, "Bestand " + (t.bestand ?? "unbekannt")].filter(Boolean).join(" · ")),
      knapp && chip("warn", "nachbestellen", "warnung")],
    el("div", {class: "felder"}, f("Bezeichnung", pfad, "bezeichnung", t.bezeichnung), f("Artikelnummer", pfad, "artikelnr", t.artikelnr),
      f("Lieferant", pfad, "lieferant", t.lieferant), f("Link", pfad, "link", t.link, {typ: "url", placeholder: "https://"}),
      f("Bestand", pfad, "bestand", t.bestand, {typ: "zahl"}), f("Mindestbestand", pfad, "mindestbestand", t.mindestbestand, {typ: "zahl"}),
      f("Notiz", pfad, "notiz", t.notiz, {zeilen: 2, breit: true})),
    el("div", {class: "knopfreihe"}, t.link && el("a", {class: "knopf", href: t.link, target: "_blank", rel: "noopener noreferrer"}, symbol("link"), "Beim Lieferanten"),
      ...aktionen, knopf("Teil löschen", () => loeschenFragen(`Teil „${t.bezeichnung}“`, pfad), {class: "gefahr"})));
}

function umbauPosten(a, u, teile) {
  const pfad = "/api/umbauten/" + u.id;
  const anhaengen = d => api("PUT", pfad + "/anhaenge", d);
  const dokIds = u.dokumente.map(d => d.id), benutzt = u.teile.map(t => ({id: t.id, anzahl: t.anzahl}));
  const waehlbar = a.dokumente.filter(d => !dokIds.includes(d.id));
  const dok = el("select", {"aria-label": "Unterlage des Fahrzeugs"}, waehlbar.map(d => el("option", {value: d.id}, d.titel)));
  const teil = el("select", {"aria-label": "Verbautes Teil"}, teile.map(t => el("option", {value: t.id}, t.bezeichnung)));
  const anzahl = el("input", {type: "number", min: 1, value: 1, "aria-label": "Anzahl"});
  const zeileMit = (inhalt, was, weg) => el("li", {class: "eintrag doppelt"}, inhalt,
    el("button", {type: "button", class: "still nur-icon", "aria-label": was + " vom Umbau lösen", onclick: () => tun(weg())}, symbol("schliessen")));
  return posten("umbau" + u.id, [titelzeile(u.titel, datumText(u.datum))],
    el("div", {class: "felder"}, f("Titel", pfad, "titel", u.titel), f("Datum", pfad, "datum", u.datum, {typ: "date"}),
      f("Beschreibung", pfad, "text", u.text, {zeilen: 4, breit: true})),
    u.dokumente.length || u.teile.length ? el("ul", {class: "liste"},
      u.dokumente.map(d => zeileMit(el("a", {class: "eintrag-text", href: `api/dokumente/${d.id}/datei`, target: "_blank"}, el("b", {}, d.titel), el("span", {class: "sub"}, DOKTYPEN[d.typ])),
        d.titel, () => anhaengen({dokumente: dokIds.filter(x => x !== d.id)}))),
      u.teile.map(t => zeileMit(el("span", {class: "eintrag-text"}, el("b", {}, `${t.anzahl} × ${t.bezeichnung}`)), t.bezeichnung,
        () => anhaengen({teile: benutzt.filter(x => x.id !== t.id)})))) : null,
    hochladeKnopf("Foto hinzufügen", a.id, {typ: "foto", accept: "image/*",
      fertig: async id => { dokIds.push(id); await anhaengen({dokumente: dokIds}); }}),
    waehlbar.length ? el("div", {class: "neu"}, dok, knopf("Unterlage anhängen", () => tun(anhaengen({dokumente: [...dokIds, +dok.value]})))) : null,
    teile.length ? el("div", {class: "neu"}, teil, anzahl, knopf("Teil verbaut", () => tun(anhaengen(
      {teile: [...benutzt.filter(x => x.id !== +teil.value), {id: +teil.value, anzahl: Math.max(1, Math.round(+anzahl.value) || 1)}]})))) : null,
    knopf("Umbau löschen", () => loeschenFragen(`Umbau „${u.titel}“`, pfad), {class: "gefahr"}));
}

/* ---------------------------------------------------------------- Ganze Seiten */
const SEITEN = {
  async wartung() {
    const {aufgaben} = await api("GET", "/api/wartung");
    const gruppen = [["faellig", "Fällig"], ["bald", "Bald fällig"], ["unbekannt", "Stand unbekannt"]];
    const teile = gruppen.flatMap(([s, titel]) => {
      const x = aufgaben.filter(a => a.status === s);
      return x.length ? [el("h2", {}, `${titel} (${x.length})`), el("ul", {class: "liste"}, x.map(a => el("li", {},
        el("a", {class: "eintrag doppelt", href: `#/fahrzeug/${a.fahrzeug_id}/wartung`, onclick: () => aufgeklappt.add("aufgabe" + a.id)},
          el("span", {class: "eintrag-text"}, el("b", {}, `${a.fahrzeug}: ${a.titel}`), el("span", {class: "sub"}, a.satz)),
          chip(STATUS[s][0], STATUS[s][1], s === "unbekannt" ? null : "warnung")))))] : [];
    });
    const rest = aufgaben.filter(a => a.status === "ok").length;
    return [el("h1", {}, "Wartung"), teile.length ? teile : leer("Nichts fällig", aufgaben.length
        ? "Alle Aufgaben sind im Plan." : "Aufgaben legt man in der Akte unter „Wartung“ an."),
      rest ? el("p", {class: "sub"}, `${rest} weitere im Plan.`) : null];
  },

  async teile() {
    const {teile} = await api("GET", "/api/teile");
    return [el("h1", {}, "Ersatzteile"), neuesTeil(),
      teile.length ? teile.map(t => {
        const wahl = el("select", {"aria-label": "Fahrzeug"}, fahrzeuge.filter(x => !x.geloescht_am && !t.fahrzeuge.some(y => y.id === x.id))
          .map(x => el("option", {value: x.id}, x.name)));
        return teilPosten(t, ...t.fahrzeuge.map(x => el("a", {class: "knopf", href: `#/fahrzeug/${x.id}/teile`}, symbol("lok"), x.name)),
          wahl.options.length ? el("div", {class: "neu"}, wahl, knopf("Zuordnen", () => tun(api("POST", `/api/teile/${t.id}/fahrzeug`, {fahrzeug: wahl.value})))) : null);
      }) : leer("Keine Ersatzteile", "Oben mit Bezeichnung anlegen, dann Fahrzeugen zuordnen.")];
  },

  async dokumente() {
    const {dokumente, texterkennung} = await api("GET", "/api/dokumente");
    return [el("h1", {}, "Dokumente"), hochladeKnopf("Datei hochladen"),
      !texterkennung && el("p", {class: "hinweis warn"}, "Texterkennung nicht verfügbar: pdftotext (poppler) ist nicht installiert."),
      dokumente.length ? dokumente.map(d => {
        const wahl = el("select", {"aria-label": "Fahrzeug"}, fahrzeuge.filter(x => !x.geloescht_am && !d.fahrzeuge.some(y => y.id === x.id))
          .map(x => el("option", {value: x.id}, x.name)));
        const frei = !d.fahrzeuge.length && !d.in_umbauten;
        return dokumentPosten(d,
          ...d.fahrzeuge.map(x => el("a", {class: "knopf", href: `#/fahrzeug/${x.id}/dokumente`}, symbol("lok"), x.name)),
          wahl.options.length ? el("div", {class: "neu"}, wahl, knopf("Verknüpfen", () => tun(api("POST", `/api/dokumente/${d.id}/verknuepfen`, {fahrzeug: wahl.value})))) : null,
          frei ? knopf("Dokument löschen", () => loeschenFragen(`„${d.titel}“`, "/api/dokumente/" + d.id), {class: "gefahr"})
            : el("span", {class: "sub"}, "Löschen geht, wenn nichts mehr verknüpft ist."));
      }) : leer("Keine Dokumente", "Anleitungen und Decoder-Handbücher hier oder in der Akte hochladen.")];
  },

  async einstellungen() {
    const weg = fahrzeuge.filter(x => x.geloescht_am);
    const thema = el("select", {value: Suite.thema(), onchange: e => Suite.thema(e.target.value)},
      optionen({auto: "wie das Gerät", hell: "hell", dunkel: "dunkel"}));
    const {akten} = await api("GET", "/api/verwaist");
    return [el("h1", {}, "Mehr"),
      el("div", {class: "felder"}, feld("Darstellung", thema)),
      el("h2", {}, "Sicherung"), el("p", {class: "sub"}, "Eine Sicherung für alles macht der Hub: Fahrzeuge, Unterlagen und die Daten der anderen Module."),
      el("div", {class: "knopfreihe"}, el("a", {class: "knopf haupt", href: "/hub/", target: Suite.eingebettet ? "_top" : null}, "Sicherung und Hub-Einstellungen")),
      el("h2", {}, "Tabelle"), el("div", {class: "knopfreihe"}, el("a", {class: "knopf", href: "api/export.csv", download: ""}, "Fahrzeuge als CSV")),
      el("h2", {}, "Andere Programme"), el("p", {class: "sub"}, "Loks aus CS2/CS3, Z21, JMRI, Rocrail oder Excel übernehmen, oder die eigenen mitnehmen."),
      el("div", {class: "knopfreihe"}, knopf("Loks ein- und ausgeben", () => Einlesen.oeffnen({beimSchliessen: () => zeigen(true)}))),
      el("h2", {}, "Papierkorb"),
      weg.length ? el("ul", {class: "liste"}, weg.map(x => el("li", {}, el("a", {class: "eintrag", href: "#/fahrzeug/" + x.id}, symbol("papierkorb"),
        el("span", {class: "eintrag-text"}, el("b", {}, x.name), el("span", {class: "sub"}, "seit " + datumText(x.geloescht_am)))))))
        : el("p", {class: "sub"}, "Leer."),
      akten.length ? el("h2", {}, "Verwaiste Akten") : null,
      akten.length ? el("p", {class: "sub"}, "Diese Fahrzeuge gibt es in der Lokliste nicht mehr. Ihre Unterlagen sind noch da.") : null,
      ...akten.map(x => posten("waise" + x.id, [titelzeile(x.name, x.artikelnr)], el("div", {class: "knopfreihe"},
        knopf("Wieder als Fahrzeug anlegen", async () => { if (await tun(api("POST", "/api/verwaist/" + x.id), "Angelegt")) location.hash = "#/fahrzeug/" + x.id; }, {class: "haupt"}),
        knopf("Akte löschen", () => loeschenFragen(`Akte „${x.name}“`, "/api/verwaist/" + x.id), {class: "gefahr"}))))];
  },
};

/* ---------------------------------------------------------------- Wege */
function route() {
  const [, seite = "", id = "", reiter = ""] = location.hash.split("/");
  if (seite === "fahrzeug" && id) return {seite, id, reiter};
  return {seite: Object.hasOwn(SEITEN, seite) ? seite : "", id: "", reiter: ""};
}

function kopfZeichnen(seite) {
  const punkte = [["", "Fahrzeuge", "lok"], ["wartung", "Wartung", "werkzeug"], ["teile", "Teile", "teil"],
    ["dokumente", "Dokumente", "datei"], ["einstellungen", "Mehr", "zahnrad"]];
  const links = () => punkte.map(([w, t, z]) =>
    el("a", {href: "#/" + w, "aria-current": (seite === "fahrzeug" ? "" : seite) === w ? "page" : null}, symbol(z), t));
  document.querySelector(".kopf nav").replaceChildren(...links());
  document.querySelector(".bereiche").replaceChildren(...links().map(a => (a.querySelector("svg").remove(), a)));
}

let lauf = 0, gezeigt = "";
/** Die Seite zum Hash zeichnen. hintergrund: nur, wenn dabei keine Eingabe verloren geht. */
async function zeigen(hintergrund = false) {
  const meiner = ++lauf, r = route(), weg = location.hash;
  try {
    const liste = (await api("GET", "/api/fahrzeuge")).fahrzeuge;
    if (meiner !== lauf) return;
    fahrzeuge = liste;
    zeilenZeichnen();
    if (hintergrund && (offen.size || tipptGerade() || document.querySelector("dialog[open]"))) { veraltet = true; return; }
    const inhalt = r.id ? await akteBauen(r.id, r.reiter)
      : r.seite ? await SEITEN[r.seite]()
      : [leer("Fahrzeug wählen", "Links ein Fahrzeug antippen oder mit „Neu“ anlegen.")];
    if (meiner !== lauf) return;
    if (hintergrund && (offen.size || tipptGerade())) { veraltet = true; return; }
    veraltet = false;
    main.className = "bw " + (r.seite === "" ? "liste-offen" : r.id ? "akte-offen" : "ohne-liste");
    const y = scrollY;
    blatt.replaceChildren(...inhalt.flat(Infinity).filter(Boolean));
    scrollTo(0, weg === gezeigt ? y : 0);
    gezeigt = weg;
    blatt.querySelector(".reiter [aria-current]")?.scrollIntoView({block: "nearest", inline: "nearest"});
    standZeigen();
  } catch (e) {
    if (meiner !== lauf) return;
    if (hintergrund) return;
    main.className = "bw akte-offen";
    blatt.replaceChildren(leer(e.status === 404 ? "Nicht gefunden" : "Gerade nicht erreichbar", e.message,
      el("a", {class: "knopf", href: "#/"}, "Zur Liste"), knopf("Erneut versuchen", () => zeigen())));
  }
}

let vorher = location.hash;
addEventListener("hashchange", async () => {
  if (location.hash === vorher) return;
  await Promise.all([...offen].map(b => b.sofort?.()));
  const haengt = [...offen].filter(b => b.sofort && b.box.isConnected);
  if (haengt.length) {
    if (!await fragen({titel: "Eingabe verwerfen?", text: "Eine Änderung ist noch nicht gespeichert.", ja: "Verwerfen", gefahr: true})) {
      location.hash = vorher;
      return;
    }
    haengt.forEach(b => offen.delete(b));
  }
  vorher = location.hash;
  kopfZeichnen(route().seite);
  zeigen();
});

let ereignisUhr;
$("hub").append(symbol("zahnrad"));
listeBauen();
kopfZeichnen(route().seite);
zeigen();
Suite.ereignisse("/api/ereignisse", () => { clearTimeout(ereignisUhr); ereignisUhr = setTimeout(() => zeigen(true), 250); },
  an => { $("lampe").dataset.st = an ? "ok" : "aus"; $("lampe").textContent = an ? "verbunden" : "getrennt"; });
