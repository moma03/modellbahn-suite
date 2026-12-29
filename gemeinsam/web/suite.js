/* Suite – gemeinsame Helfer aller Seiten: Anfragen, Ereignisse, Meldungen, DOM, Thema, Einbettung, Symbole. */
"use strict";

const Suite = (() => {
  const imBrowser = typeof window !== "undefined";
  const eingebettet = imBrowser && window.parent !== window;
  const THEMA = "suite-thema";

  /* Namen und Beschriftungen wie gemeinsam/lokformat.py SYMBOLE (ein Test vergleicht) */
  const SYMBOLE = {
    licht: "Licht", fernlicht: "Fernlicht", innenlicht: "Innenbeleuchtung", fuehrerstand: "Führerstandsbeleuchtung",
    motor: "Fahrgeräusch", pfeife: "Pfeife", horn: "Horn", glocke: "Glocke", ansage: "Ansage", kupplung: "Kupplung",
    bremse: "Bremsgeräusch", rauch: "Rauch", pumpe: "Pumpe", tuer: "Tür", pantograf: "Stromabnehmer",
    rangiergang: "Rangiergang", stumm: "Stumm", sound: "Geräusch", funktion: "Funktion",
  };

  /* Was die angeschlossene Zentrale kann (VERTRAG.md „Zentralen“). Fehlt die Angabe, gilt Märklin. */
  const PROTOKOLLE = {mm: "Märklin Motorola", dcc: "DCC", mfx: "mfx"};
  const zentrale = z => ({art: "maerklin", name: "Märklin", protokolle: Object.keys(PROTOKOLLE), funktion_max: 31,
    stopp_bestaetigt: true, railcom: "nein", rueckmelder: false, ms2: true, ...z});
  /** Höchste schaltbare Funktion, wenn nötig je Protokoll. */
  const funktionMax = (z, protokoll) => (zentrale(z).funktion_max_je || {})[protokoll] ?? zentrale(z).funktion_max;
  /** Warum die Zentrale das nicht kann, sonst null. Ohne `nr` nur das Protokoll. */
  function kannNicht(z, protokoll, nr) {
    const c = zentrale(z);
    if (!protokoll) return null;
    if (!c.protokolle.includes(protokoll)) return `${c.name} kann kein ${PROTOKOLLE[protokoll] || protokoll}.`;
    const max = funktionMax(c, protokoll);
    return nr != null && nr > max ? `${c.name} schaltet bei ${PROTOKOLLE[protokoll]} nur F0 bis F${max}.` : null;
  }
  const simulation = (z, bus) => zentrale(z).simulation ?? /^sim/.test(bus || "");

  /* 24×24, nur Striche in currentColor; je Zeichen eine Zeile */
  const ZEICHEN = {
    licht: '<path d="M9 17h6M10 21h4M9 17c0-2.5-3-3.800-3-7.500a6 6 0 0 1 12 0c0 3.700-3 5-3 7.500"/>',
    fernlicht: '<path d="M10 5c-4.500 0-7 3-7 7s2.500 7 7 7zM13 7h8M13 12h8M13 17h8"/>',
    innenlicht: '<path d="M12 3v4M6 14a6 6 0 0 1 12 0zM7 17l-1.500 3M12 17.500V21M17 17l1.500 3"/>',
    fuehrerstand: '<path d="M4 21V9c0-3.500 3.500-6 8-6s8 2.500 8 6v12zM7 9h10v5H7z"/><path d="M8 18h1M15 18h1"/>',
    motor: '<path d="M7 9h3V6h5v3h2l2 3h2v-2M21 10v8M19 16h2M19 16l-2 2H10l-3-3V9M7 12H3M3 9v6M10 6h-1m6 0h1"/>',
    pfeife: '<path d="M9 13h6v4H9zM12 17v4M8 21h8M9 13c0-2 1-3 3-3s3 1 3 3M7 7 5 4M12 6V3M17 7l2-3"/>',
    horn: '<path d="M3 10v4h4l12 5V5L7 10zM7 14v5h3v-4"/>',
    glocke: '<path d="M5 17h14c-1.500-1.500-2-3-2-7a5 5 0 0 0-10 0c0 4-.500 5.500-2 7zM10 20a2 2 0 0 0 4 0M12 3v2"/>',
    ansage: '<path d="M4 5h16v11h-9l-5 4v-4H4zM8 9h8M8 12h5"/>',
    kupplung: '<path d="M2 12h5M17 12h5M7 8v8M17 8v8M7 12c0-3 7-3 7 0s-4 3-4 1"/>',
    bremse: '<circle cx="12" cy="12" r="6"/><path d="M4.500 6a10 10 0 0 0 0 12M19.500 6a10 10 0 0 1 0 12M12 9v4M12 15.500v.100"/>',
    rauch: '<path d="M9 21h6l-1-6h-4zM9 11a3 3 0 0 1 0-6 4 4 0 0 1 7-.500 3.300 3.300 0 0 1 0 6.500z"/>',
    pumpe: '<circle cx="12" cy="13" r="7"/><path d="M12 13l3-3M12 6V3M9 3h6M3 13h2M19 13h2"/>',
    tuer: '<path d="M6 21V3h12v18M3 21h18M14.500 12v1.500"/>',
    pantograf: '<path d="M4 3h16M7 6h10M12 6l-6 6 6 6M12 6l6 6-6 6M5 21h14M12 18v3"/>',
    rangiergang: '<path d="M3 8h15M15 5l3 3-3 3M21 16H6M9 13l-3 3 3 3"/>',
    stumm: '<path d="M3 9v6h4l5 4V5L7 9zM16 9l5 6M21 9l-5 6"/>',
    sound: '<path d="M3 9v6h4l5 4V5L7 9zM16 9a4 4 0 0 1 0 6M18.500 6a8 8 0 0 1 0 12"/>',
    funktion: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M10 17V7h6M10 12h5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    zahnrad: '<circle cx="12" cy="12" r="3"/><path d="M10.500 3h3l.500 2.500 1.800.800 2.200-1.400 2.100 2.100-1.400 2.200.800 1.800 2.500.500v3l-2.500.500-.800 1.800 1.400 2.200-2.100 2.100-2.200-1.400-1.800.800-.500 2.500h-3l-.500-2.500-1.800-.800-2.200 1.400-2.100-2.100 1.400-2.200-.800-1.800L2 13.500v-3l2.500-.500.800-1.800-1.400-2.200L6 3.900l2.200 1.400L10 4.500z"/>',
    zurueck: '<path d="M15 5l-7 7 7 7"/>',
    vor: '<path d="M9 5l7 7-7 7"/>',
    stopp: '<path d="M8 3h8l5 5v8l-5 5H8l-5-5V8zM9 9h6v6H9z"/>',
    suche: '<circle cx="10.500" cy="10.500" r="6.500"/><path d="M15.500 15.500 21 21"/>',
    datei: '<path d="M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h7"/>',
    werkzeug: '<path d="M14.500 6.500a4.500 4.500 0 0 1 5.500-3l-3 3 .500 2.500 2.500.500 3-3a4.500 4.500 0 0 1-6 5.500L9 20a2.100 2.100 0 0 1-3-3l8-8a4.500 4.500 0 0 1 .500-2.500z"/>',
    stern: '<path d="M12 3l2.700 5.700 6.300.800-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.800z"/>',
    papierkorb: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
    stift: '<path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3"/>',
    link: '<path d="M10 14a4 4 0 0 0 6 .500l3-3a4 4 0 0 0-5.700-5.700L12 7M14 10a4 4 0 0 0-6-.500l-3 3a4 4 0 0 0 5.700 5.700L12 17"/>',
    hochladen: '<path d="M12 16V4M7 9l5-5 5 5M4 15v5h16v-5"/>',
    warnung: '<path d="M12 3 2 20h20zM12 10v4M12 17v.100"/>',
    haken: '<path d="M4 12.500 9.500 18 20 6.500"/>',
    schliessen: '<path d="M6 6l12 12M18 6 6 18"/>',
    menue: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    teil: '<path d="M12 3l8 4.500v9L12 21l-8-4.500v-9z"/><circle cx="12" cy="12" r="3.500"/>',
    stelltisch: '<path d="M2 16h20M2 20h20M9 16c5 0 6-8 13-8M15 4h7M5 16v4M11 16v4M17 16v4"/>',
    gleise: '<path d="M8 3 5 21M16 3l3 18M7.500 6h9M7 10.500h10M6 15h12M5.500 19h13"/>',
    ms2: '<rect x="6" y="2" width="12" height="20" rx="4"/><path d="M9 5h6v4H9zM10 17.500v.100M14 17.500v.100"/><circle cx="12" cy="13" r="2"/>',
    teilen: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
    lok: '<path d="M3 17V6h7v5h9a2 2 0 0 1 2 2v4zM5 9h3M15 11V7h3v4"/><circle cx="7" cy="19" r="2"/><circle cx="17" cy="19" r="2"/>',
    wagen: '<path d="M3 6h18v11H3zM7 9h3v4H7zM14 9h3v4h-3zM1 15h2M21 15h2"/><circle cx="7" cy="19" r="2"/><circle cx="17" cy="19" r="2"/>',
  };

  /** DOM bauen, ohne innerHTML: el("button", {class: "haupt", onclick}, "Text", kind). null/false entfallen. */
  function el(tag, attrs, ...kinder) {
    const e = document.createElement(tag);
    for (const [k, w] of Object.entries(attrs || {})) {
      if (w == null || w === false) continue;
      if (k.startsWith("on") && typeof w === "function") e.addEventListener(k.slice(2), w);
      else if (k === "dataset") Object.assign(e.dataset, w);
      else if (k === "value" || k === "checked") continue;            // erst nach den Kindern (select)
      else if (/html$/i.test(k) || k.startsWith("on") || k === "srcdoc") throw new Error("el: " + k + " ist nicht erlaubt");
      else e.setAttribute(k, w === true ? "" : w);
    }
    e.append(...kinder.flat(Infinity).filter(k => k != null && k !== false));
    if (attrs?.value != null) e.value = attrs.value;
    if (attrs?.checked != null) e.checked = !!attrs.checked;
    return e;
  }

  /** Das Zeichen als <svg class="icon">. Unbekannte Namen zeigen „funktion“. */
  function symbol(name) {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, w] of [["class", "icon"], ["viewBox", "0 0 24 24"], ["aria-hidden", "true"]]) s.setAttribute(k, w);
    s.innerHTML = Object.hasOwn(ZEICHEN, name) ? ZEICHEN[name] : ZEICHEN.funktion;    // nur feste Zeichnungen
    return s;
  }

  const STOPP_ZEIT = 1500;
  let stoppNr = 0, alarmFeld = null, ton = null, tonUhr = null;

  /** Der eine STOPP: Gleisspannung aus über den Hub. Gelungen nur, wenn der Bus innerhalb von 1,5 s bestätigt
   *  hat; sonst bleibt ein lauter Alarm mit „Nochmal STOPP“ stehen. `knopf` zeigt solange „beschäftigt“.
   *  Eingebettet übernimmt das Hub-Fenster, damit der Alarm den ganzen Bildschirm deckt. → Promise<bool> */
  async function stopp(knopf) {
    try {
      if (eingebettet && window.parent.SuiteStopp) return window.parent.SuiteStopp(knopf);
    } catch { /* fremder Rahmen */ }
    const nr = ++stoppNr;
    tonBereit();                                            // nur während des Tippens erlaubt
    knopf?.setAttribute("aria-busy", "true");
    try {
      await api("POST", "api/gleisspannung", {ein: false}, {hub: true, zeit: STOPP_ZEIT});
      if (nr !== stoppNr) return true;
      alarmZu();
      meldung("STOPP bestätigt: Gleisspannung aus.", "ok");
      return true;
    } catch (e) {
      if (nr === stoppNr)
        alarm(e.status === 0 ? "Der Hub antwortet nicht." : e.message.replace(/^STOPP nicht bestätigt – Netzteil ziehen\.\s*/, ""));
      return false;
    } finally { knopf?.removeAttribute("aria-busy"); }
  }

  function tonBereit() {
    try {
      ton ||= new (window.AudioContext || window.webkitAudioContext)();
      ton.resume();
      // iOS erlaubt Ton erst beim Loslassen
      addEventListener("pointerup", () => ton?.resume(), {once: true});
    } catch { ton = null; }
  }
  function zuoberst() {           // ein modaler Dialog liegt über allem, dann muss der Alarm hinein
    const oben = [...document.querySelectorAll("dialog:modal")].pop() || document.body;
    if (alarmFeld && alarmFeld.parentNode !== oben) oben.append(alarmFeld);
  }
  function piep() {
    zuoberst();
    navigator.vibrate?.([300, 150, 300]);
    if (!ton) return;
    const o = ton.createOscillator(), g = ton.createGain();
    o.type = "square";
    o.frequency.value = 880;
    g.gain.value = 0.3;
    o.connect(g).connect(ton.destination);
    o.start();
    o.stop(ton.currentTime + 0.35);
  }
  function alarm(grund) {
    alarmFeld?.remove();
    alarmFeld = el("div", {class: "stopp-alarm", role: "alert"}, el("h2", {}, "STOPP nicht bestätigt – Netzteil ziehen"), el("p", {}, grund),
      el("button", {type: "button", onclick: () => stopp()}, "Nochmal STOPP"),
      el("button", {type: "button", onclick: alarmZu}, "Netzteil ist gezogen"));
    clearInterval(tonUhr);
    tonUhr = setInterval(piep, 1000);
    piep();
  }
  function alarmZu() {
    clearInterval(tonUhr);
    alarmFeld?.remove();
    alarmFeld = null;
  }
  const alarmOffen = () => !!alarmFeld;

  /* Im Hub liegt jedes Modul unter /<id>/. Der Vorsatz gilt nur, wenn die Seite wirklich dort liegt. */
  const modul = imBrowser && document.documentElement.dataset.modul || "";
  const vorsatz = modul && location.pathname.startsWith(`/${modul}/`) ? `/${modul}` : "";
  const nackt = pfad => String(pfad).replace(/^\/+/, "");
  /** Adresse auf dem Server: eigenes Modul, außer bei /gemeinsam/… und mit {hub: true}. */
  const wurzel = (pfad, hub = false) => (hub || nackt(pfad).startsWith("gemeinsam/") ? "" : vorsatz) + "/" + nackt(pfad);

  /** Anfrage an das eigene Modul; JSON hin und zurück. Wirft Error(Text des Servers) mit .status und .daten. */
  async function api(methode, pfad, daten, {zeit = 10000, hub = false} = {}) {
    methode = methode.toUpperCase();
    const ab = new AbortController(), uhr = setTimeout(() => ab.abort(), zeit);
    try {
      let a, j = null;
      try {
        a = await fetch(wurzel(pfad, hub), {method: methode, cache: "no-store", signal: ab.signal,
          headers: methode === "GET" ? {} : {"Content-Type": "application/json"},
          body: daten === undefined ? undefined : JSON.stringify(daten)});
        if (a.status !== 204) j = await a.json();
      } catch {
        if (!a || ab.signal.aborted)
          throw Object.assign(new Error(ab.signal.aborted ? "Der Server antwortet zu langsam." : "Keine Verbindung zum Server."), {status: 0});
        if (a.ok) throw Object.assign(new Error("Die Antwort des Servers ist unlesbar."), {status: a.status});
      }
      if (!a.ok) throw Object.assign(new Error(j?.fehler || `Fehler ${a.status}`), {status: a.status, daten: j});
      return j;
    } finally { clearTimeout(uhr); }
  }

  /** Datei als Anfragekörper senden; onFortschritt bekommt 0…1. Den Dateinamen ggf. in die Query setzen. */
  function hochladen(pfad, datei, onFortschritt, {methode = "POST"} = {}) {
    return new Promise((ja, nein) => {
      const x = new XMLHttpRequest();
      x.open(methode, wurzel(pfad));
      x.setRequestHeader("X-Suite", "1");
      x.setRequestHeader("Content-Type", datei.type || "application/octet-stream");
      x.upload.onprogress = e => e.lengthComputable && onFortschritt?.(e.loaded / e.total);
      x.onload = () => {
        let j = null;
        try { j = JSON.parse(x.responseText); } catch { /* leer */ }
        if (x.status >= 200 && x.status < 300) ja(j);
        else nein(Object.assign(new Error(j?.fehler || `Fehler ${x.status}`), {status: x.status, daten: j}));
      };
      x.onerror = x.onabort = () => nein(Object.assign(new Error("Das Hochladen ist abgebrochen."), {status: 0}));
      x.send(datei);
    });
  }

  /** Ein EventSource, der sich selbst wieder aufbaut: zeile(text), status(verbunden). → {schliessen()} */
  function quelle(url, zeile, status) {
    let q, uhr, zu = false;
    function verbinde() {
      clearTimeout(uhr);
      q?.close();
      // verborgen keine Verbindung: der Browser hat nur etwa 6 je Adresse, sonst wartet STOPP in der Schlange
      if (zu || document.visibilityState === "hidden") return;
      const neu = q = new EventSource(url);
      neu.onopen = () => status?.(true);
      neu.onmessage = e => zeile(e.data);
      neu.onerror = () => {
        status?.(false);
        if (neu.readyState === EventSource.CLOSED) uhr = setTimeout(verbinde, 3000);    // der Browser gibt hier auf
      };
    }
    // verborgen schließen, sichtbar neu verbinden (der Anfangsstand kommt mit). Nach dem Schlafen ist der
    // Strom auf dem iPad ohnehin oft tot, ohne dass ein Fehler kommt.
    const sichtbar = () => {
      if (document.visibilityState !== "hidden") return verbinde();
      clearTimeout(uhr);
      q?.close();
    };
    document.addEventListener("visibilitychange", sichtbar);
    verbinde();
    return {schliessen() { zu = true; clearTimeout(uhr); q?.close(); document.removeEventListener("visibilitychange", sichtbar); }};
  }

  /* Der eine Strom des Hub-Fensters für alle Spalten. Browser erlauben nur etwa 6 Verbindungen je Adresse.
   * Jeder neue Abnehmer baut ihn neu auf, damit er den Anfangsstand bekommt; die anderen bekommen ihn erneut. */
  const abnehmer = new Set();               // {modul, zeile(text), status(verbunden), fenster}
  let gemeinsamer = null, neuUhr = null;
  const lebt = a => { if (a.fenster.closed) abnehmer.delete(a); return !a.fenster.closed; };      // Rahmen entfernt
  const jedem = (modulName, fn) => {
    for (const a of [...abnehmer]) {
      if (!lebt(a) || modulName !== null && a.modul !== modulName) continue;
      try { fn(a); } catch (e) { console.error(e); }
    }
  };
  function neuAufbauen() {
    neuUhr ??= setTimeout(() => {
      neuUhr = null;
      gemeinsamer?.schliessen();
      gemeinsamer = null;
      for (const a of [...abnehmer]) lebt(a);
      const namen = [...new Set([...abnehmer].map(a => a.modul))].sort();
      if (!namen.length) return;
      gemeinsamer = quelle("/api/strom?von=" + namen.join(","),
        text => jedem(JSON.parse(text).modul, a => a.zeile(text)),
        an => jedem(null, a => a.status?.(an)));
    }, 30);
  }
  const strom = {
    abonnieren(name, zeile, status, fenster) {
      const a = {modul: name, zeile, status, fenster};
      abnehmer.add(a);
      neuAufbauen();
      return () => { if (abnehmer.delete(a) && ![...abnehmer].some(x => x.modul === name)) neuAufbauen(); };
    },
  };

  /** Ereignisstrom: handler(typ, daten), status(verbunden). Gibt {schliessen()} zurück.
   *  „api/ereignisse“ eines Moduls im Hub läuft über den gemeinsamen Strom (eingebettet: den des Hub-Fensters),
   *  alles andere über eine eigene Verbindung. */
  function ereignisse(pfad, handler, status, {name = null} = {}) {
    const lesen = text => { const m = JSON.parse(text); handler(m.typ, m.daten); };     // im eigenen Fenster lesen
    const von = name || (vorsatz && nackt(pfad) === "api/ereignisse" ? modul : null);
    if (!von) return quelle(wurzel(pfad), lesen, status);
    let ab = null;
    try {
      if (eingebettet) ab = window.parent.SuiteStrom?.abonnieren(von, lesen, status, window);
    } catch { /* fremder Rahmen: eigener Strom */ }
    ab ||= strom.abonnieren(von, lesen, status, window);
    const zu = () => ab();
    const wieder = e => { if (e.persisted) { ab = ereignisse(pfad, handler, status, {name}).schliessen; } };   // aus dem Verlauf
    addEventListener("pagehide", zu, {once: true});
    addEventListener("pageshow", wieder, {once: true});
    return {schliessen() { removeEventListener("pagehide", zu); removeEventListener("pageshow", wieder); ab(); }};
  }

  let zettel, zettelUhr;
  /** Kurze Meldung unten; art: "", "ok", "warn" oder "fehler". */
  function meldung(text, art = "") {
    zettel?.remove();
    clearTimeout(zettelUhr);
    zettel = el("div", {class: "zettel " + art, role: art === "fehler" ? "alert" : "status"},
      art === "ok" ? symbol("haken") : art === "fehler" || art === "warn" ? symbol("warnung") : null, String(text));
    // ein offener Dialog liegt über allem, dann muss die Meldung hinein
    ([...document.querySelectorAll("dialog:modal")].pop() || document.body).append(zettel);
    const meiner = zettel;
    zettelUhr = setTimeout(() => meiner.remove(), art === "fehler" ? 7000 : 3200);
  }

  /** Rückfrage als Dialog → Promise<bool>. Bei gefahr steht der Fokus auf „Abbrechen“. */
  function fragen({titel, text = "", ja = "OK", gefahr = false}) {
    return new Promise(fertig => {
      let ergebnis = false;
      const nein = el("button", {type: "button", onclick: () => d.close()}, "Abbrechen");
      const gut = el("button", {type: "button", class: gefahr ? "haupt gefahr" : "haupt", onclick: () => { ergebnis = true; d.close(); }}, ja);
      const d = el("dialog", {class: "frage", onclose: () => { d.remove(); fertig(ergebnis); }},
        el("h2", {}, titel), text && el("p", {class: "sub"}, text), el("div", {class: "knoepfe ende"}, nein, gut));
      document.body.append(d);
      d.showModal();
      (gefahr ? nein : gut).focus();
    });
  }

  /** thema() liest, thema("hell"|"dunkel"|"auto") setzt und merkt. */
  function thema(neu) {
    let t = neu;
    if (neu === undefined) { try { t = localStorage.getItem(THEMA); } catch { /* privater Modus */ } }
    else { try { localStorage.setItem(THEMA, neu); } catch { /* dann eben nicht */ } }
    if (t === "hell" || t === "dunkel") document.documentElement.dataset.thema = t;
    else { t = "auto"; delete document.documentElement.dataset.thema; }
    return t;
  }

  const anHub = nachricht => window.parent.postMessage({suite: 1, ...nachricht}, location.origin);

  /** Dem Hub sagen, dass die Seite steht. Geschieht von selbst, wenn <html data-modul="…"> gesetzt ist. */
  function bereit(modul) { if (eingebettet) anHub({typ: "bereit", modul}); }

  /** Seite eines anderen Moduls öffnen, pfad z. B. "#/fahrzeug/<id>": eingebettet über den Hub,
   *  allein als normaler Link auf /<modul>/<pfad> (oder url, wenn der Aufrufer eine andere nennt). */
  function oeffnen(ziel, pfad = "", url) {
    if (eingebettet) anHub({typ: "oeffnen", modul: ziel, pfad});
    else location.assign(url || `/${ziel}/${nackt(pfad)}`);
    return true;
  }

  if (imBrowser) {
    thema();
    if (eingebettet) document.documentElement.classList.add("eingebettet");
    if (!eingebettet) { window.SuiteStrom = strom; window.SuiteStopp = stopp; }
    addEventListener("message", e => {
      if (e.source !== window.parent || e.origin !== location.origin || e.data?.suite !== 1) return;
      if (e.data.typ === "thema") thema(e.data.thema);
    });
    addEventListener("DOMContentLoaded", () => {
      if (modul) bereit(modul);
    });
  }

  return {PROTOKOLLE, zentrale, funktionMax, kannNicht, simulation, stopp, alarmZu, alarmOffen, SYMBOLE, ZEICHEN, eingebettet, modul, vorsatz, wurzel, api, hochladen, ereignisse, meldung, fragen, el, symbol, thema, bereit, oeffnen};
})();

if (typeof module !== "undefined") module.exports = Suite;
