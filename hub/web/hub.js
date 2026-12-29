/* Hub – Bereiche mit den Seiten der Module (iframes), STOPP, Anordnungen.
 * Regel für die Rahmen: Ein iframe wird nie im DOM verschoben (das lüde ihn neu), nur anders platziert. */
"use strict";

(() => {
  const {el, symbol, meldung, api} = Suite;
  const $ = id => document.getElementById(id);
  const MIN = 240, SPALT = 6, HOECHSTENS_VERSTECKT = 6;
  const buehne = $("buehne");

  const lies = (k, sonst) => { try { return JSON.parse(localStorage.getItem(k)) ?? sonst; } catch { return sonst; } };
  const merke = (k, w) => { try { localStorage.setItem(k, JSON.stringify(w)); } catch { /* privater Modus */ } };

  let stand = null;                          // letzter Stand vom Hub
  let hubDa = false;
  let wahl = lies("hub-layout", null);       // {id, spalten?} – je Gerät; spalten = noch nicht gespeicherte Änderung
  let breiten = lies("hub-breiten", {});     // Anordnung:Spaltenzahl → Anteile
  const gesehen = new Set();                 // Module, die in dieser Sitzung schon liefen
  const bereiche = new Map();                // Schlüssel → Bereich
  const aktivTab = {};                       // Spalte → gewählter Inhalt (zusammengeklappte Spalten)
  let solo = null;                           // Spalte, die allein gezeigt wird
  let telefonInhalt = lies("hub-telefon", null);
  const telefonSeite = {};                   // Modul → gewählte Seite am Telefon
  let anordnen = false;
  let teiler = [];
  let sichtbareSpalten = [];                 // [{el, breite}] wie gerade gezeichnet
  let blatt = null;                          // Überblatt: {modul, pfad}
  let zaehler = 0;                           // für „zuletzt benutzt“

  /* ------------------------------------------------------------ Module und Inhalte */
  /* Eingeschaltete Module (auch gescheiterte, damit der Grund sichtbar ist) und eigene Seiten */
  const module = () => [
    ...(stand?.module || []).filter(m => m.installiert && m.eingeschaltet),
    ...(stand?.eigene || []).map(e => ({id: e.id, name: e.name, zeichen: "link", status: "laeuft", url: e.url, eigen: true,
      seiten: [{id: "start", name: e.name, pfad: ""}]})),
  ];
  const modul = id => module().find(m => m.id === id);
  const laeuft = id => modul(id)?.status === "laeuft";
  const laedt = m => m.status === "startet" || m.status === "haengt";
  /* Unbekannte Seiten-Kennung (Modul anders benannt): eine passende, sonst die erste */
  const seiteVon = (m, sid) => m.seiten.find(x => x.id === sid) || m.seiten.find(x => sid && x.pfad.includes(sid)) || m.seiten[0];
  const adresse = (m, pfad) => m.eigen ? m.url : `/${m.id}/${pfad.replace(/^\/+/, "")}`;
  function inhaltInfo(inhalt) {
    const [mid, sid] = String(inhalt).split(":");
    const m = modul(mid), s = m && (seiteVon(m, sid) || {id: sid, name: m.name, pfad: ""});
    if (!m) return null;
    // „Lok links“ ist eine Ansicht desselben Fahrpults, auch wenn das Modul sie nicht als Seite nennt
    const platz = mid === "fahrpult" && (sid === "links" || sid === "rechts") && s.id !== sid;
    return {modul: m, seite: s, url: adresse(m, platz ? `?platz=${sid}` : s.pfad), name: platz ? `Lok ${sid}` : s.name};
  }
  const alleInhalte = () => module().flatMap(m => m.seiten.map(s => ({wert: `${m.id}:${s.id}`, name: s.name, modul: m})));
  const hauptInhalt = m => `${m.id}:${m.seiten[0]?.id ?? "start"}`;

  /* ------------------------------------------------------------ Anordnungen */
  const S = (inhalt, breite = null) => ({inhalt, breite});
  const FERTIGE = [
    {id: "f-lsl", name: "Lok | Stellwerk | Lok", braucht: ["fahrpult", "stellwerk"], spalten: [S("fahrpult:links", 270), S("stellwerk:stelltisch"), S("fahrpult:rechts", 270)]},
    {id: "f-sl", name: "Stellwerk | Lok", braucht: ["stellwerk", "fahrpult"], spalten: [S("stellwerk:stelltisch"), S("fahrpult:pulte", 300)]},
    {id: "f-s", name: "Stellwerk", braucht: ["stellwerk"], spalten: [S("stellwerk:stelltisch")]},
    {id: "f-l", name: "Lok", braucht: ["fahrpult"], spalten: [S("fahrpult:pulte")]},
    {id: "f-ll", name: "Lok | Lok", braucht: ["fahrpult"], spalten: [S("fahrpult:links"), S("fahrpult:rechts")]},
    {id: "f-b", name: "Betriebswerk", braucht: ["betriebswerk"], spalten: [S("betriebswerk:akten")]},
    {id: "f-lb", name: "Lok | Betriebswerk", braucht: ["fahrpult", "betriebswerk"], spalten: [S("fahrpult:pulte", 300), S("betriebswerk:akten")]},
    {id: "f-g", name: "Gleisplan", braucht: ["gleisplan"], spalten: [S("gleisplan:plan")]},
    {id: "f-gs", name: "Gleisplan | Stellwerk", braucht: ["gleisplan", "stellwerk"], spalten: [S("gleisplan:plan"), S("stellwerk:stelltisch")]},
  ];
  function fertige() {
    const weitere = module().filter(m => m.eigen || m.id === "ms2" && !ohneMs2())
      .map(m => ({id: "f-" + m.id, name: m.name, braucht: [m.id], spalten: [S(hauptInhalt(m))]}));
    return [...FERTIGE, ...weitere];
  }
  const eigene = () => (stand?.layouts || []).map(l => ({...l, eigen: true}));
  const angeboten = () => [...fertige().filter(l => l.braucht.every(laeuft)), ...eigene()];

  /* Vorgabe aus allem, was schon lief: ein Ausfall nimmt nie einen Bereich weg, der gerade offen ist */
  function vorgabe() {
    const da = id => gesehen.has(id) && modul(id);
    const alle = fertige(), nimm = id => alle.find(l => l.id === id);
    if (da("fahrpult") && da("stellwerk")) return nimm("f-lsl");
    if (da("stellwerk")) return nimm("f-s");
    if (da("fahrpult")) return nimm(da("betriebswerk") ? "f-lb" : "f-l");
    if (da("betriebswerk")) return nimm("f-b");
    if (da("gleisplan")) return nimm("f-g");
    return alle.find(l => !FERTIGE.includes(l) && da(l.braucht[0])) || nimm("f-s");
  }
  function layout() {
    // Eine fertige Anordnung gilt nicht mehr, wenn eines ihrer Module abgeschaltet wurde (ein Ausfall zählt nicht)
    const gefunden = wahl && [...fertige().filter(l => l.braucht.every(modul)), ...eigene()].find(l => l.id === wahl.id);
    const l = gefunden || vorgabe();
    const gewaehlt = wahl?.spalten && wahl.id === l.id ? {...l, spalten: wahl.spalten, geaendert: true} : l;
    // früher war der Gleisplan eine Seite des Stellwerks: gespeicherte Anordnungen ziehen mit um
    return {...gewaehlt, spalten: gewaehlt.spalten.map(s => s.inhalt === "stellwerk:gleisplan" ? {...s, inhalt: "gleisplan:plan"} : s)};
  }
  function waehle(neu) {
    wahl = neu;
    solo = null;
    for (const k of Object.keys(aktivTab)) delete aktivTab[k];
    merke("hub-layout", wahl);
    zeichnen();
  }
  const aendere = fn => {
    const l = layout(), spalten = l.spalten.map(s => ({...s}));
    fn(spalten);
    wahl = {id: l.id, spalten};
    merke("hub-layout", wahl);
    zeichnen();
  };

  /* ------------------------------------------------------------ Was ist zu sehen? */
  const telefon = () => innerWidth < 700;

  function spaltenSicht() {
    const l = layout();
    let spalten = l.spalten.map((s, i) => ({teile: [{inhalt: s.inhalt, spalte: i}], breite: s.breite}));
    const breite = buehne.clientWidth;
    const hoechstens = breite < 900 ? 2 : Math.min(4, Math.floor((breite + SPALT) / (MIN + SPALT)));
    while (spalten.length > hoechstens) {                // überzählige werden Reiter beim gleichen Modul
      const weg = spalten.pop(), mid = weg.teile[0].inhalt.split(":")[0];
      const ziel = spalten.find(s => s.teile[0].inhalt.split(":")[0] === mid) || spalten[spalten.length - 1];
      ziel.teile.push(...weg.teile);
    }
    if (solo !== null) {
      const allein = spalten.find(s => s.teile.some(t => t.spalte === solo));
      if (allein) spalten = [{...allein, breite: null}]; else solo = null;
    }
    return spalten;
  }

  /* Die MS2 Helper Suite hat nur an einer Märklin-Anlage etwas zu tun */
  const ohneMs2 = () => !Suite.zentrale(stand?.zentrale).ms2;
  const ms2Grund = () => `Die MS2 gehört zu einer Märklin-Anlage. Angeschlossen ist: ${Suite.zentrale(stand?.zentrale).name}.`;
  const gesperrt = id => id === "ms2" && ohneMs2();

  const telefonTabs = () => module().filter(m => !gesperrt(m.id) && (gesehen.has(m.id) || m.status === "laeuft" || laedt(m)))
    .map(m => ({modul: m, inhalt: telefonSeite[m.id] ? `${m.id}:${telefonSeite[m.id]}` : hauptInhalt(m)}));

  /* Gleiche Inhalte doppelt → zwei Rahmen; sonst behält jeder Inhalt seinen Rahmen über alle Anordnungen */
  function schluessel(spalten) {
    const n = {};
    const je = new Map();
    for (const t of spalten.flatMap(s => s.teile).sort((a, b) => a.spalte - b.spalte))
      je.set(t, `${t.inhalt}#${n[t.inhalt] = (n[t.inhalt] ?? -1) + 1}`);
    return je;
  }

  function pixel(spalten, frei, merkname) {
    const n = spalten.length;
    if (frei < n * MIN) return Array(n).fill(frei / n);
    const anteile = breiten[merkname];
    let w;
    if (anteile?.length === n) w = anteile.map(a => a * frei);
    else {
      const fest = spalten.reduce((s, x) => s + (x.breite || 0), 0), offen = spalten.filter(x => !x.breite).length;
      w = offen ? spalten.map(x => x.breite || (frei - fest) / offen) : spalten.map(x => x.breite * frei / fest);
    }
    const zuviel = w.reduce((s, x) => s + Math.max(0, MIN - x), 0);
    if (zuviel) {
      const reserve = w.reduce((s, x) => s + Math.max(0, x - MIN), 0);
      w = w.map(x => x <= MIN ? MIN : x - (x - MIN) * zuviel / reserve);
    }
    return w;
  }

  /* ------------------------------------------------------------ Bereiche */
  function bereich(key, inhalt) {
    let b = bereiche.get(key);
    if (b) return b;
    const griff = el("button", {type: "button", class: "griff", "aria-label": "Bereich: Menü", onclick: () => bereichMenue(b, griff)});
    const kopf = el("div", {class: "bereich-reiter", role: "tablist", hidden: true});
    b = {key, inhalt, kopf, griff, koerper: null, iframe: null, url: null, tafel: null, art: null, zuletzt: 0,
         el: el("section", {class: "bereich"}, kopf, griff)};
    bereiche.set(key, b);
    buehne.append(b.el);
    return b;
  }

  function neuerRahmen(url, titel) {
    const f = el("iframe", {src: url, title: titel, allow: "fullscreen; autoplay"});
    f.addEventListener("load", () => {
      themaAn(f);
      try { f.contentWindow.addEventListener("keydown", stoppTaste); } catch { /* eigene Seite anderer Herkunft */ }
    });
    return f;
  }

  function fuellen(b) {
    const info = inhaltInfo(b.inhalt);
    const status = info?.modul.status;
    const ohne = info && gesperrt(info.modul.id);
    if (info && status === "laeuft" && !ohne) {
      if (!b.iframe) {
        b.koerper?.remove();
        b.koerper = b.iframe = neuerRahmen(info.url, info.name);
        b.url = info.url;
        b.art = null;
        b.el.append(b.iframe);
      } else if (b.url !== info.url) b.url = b.iframe.src = info.url;
      return;
    }
    const art = !b.inhalt ? "leer" : !info ? "fehlt" : ohne ? "ohne-ms2" : laedt(info.modul) ? status : "fehler";
    const merkmal = art + b.inhalt + (info?.modul.fehler || "");
    if (b.art !== merkmal) {
      b.art = merkmal;
      b.koerper?.remove();
      b.iframe = b.url = null;
      b.koerper = platzhalter(art, info);
      b.el.append(b.koerper);
    }
  }

  function platzhalter(art, info) {
    const d = el("div", {class: "platzhalter"});
    if (art === "leer") d.append(symbol("plus"), el("h2", {}, "Leerer Bereich"), el("p", {}, "Über das Griffmenü oben oder „Anordnen“ einen Inhalt wählen."));
    else if (art === "fehlt") d.append(symbol("warnung"), el("h2", {}, "Nicht verfügbar"), el("p", {}, "Dieses Modul ist ausgeschaltet oder nicht installiert."));
    else if (art === "ohne-ms2") d.append(symbol(info.modul.zeichen), el("h2", {}, "Hier nicht möglich"), el("p", {}, ms2Grund()));
    else if (art === "startet") d.append(symbol(info.modul.zeichen), el("h2", {}, `${info.modul.name} startet …`), el("p", {}, "Die Seite erscheint von selbst."));
    else d.append(symbol(info.modul.zeichen), el("h2", {}, art === "haengt" ? `${info.modul.name} hängt beim Start` : `${info.modul.name} läuft nicht`),
      el("p", {}, info.modul.fehler || "Das Modul konnte nicht gestartet werden."),
      el("button", {type: "button", onclick: einstellungen}, "Einstellungen"));
    return d;
  }

  const neuLaden = b => { if (b.iframe) b.iframe.src = b.url; };

  function zeichnen() {
    if (!stand) return;
    for (const m of module()) if (m.status === "laeuft" || laedt(m)) gesehen.add(m.id);
    const tel = telefon();
    document.body.classList.toggle("mit-reiter", tel);
    let spalten;
    if (tel) {
      anordnen = false;
      const tabs = telefonTabs();
      let t = tabs.find(x => x.modul.id === telefonInhalt);
      if (!t) t = tabs.find(x => x.modul.id === "fahrpult") || tabs[0];
      spalten = [{teile: [{inhalt: t?.inhalt ?? "", spalte: 0}], breite: null}];
      leisteUnten(tabs, t);
    } else spalten = spaltenSicht();
    $("reiter").hidden = !tel || telefonTabs().length < 2;
    $("banner").hidden = !bannerText();
    anordnenLeiste();

    const nichts = !module().some(m => gesehen.has(m.id)) && !wahl?.spalten && !anordnen && !eigene().some(l => l.id === wahl?.id);
    const keys = schluessel(spalten);
    const sichtbar = new Set();
    const l = layout(), merkname = `${l.id}:${spalten.length}`;
    const hoehe = buehne.clientHeight, frei = buehne.clientWidth - SPALT * (spalten.length - 1);
    const w = pixel(spalten, frei, merkname);
    let x = 0;
    sichtbareSpalten = [];
    spalten.forEach((sp, i) => {
      const gewaehlt = sp.teile.find(t => t.inhalt === aktivTab[sp.teile[0].spalte]) || sp.teile[0];
      const b = bereich(keys.get(gewaehlt), gewaehlt.inhalt);
      b.spalte = gewaehlt.spalte;
      b.spaltenNr = i;
      sichtbar.add(b);
      const links = Math.round(x), breite = Math.round(x + w[i]) - links;
      Object.assign(b.el.style, {left: links + "px", top: "0", width: breite + "px", height: hoehe + "px"});
      x += w[i] + SPALT;
      sichtbareSpalten.push({bereich: b, links, breite, spalte: sp});
      b.kopf.hidden = sp.teile.length < 2;
      b.el.classList.toggle("hat-reiter", sp.teile.length > 1);
      b.kopf.replaceChildren(...(sp.teile.length < 2 ? [] : sp.teile.map(t => el("button", {type: "button", role: "tab", "aria-selected": String(t === gewaehlt),
        onclick: () => { aktivTab[sp.teile[0].spalte] = t.inhalt; zeichnen(); }}, inhaltInfo(t.inhalt)?.name || "leer"))));
    });
    for (const b of bereiche.values()) {
      const s = sichtbar.has(b) && !nichts;
      b.el.classList.toggle("sichtbar", s);
      b.el.inert = !s;
      if (s) b.zuletzt = ++zaehler;
      if (s || b.iframe) fuellen(b);          // Verstecktes lädt nie von selbst
      tafel(b, s && anordnen);
    }
    // nur begrenzt viele versteckte Seiten am Leben halten: die am längsten ungenutzte geht zuerst
    const versteckt = [...bereiche.values()].filter(b => !sichtbar.has(b) && b.iframe).sort((a, b) => b.zuletzt - a.zuletzt);
    for (const b of versteckt.slice(HOECHSTENS_VERSTECKT)) { b.el.remove(); bereiche.delete(b.key); }
    for (const [k, b] of bereiche) if (!sichtbar.has(b) && !b.iframe) { b.el.remove(); bereiche.delete(k); }

    teilerZeichnen(nichts ? 0 : spalten.length - 1, merkname);
    leerBuehne(nichts);
    leiste();
    blattFuellen();
  }

  function leerBuehne(an) {
    const alt = buehne.querySelector(".leerbuehne");
    const merkmal = JSON.stringify(stand.module.map(m => [m.id, m.status, m.fehler]));
    if (!an) return alt?.remove();
    if (alt?.dataset.merkmal === merkmal) return;
    alt?.remove();
    const fehler = stand.module.filter(m => m.status === "fehler" || laedt(m));
    const installiert = stand.module.some(m => m.installiert);
    buehne.append(el("div", {class: "leerbuehne", dataset: {merkmal}}, el("div", {class: "platzhalter"}, symbol("teilen"),
      el("h2", {}, fehler.some(m => m.status === "startet") ? "Module starten …" : fehler.length ? "Kein Modul läuft" : installiert ? "Alle Module sind ausgeschaltet" : "Noch kein Modul installiert"),
      fehler.map(m => el("p", {}, el("b", {}, m.name + ": "), m.status === "startet" ? "startet …" : m.fehler)),
      !installiert && el("p", {}, "Die Module liegen als Ordner neben dem Hub: fahrpult, betriebswerk, stellwerk, gleisplan, ms2. Nach dem Kopieren den Hub neu starten."),
      el("button", {type: "button", class: "haupt", onclick: einstellungen}, "Einstellungen"))));
  }

  /* ------------------------------------------------------------ Teiler */
  function teilerZeichnen(n, merkname) {
    while (teiler.length < n) teiler.push(neuerTeiler(teiler.length));
    while (teiler.length > n) teiler.pop().remove();
    teiler.forEach((t, i) => {
      t.merkname = merkname;
      t.style.left = sichtbareSpalten[i + 1].links - SPALT / 2 + "px";
    });
  }

  function neuerTeiler(i) {
    const t = el("div", {class: "teiler", role: "separator", "aria-orientation": "vertical", "aria-label": "Spaltenbreite ziehen, doppelt tippen für Vorgabe"});
    let zug = null, letzter = 0;
    t.addEventListener("pointerdown", e => {
      if (e.button) return;
      e.preventDefault();
      t.setPointerCapture(e.pointerId);
      zug = {x: e.clientX, w: sichtbareSpalten.map(s => s.breite), weit: false};
      $("schutz").hidden = false;            // sonst schluckt ein iframe die Bewegung
      t.classList.add("zieht");
    });
    t.addEventListener("pointermove", e => {
      if (!zug) return;
      const d = e.clientX - zug.x;
      if (Math.abs(d) > 5) zug.weit = true;
      if (!zug.weit) return;
      const paar = zug.w[i] + zug.w[i + 1], a = Math.min(Math.max(zug.w[i] + d, MIN), paar - MIN);
      if (paar < 2 * MIN) return;
      const w = [...zug.w];
      w[i] = a; w[i + 1] = paar - a;
      const summe = w.reduce((s, x) => s + x, 0);
      breiten[t.merkname] = w.map(x => x / summe);
      zeichnen();
    });
    const ende = e => {
      if (!zug) return;
      const weit = zug.weit;
      zug = null;
      $("schutz").hidden = true;
      t.classList.remove("zieht");
      if (weit) return merke("hub-breiten", breiten);
      if (e.type === "pointerup" && e.timeStamp - letzter < 400) {
        delete breiten[t.merkname];
        merke("hub-breiten", breiten);
        zeichnen();
      }
      letzter = e.timeStamp;
    };
    t.addEventListener("pointerup", ende);
    t.addEventListener("pointercancel", ende);
    buehne.append(t);
    return t;
  }

  /* ------------------------------------------------------------ Klappmenü */
  let klappe = null;
  function zu() {
    if (!klappe) return;
    klappe.forEach(e => e.remove());
    klappe = null;
  }
  function klappen(anker, ...inhalt) {
    zu();
    const r = anker.getBoundingClientRect();
    const decke = el("div", {class: "decke", onpointerdown: e => { e.preventDefault(); zu(); }});
    const k = el("div", {class: "klappe", role: "menu"}, ...inhalt);
    klappe = [decke, k];
    document.body.append(decke, k);
    const oben = Math.max(r.bottom + 4, $("leiste").offsetHeight + 2);
    k.style.top = oben + "px";
    k.style.maxHeight = innerHeight - oben - 8 + "px";
    k.style.left = Math.max(8, Math.min(r.left + r.width / 2 - k.offsetWidth / 2, innerWidth - k.offsetWidth - 8)) + "px";
  }
  const punkt = (text, tun, {zeichen, an, bleibt} = {}) =>
    el("button", {type: "button", role: "menuitem", "aria-current": an ? "true" : null, onclick: () => { if (!bleibt) zu(); tun(); }},
      zeichen && (typeof zeichen === "string" ? symbol(zeichen) : zeichen), el("span", {}, text));
  const bild = spalten => el("span", {class: "bild", "aria-hidden": "true"},
    spalten.map(s => el("i", {class: !s.breite && spalten.some(x => x.breite) ? "breit" : null})));

  function layoutMenue() {
    const akt = layout(), zeile = l => punkt(l.name, () => waehle({id: l.id}), {zeichen: bild(l.spalten), an: l.id === akt.id && !akt.geaendert});
    klappen($("layout-knopf"),
      fertige().filter(l => l.braucht.every(laeuft)).map(zeile),
      eigene().length ? [el("h3", {}, "Gespeichert"), eigene().map(zeile)] : null,
      akt.geaendert ? punkt(`„${akt.name}“ zurücksetzen`, () => waehle({id: akt.id}), {zeichen: "zurueck"}) : null,
      punkt("Anordnen …", anordnenAn, {zeichen: "stift"}));
  }

  function modulMenue() {
    klappen($("module-knopf"), el("h3", {}, "Module"),
      module().filter(m => !m.eigen).map(m => el("p", {class: "modulzeile"}, symbol(m.zeichen), el("b", {}, m.name), gesperrt(m.id) ? ` – ${ms2Grund()}` : m.status === "laeuft" ? " – ✓ läuft" : ` – ✕ ${m.status === "startet" ? "startet …" : m.fehler || "läuft nicht"}`)),
      el("h3", {}, "Anlage"), el("p", {}, stand.bahn ? `Bus ${stand.bus.name || ""}: ${stand.bus.text || "unbekannt"}` : "Der Bahn-Dienst läuft nicht."),
      punkt("Einstellungen …", einstellungen, {zeichen: "zahnrad"}));
  }

  function hauptMenue() {
    const t = Suite.thema();
    klappen($("menue-knopf"),
      punkt("HALT – alle Loks anhalten", halt, {zeichen: "warnung"}),
      el("h3", {}, "Darstellung"),
      [["auto", "Wie das Gerät"], ["hell", "Hell"], ["dunkel", "Dunkel"]].map(([w, n]) =>
        punkt(n, () => { Suite.thema(w); for (const f of document.querySelectorAll("iframe")) themaAn(f); }, {an: t === w, zeichen: t === w ? "haken" : el("span", {class: "icon"})})),
      el("h3", {}, "Hub"),
      !telefon() && punkt("Anordnen …", anordnenAn, {zeichen: "teilen"}),
      punkt("Einstellungen …", einstellungen, {zeichen: "zahnrad"}),
      el("p", {}, "STOPP an der Tastatur: Pause oder Strg + Punkt."));
  }

  function bereichMenue(b, anker) {
    const info = inhaltInfo(b.inhalt), tel = telefon(), i = sichtbareSpalten.findIndex(s => s.bereich === b);
    const tausche = j => {
      const a = b.spalte, c = sichtbareSpalten[j].bereich.spalte;
      aendere(sp => { [sp[a].inhalt, sp[c].inhalt] = [sp[c].inhalt, sp[a].inhalt]; });
    };
    const setze = wert => {
      if (tel) {
        const [mid, sid] = wert.split(":");
        telefonSeite[mid] = sid;
        telefonInhalt = mid;
        return zeichnen();
      }
      aendere(sp => { sp[b.spalte].inhalt = wert; });
    };
    klappen(anker,
      b.iframe && punkt("Neu laden", () => neuLaden(b), {zeichen: "zurueck"}),
      !tel && (solo !== null || sichtbareSpalten.length > 1) && punkt(solo !== null ? "Wieder alle Bereiche zeigen" : "Nur diesen Bereich zeigen",
        () => { solo = solo !== null ? null : b.spalte; zeichnen(); }, {zeichen: "teilen"}),
      info && el("a", {href: info.url, target: "_blank", rel: "noopener", onclick: zu}, symbol("link"), el("span", {}, "In neuem Tab öffnen")),
      !tel && i > 0 && punkt("Mit linkem Bereich tauschen", () => tausche(i - 1), {zeichen: "rangiergang"}),
      !tel && i < sichtbareSpalten.length - 1 && punkt("Mit rechtem Bereich tauschen", () => tausche(i + 1), {zeichen: "rangiergang"}),
      el("h3", {}, "Anderer Inhalt"),
      alleInhalte().map(x => punkt(x.name, () => setze(x.wert), {zeichen: x.modul.zeichen, an: x.wert === b.inhalt})));
  }

  /* ------------------------------------------------------------ Anordnen */
  function anordnenAn() { anordnen = true; solo = null; zeichnen(); }

  function tafel(b, an) {
    if (!an) { b.tafel?.remove(); b.tafel = null; return; }
    const spalten = layout().spalten, n = spalten.length, i = b.spalte;
    const merkmal = JSON.stringify([spalten.map(s => s.inhalt), i, alleInhalte().map(x => x.wert)]);
    if (b.tafel && b.tafelMerkmal === merkmal) return;
    b.tafel?.remove();
    b.tafelMerkmal = merkmal;
    b.tafel = el("div", {class: "tafel"},
      el("label", {class: "feld"}, `Inhalt Spalte ${i + 1}`, el("select", {value: spalten[i].inhalt, onchange: e => aendere(sp => { sp[i].inhalt = e.target.value; })},
        el("option", {value: ""}, "– leer –"), alleInhalte().map(x => el("option", {value: x.wert}, x.name)))),
      n < 4 && el("button", {type: "button", onclick: () => aendere(sp => sp.splice(i, 0, S("")))}, symbol("plus"), "Spalte links davon"),
      n < 4 && el("button", {type: "button", onclick: () => aendere(sp => sp.splice(i + 1, 0, S("")))}, symbol("plus"), "Spalte rechts davon"),
      n > 1 && el("button", {type: "button", class: "gefahr", onclick: () => aendere(sp => sp.splice(i, 1))}, symbol("papierkorb"), "Spalte entfernen"));
    b.el.append(b.tafel);
  }

  let anordnenName = null;
  function anordnenLeiste() {
    const d = $("anordnen");
    d.hidden = !anordnen;
    if (!anordnen) { d.replaceChildren(); anordnenName = null; return; }
    const l = layout();
    if (anordnenName === l.id) return;
    anordnenName = l.id;
    const name = el("input", {type: "text", maxlength: 40, placeholder: "Name der Anordnung", "aria-label": "Name der Anordnung", value: l.eigen ? l.name : ""});
    d.replaceChildren(el("b", {}, "Anordnen"), name,
      el("button", {type: "button", class: "haupt", onclick: () => speichern(name.value.trim())}, "Speichern"),
      l.eigen ? el("button", {type: "button", class: "gefahr", onclick: loeschen}, "Löschen") : "",
      el("span", {class: "rest"}),
      el("button", {type: "button", onclick: () => { anordnen = false; zeichnen(); }}, "Fertig"));
  }

  async function speichern(name) {
    if (!name) return meldung("Bitte erst einen Namen eintragen.", "warn");
    const l = layout();
    let spalten = l.spalten.map(s => ({inhalt: s.inhalt, breite: s.breite}));
    // gezogene Breiten übernehmen: die breiteste Spalte füllt den Rest
    if (sichtbareSpalten.length === spalten.length) {
      const w = sichtbareSpalten.map(s => s.breite), breit = w.indexOf(Math.max(...w));
      const gleich = Math.max(...w) - Math.min(...w) < 4;
      spalten = spalten.map((s, i) => ({inhalt: s.inhalt, breite: gleich || i === breit ? null : Math.min(4000, Math.max(MIN, w[i]))}));
    }
    const vorhanden = (stand.layouts || []).find(x => x.name === name);
    try {
      const e = vorhanden ? await api("PUT", "api/layouts/" + vorhanden.id, {name, spalten}) : await api("POST", "api/layouts", {name, spalten});
      stand.layouts = [...stand.layouts.filter(x => x.id !== e.id), e];
      delete breiten[`${e.id}:${spalten.length}`];
      anordnen = false;
      waehle({id: e.id});
      meldung(`„${name}“ gespeichert.`, "ok");
    } catch (e) { meldung(e.message, "fehler"); }
  }

  async function loeschen() {
    const l = layout();
    if (!await Suite.fragen({titel: `„${l.name}“ löschen?`, text: "Die Anordnung verschwindet auf allen Geräten.", ja: "Löschen", gefahr: true})) return;
    try {
      await api("DELETE", "api/layouts/" + l.id);
      stand.layouts = stand.layouts.filter(x => x.id !== l.id);
      anordnen = false;
      waehle(null);
    } catch (e) { meldung(e.message, "fehler"); }
  }

  /* ------------------------------------------------------------ Leisten */
  function bannerText() {
    if (!hubDa) return "Der Hub ist nicht erreichbar – Zustand unbekannt.";
    if (stand && !stand.bahn) return "Der Bahn-Dienst läuft nicht – Zustand unbekannt, STOPP nicht möglich.";
    const x = stand?.exklusiv;
    if (x) return `${x.grund || "Die MS2 Helper Suite benutzt den Bus"} – Fahren und Stellen gesperrt`;
    return "";
  }

  let stromText = null;
  function leiste() {
    const spannung = hubDa ? stand.gleisspannung : null, nurLesen = stand.nur_lesen;
    const aus = spannung === false && !nurLesen;
    const haelt = hubDa && !!stand.angehalten && spannung !== false && !nurLesen;
    document.body.dataset.strom = spannung === false ? "aus" : spannung === true ? "an" : "unbekannt";
    document.body.classList.toggle("angehalten", haelt);
    $("stopp").hidden = aus;                         // beim Halt ist Strom da: STOPP bleibt, „Fahrt frei“ kommt dazu
    $("los").hidden = !aus && !haelt;
    $("los").querySelector("small").textContent = haelt ? "Halt aktiv · halten" : "Gleis aus · halten";
    if (!aus && !haelt) losAbbrechen(false);
    $("stopp").classList.toggle("gesperrt", !!nurLesen);
    $("stopp-stand").textContent = nurLesen ? (telefon() ? "nur Lesen" : "gesperrt: nur Lesen") : haelt ? "Halt aktiv" : spannung === true ? "Gleis an" : spannung === false ? "Gleis aus" : "Stand unbekannt";
    if (spannung === false) Suite.alarmZu();
    const banner = bannerText();
    if (banner !== stromText) { stromText = banner; $("banner").replaceChildren(symbol("warnung"), el("span", {}, banner)); }

    const l = layout(), knopf = $("layout-knopf");
    knopf.hidden = angeboten().length < 2 && !l.eigen && !l.geaendert;
    knopf.replaceChildren(bild(l.spalten), el("span", {}, l.name + (l.geaendert ? " *" : "")));
    const gezeigt = module().filter(m => !m.eigen && (gesehen.has(m.id) || m.status === "fehler" || laedt(m))), an = gezeigt.filter(m => m.status === "laeuft").length;
    $("module-knopf").hidden = !gezeigt.length;
    $("module-knopf").setAttribute("aria-label", `Module: ${an} von ${gezeigt.length} laufen`);
    const zeichen = m => m.status === "laeuft" ? "✓" : m.status === "startet" ? "…" : "✕";
    $("module-knopf").replaceChildren(
      el("span", {class: "lang"}, gezeigt.map(m => el("span", {class: "mod " + (m.status === "laeuft" ? "laeuft" : "weg")}, el("i", {}, zeichen(m)), m.name))),
      el("span", {class: "kurz mod " + (an === gezeigt.length ? "laeuft" : "weg-zahl")}, el("i", {}, an === gezeigt.length ? "✓" : "✕"), `${an}/${gezeigt.length}`));
    const marken = [];
    if (nurLesen && !telefon()) marken.push(el("span", {class: "marke warn", title: "Der Hub sendet nichts auf den Bus"}, "NUR LESEN"));
    if (Suite.simulation(stand.zentrale, stand.bus.name)) marken.push(el("span", {class: "marke sim", title: "Kein echter Bus"}, telefon() ? "SIM" : "SIMULATION"));
    if (stand.bahn && stand.bus.ok === false) marken.push(el("span", {class: "marke fehler", title: stand.bus.text || ""}, "BUS GESTÖRT"));
    $("zeichen").replaceChildren(...marken);
  }

  function leisteUnten(tabs, aktiv) {
    $("reiter").replaceChildren(...tabs.map(t => el("button", {type: "button", "aria-current": t === aktiv ? "page" : null,
      onclick: () => { telefonInhalt = t.modul.id; merke("hub-telefon", telefonInhalt); zeichnen(); }},
      symbol(t.modul.zeichen), el("span", {}, t.modul.name))));
  }

  /* ------------------------------------------------------------ STOPP, Fahrt frei, HALT */
  const stopp = () => Suite.stopp($("stopp"));

  $("stopp").addEventListener("pointerdown", e => { if (!e.button) { e.preventDefault(); zu(); stopp(); } });
  $("stopp").addEventListener("click", e => { if (e.detail === 0) stopp(); });      // Tastatur, Bedienungshilfen

  let losUhr = null;
  function losAbbrechen(hinweis) {
    if (losUhr === null) return;
    clearTimeout(losUhr);
    losUhr = null;
    $("los").classList.remove("haelt");
    if (hinweis) meldung("Zum Einschalten gedrückt halten.");
  }
  async function fahrtFrei() {
    try {
      await api("POST", "api/gleisspannung", {ein: true}, {zeit: 25000});
      meldung("Fahrt frei.", "ok");
    } catch (e) { meldung(e.message, "fehler"); }
  }
  $("los").addEventListener("pointerdown", e => {
    if (e.button) return;
    e.preventDefault();
    losAbbrechen(false);
    $("los").classList.add("haelt");
    losUhr = setTimeout(() => { losAbbrechen(false); fahrtFrei(); }, 900);
  });
  for (const art of ["pointerup", "pointercancel", "pointerleave"]) $("los").addEventListener(art, () => losAbbrechen(art === "pointerup"));
  $("los").addEventListener("contextmenu", e => e.preventDefault());
  $("los").addEventListener("click", async e => {
    if (e.detail === 0 && await Suite.fragen({titel: "Gleisspannung einschalten?", ja: "Fahrt frei"})) fahrtFrei();
  });

  async function halt() {
    try {
      await api("POST", "api/halt", {});
      meldung("HALT: alle Loks angehalten.", "ok");
    } catch (e) { meldung("HALT nicht ausgeführt: " + e.message, "fehler"); }
  }

  function stoppTaste(e) {
    if (e.key !== "Pause" && !(e.code === "Period" && (e.ctrlKey || e.metaKey))) return false;
    e.preventDefault();
    if (!e.repeat) stopp();
    return true;
  }
  addEventListener("keydown", e => {
    if (stoppTaste(e)) return;
    if (e.key === "Escape") {
      const d = document.querySelector("dialog.einst");
      if (klappe) zu(); else if (d) d.close(); else blattZu();
    }
  });

  /* ------------------------------------------------------------ Nachrichten der Module */
  function themaAn(f) {
    f.contentWindow?.postMessage({suite: 1, typ: "thema", thema: Suite.thema()}, "*");     // der Empfänger prüft die Herkunft
  }

  /** Adresse unter /<id>/ oder null: kein anderer Rechner, kein anderes Modul. */
  function ziel(m, pfad) {
    if (typeof pfad !== "string" || pfad.length > 500 || /[\\\x00-\x20]/.test(pfad)) return null;
    const u = new URL(pfad, `${location.origin}/${m.id}/`);
    return u.origin === location.origin && u.pathname.startsWith(`/${m.id}/`) ? u.pathname + u.search + u.hash : null;
  }

  addEventListener("message", e => {
    const d = e.data;
    if (e.origin !== location.origin || d?.suite !== 1) return;
    const f = [...document.querySelectorAll("iframe")].find(x => x.contentWindow === e.source);
    if (!f) return;
    if (d.typ === "bereit") themaAn(f);
    else if (d.typ === "oeffnen") {
      const r = f.getBoundingClientRect();
      oeffnen(d.modul, d.pfad, r.left + r.width / 2 > innerWidth / 2);
    }
  });

  function oeffnen(mid, pfad, links) {
    const m = modul(mid), url = m && !m.eigen && ziel(m, pfad);
    if (!url) return meldung("Dieses Modul ist hier nicht eingerichtet.", "warn");
    const passt = b => b.inhalt.split(":")[0] === mid;
    let da = sichtbareSpalten.map(s => s.bereich).find(b => passt(b) && b.iframe);
    if (!da && !telefon()) {                       // vielleicht steckt es hinter einem Reiter
      const sp = spaltenSicht().find(s => s.teile.some(t => t.inhalt.split(":")[0] === mid));
      if (sp) {
        aktivTab[sp.teile[0].spalte] = sp.teile.find(t => t.inhalt.split(":")[0] === mid).inhalt;
        zeichnen();
        da = sichtbareSpalten.map(s => s.bereich).find(passt);
      }
    } else if (!da && telefonTabs().some(t => t.modul.id === mid)) {
      telefonInhalt = mid;
      zeichnen();
      da = sichtbareSpalten[0].bereich;
    }
    if (da?.iframe) {
      da.iframe.src = url;
      return;
    }
    blatt = {modul: mid, url, links};
    blattFuellen();
  }

  function blattZu() {
    blatt = null;
    $("blatt")?.remove();
  }
  function blattFuellen() {
    if (!blatt) return;
    const m = modul(blatt.modul);
    if (!m) return blattZu();
    let d = $("blatt");
    if (!d) {
      d = el("aside", {id: "blatt", role: "dialog", "aria-label": m.name},
        el("div", {class: "blatt-kopf"}, el("b", {}), el("button", {type: "button", onclick: blattZu}, symbol("schliessen"), "Schließen")),
        el("div", {class: "inhalt"}));
      document.body.append(d);
    }
    d.classList.toggle("links", !!blatt.links);           // der Absender (meist das Fahrpult) bleibt sichtbar
    d.querySelector("b").textContent = m.name;
    const inhalt = d.querySelector(".inhalt"), f = inhalt.querySelector("iframe");
    if (f) { if (f.dataset.url !== blatt.url) f.src = f.dataset.url = blatt.url; return; }
    if (m.status === "laeuft") {
      const neu = neuerRahmen(blatt.url, m.name);
      neu.dataset.url = blatt.url;
      inhalt.replaceChildren(neu);
    } else inhalt.replaceChildren(platzhalter(laedt(m) ? m.status : "fehler", {modul: m}));
  }

  /* ------------------------------------------------------------ Einstellungen */
  /* Welche Zentrale angeschlossen ist und was sie kann, in Worten */
  function anlageTeil() {
    if (!stand.bahn) return el("p", {class: "sub"}, "Der Bahn-Dienst läuft nicht: welche Zentrale angeschlossen ist, ist unbekannt.");
    const z = Suite.zentrale(stand.zentrale);
    const railcom = {nein: "kein RailCom", cv: "RailCom nur zum Lesen von CVs", lok: "RailCom: meldet das Tempo der Lok",
      block: "RailCom: meldet Tempo der Lok und Belegung je Abschnitt"}[z.railcom];
    return el("ul", {class: "anlage-kann"}, [
      el("b", {}, z.name + (Suite.simulation(stand.zentrale, stand.bus.name) ? " – Simulation, es fährt nichts Echtes" : "")),
      `Fährt ${z.protokolle.map(p => Suite.PROTOKOLLE[p]).join(", ")}`,
      `Funktionen F0 bis F${z.funktion_max}` + (Suite.funktionMax(z, "mm") < z.funktion_max && z.protokolle.includes("mm")
        ? ` (bei Märklin Motorola nur bis F${Suite.funktionMax(z, "mm")})` : ""),
      z.stopp_bestaetigt ? "Bestätigt STOPP" : "Bestätigt STOPP nicht: nachsehen, ob alles steht",
      railcom, z.rueckmelder ? "Liest Rückmelder" : "Keine eigenen Rückmelder",
      z.ms2 ? "Mit MS2 und MS2 Helper Suite" : "Ohne MS2 und MS2 Helper Suite (nur an Märklin)",
    ].filter(Boolean).map(t => el("li", {}, t)));
  }

  async function einstellungen() {
    if (document.querySelector("dialog.einst")) return;
    let werte;
    try { werte = await api("GET", "api/einstellungen"); } catch (e) { return meldung(e.message, "fehler"); }
    const text = {laeuft: "✓ läuft", aus: "ausgeschaltet", fehlt: "nicht installiert", fehler: "✕ Fehler", startet: "… startet", haengt: "✕ hängt beim Start"};
    const felder = stand.module.map(m => {
      const aktiv = el("input", {type: "checkbox", role: "switch", checked: m.eingeschaltet && m.installiert, disabled: m.fest || !m.installiert});
      return {m, aktiv, dom: el("fieldset", {}, el("legend", {class: "modulzeile"}, symbol(m.zeichen), m.name),
        el("label", {class: "schalter"}, aktiv, "Eingeschaltet"),
        el("p", {class: "sub"}, text[m.status]),
        gesperrt(m.id) && el("p", {class: "hinweis"}, ms2Grund()),
        m.fehler && el("p", {class: "hinweis fehler"}, m.fehler))};
    });
    const seiten = el("div");
    const zeilen = [];
    const zeile = (s = {name: "", url: ""}) => {
      const name = el("input", {type: "text", maxlength: 40, value: s.name});
      const url = el("input", {type: "url", placeholder: "http://…", value: s.url, autocapitalize: "off", autocorrect: "off"});
      const z = {id: s.id, name, url};
      z.dom = el("fieldset", {}, el("legend", {}, "Eigene Seite"), el("label", {class: "feld"}, "Name", name), el("label", {class: "feld"}, "Adresse", url),
        el("div", {class: "knoepfe ende"}, el("button", {type: "button", class: "gefahr", onclick: () => { z.dom.remove(); zeilen.splice(zeilen.indexOf(z), 1); }}, "Entfernen")));
      zeilen.push(z);
      seiten.append(z.dom);
    };
    werte.eigene.forEach(zeile);
    const fehler = el("p", {class: "hinweis fehler", role: "alert", hidden: true});
    const sichern = async () => {
      const neu = {module: {...werte.module}, eigene: zeilen.map(z => ({...(z.id && {id: z.id}), name: z.name.value, url: z.url.value.trim()}))};
      for (const f of felder) if (!f.aktiv.disabled) neu.module[f.m.id] = {aktiv: f.aktiv.checked};
      try {
        await api("PUT", "api/einstellungen", neu, {zeit: 30000});
        d.close();
        meldung("Gespeichert.", "ok");
      } catch (e) { fehler.textContent = e.message; fehler.hidden = false; fehler.scrollIntoView({block: "nearest"}); }
    };
    const d = el("dialog", {class: "blatt einst", onclose: () => d.remove()},
      el("div", {class: "dialog-kopf"}, el("h2", {}, "Einstellungen"), el("button", {type: "button", class: "nur-icon", "aria-label": "Schließen", onclick: () => d.close()}, symbol("schliessen"))),
      el("p", {class: "sub"}, "Gilt für alle Geräte."),
      stand.einzeln && el("p", {}, el("a", {class: "knopf", href: `/${stand.einzeln}/`}, "Zurück zur Anlage")),
      el("h3", {}, "Anlage"), anlageTeil(),
      el("h3", {}, "Module"), felder.map(f => f.dom),
      el("h3", {}, "Eigene Seiten"), seiten,
      el("button", {type: "button", onclick: () => zeile()}, symbol("plus"), "Seite hinzufügen"),
      fehler,
      el("div", {class: "knoepfe ende"}, el("button", {type: "button", onclick: () => d.close()}, "Abbrechen"), el("button", {type: "button", class: "haupt", onclick: sichern}, "Speichern")),
      sicherungTeil(),
      el("h3", {}, "Hub"), el("p", {class: "sub"}, "Neu starten, nachdem ein Modul dazugekommen ist. Fahren und STOPP laufen im Bahn-Dienst weiter."),
      el("button", {type: "button", onclick: neustart}, "Hub neu starten"));
    document.body.append(d);
    d.show();                                  // nicht modal: STOPP in der Leiste bleibt erreichbar
  }

  /* Rückfrage im Blatt selbst: ein modaler Dialog würde STOPP verdecken */
  function nachfragen(nach, {text, ja, gefahr}) {
    return new Promise(fertig => {
      const antwort = wert => { frage.remove(); fertig(wert); };
      const frage = el("div", {class: "nachfrage", role: "alertdialog"}, el("p", {}, text),
        el("div", {class: "knoepfe ende"}, el("button", {type: "button", onclick: () => antwort(false)}, "Abbrechen"),
          el("button", {type: "button", class: gefahr ? "gefahr" : "haupt", onclick: () => antwort(true)}, ja)));
      nach.after(frage);
      frage.scrollIntoView({block: "nearest"});
    });
  }

  async function neustart(ereignis) {
    if (!await nachfragen(ereignis.currentTarget, {text: "Die Oberfläche ist kurz weg. Ohne Docker muss der Hub von Hand wieder gestartet werden.", ja: "Neu starten"})) return;
    try {
      await api("POST", "api/neustart", {});
      meldung("Der Hub startet neu …");
    } catch (e) { meldung(e.message, "fehler"); }
  }

  /* Eine Sicherung für alles: herunterladen; hochladen wird erst geprüft und dann nachgefragt */
  function sicherungTeil() {
    const stand_ = el("p", {class: "sub", role: "status"});
    const warnung = el("p", {class: "hinweis fehler", role: "alert", hidden: true});
    const nichtDabei = async () => {
      try {
        const f = Object.values((await api("GET", "api/sicherung/fehlt")).fehlt).map(m => `${m.name} (${m.grund})`);
        const text = f.length ? `Die Sicherung ist unvollständig. Nicht enthalten: ${f.join(", ")}.` : "";
        warnung.textContent = text;
        warnung.hidden = !text;
        return text;
      } catch (e) { warnung.textContent = "Ob alle Module in die Sicherung kommen, ist unbekannt: " + e.message; warnung.hidden = false; return warnung.textContent; }
    };
    const herunterladen = async () => {
      const vorher = await nichtDabei();
      if (vorher && !await nachfragen(stand_, {ja: "Trotzdem herunterladen", gefahr: true, text: vorher})) return;
      el("a", {href: "/api/sicherung", download: true}).click();
      const nachher = await nichtDabei();
      stand_.textContent = nachher ? "Heruntergeladen – aber unvollständig, siehe oben." : "Die Sicherung wird heruntergeladen.";
    };
    nichtDabei();
    const wahlfeld = el("input", {type: "file", accept: ".zip,application/zip", hidden: true, onchange: async () => {
      const datei = wahlfeld.files[0];
      wahlfeld.value = "";
      if (!datei) return;
      try {
        stand_.textContent = "Wird geprüft …";
        const p = await Suite.hochladen("api/sicherung", datei, a => { stand_.textContent = `Wird hochgeladen … ${Math.round(a * 100)} %`; });
        const nicht = Object.entries(p.uebersprungen || {}).map(([id, grund]) => `${modul(id)?.name || id}: ${grund}`).join("; ");
        stand_.textContent = "";
        const ja = await nachfragen(stand_, {ja: "Zurückspielen", gefahr: true,
          text: `Sicherung zurückspielen? Stand ${p.erstellt || "unbekannt"} mit ${p.fahrzeuge} Fahrzeugen. Module: ${p.module.join(", ") || "keine"}.` +
            (nicht ? ` Ausgelassen – ${nicht}.` : "") + " Der jetzige Stand wird ersetzt und vorher beiseitegelegt."});
        if (!ja) return void (stand_.textContent = "Nichts geändert.");
        stand_.textContent = "Wird zurückgespielt …";
        const r = await api("POST", "api/sicherung/wiederherstellen", {kennung: p.kennung}, {zeit: 600000});
        const aus = Object.entries(r.uebersprungen || {}).map(([id, grund]) => `${modul(id)?.name || id}: ${grund}`).join("; ");
        stand_.textContent = `Zurückgespielt. Der alte Stand liegt in ${r.vorher}.` + (aus ? ` Nicht zurückgespielt – ${aus}.` : "");
      } catch (e) { stand_.textContent = e.message; }
    }});
    return [el("h3", {}, "Sicherung"), el("p", {class: "sub"}, "Lokliste und Daten aller Module in einer ZIP-Datei."),
      el("div", {class: "knoepfe"}, el("button", {type: "button", onclick: herunterladen}, "Herunterladen"),
        el("button", {type: "button", onclick: () => wahlfeld.click()}, "Aus Datei zurückspielen")),
      wahlfeld, warnung, stand_];
  }

  /* ------------------------------------------------------------ Start */
  let ersterStand = true;
  function neuerStand(s) {
    stand = s;
    hubDa = true;
    zeichnen();
    // Bei nur einem Modul führt „/“ direkt dorthin; wer /hub/ aufruft, sucht die Einstellungen
    if (ersterStand && (stand.einzeln || location.hash === "#einstellungen")) einstellungen();
    ersterStand = false;
  }

  $("menue-knopf").append(symbol("menue"));
  $("menue-knopf").addEventListener("click", hauptMenue);
  $("layout-knopf").addEventListener("click", layoutMenue);
  $("module-knopf").addEventListener("click", modulMenue);
  addEventListener("resize", () => { zu(); zeichnen(); });
  new ResizeObserver(() => zeichnen()).observe(buehne);        // Banner und Leisten ändern die Höhe

  let wegUhr = null;
  Suite.ereignisse("api/ereignisse", (typ, daten) => { if (typ === "stand") { clearTimeout(wegUhr); wegUhr = null; neuerStand(daten); } },
    verbunden => {
      if (verbunden) { clearTimeout(wegUhr); wegUhr = null; return; }
      wegUhr ??= setTimeout(() => {
        hubDa = false;
        stand ??= {module: [], eigene: [], layouts: [], bus: {}, bahn: false, gleisspannung: null, nur_lesen: false, exklusiv: null};
        zeichnen();
      }, 2500);
    }, {name: "hub"});
})();
