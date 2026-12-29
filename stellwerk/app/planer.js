/* Stellwerk – Planer-Dateien des OpenModelRailwayPlanner lesen (ohne DOM, auch unter node testbar).
 *
 *  leseOmrp          .omrp (Zip mit layout.json) oder blankes layout.json → Layout-Objekt
 *  schreibeAdressen  .omrp + {uid: [Adressen]} → .omrp mit geänderten Adressen (übrige Zip-Einträge unverändert)
 *  layoutZuTopologie Layout → Topologie im Format „omrp-topology“ (schema/topology.schema.json
 *                    im Planer-Repo): Weichen, Kreuzungen und Gleisenden werden Knoten, das
 *                    einfache Gleis dazwischen wird zur Kante, Signale stehen auf ihrer Kante.
 *
 * Die Geometrie folgt dem Planer (src/core/geometry): Winkel in Grad, im Uhrzeigersinn,
 * y nach unten; der Ursprungsanschluss eines Stücks liegt bei (0,0) und zeigt nach 180°.
 */
(function (wurzel) {
  "use strict";

  const RAD = Math.PI / 180;
  const norm = w => ((w % 360) + 360) % 360;

  // ================================================================ Zip
  /** Zip-Datei? (Kopf „PK\x03\x04“) */
  const istZip = b => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

  /** Einträge aus dem zentralen Verzeichnis: Name → {methode, groesse, offset}. */
  function zipVerzeichnis(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let ende = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { ende = i; break; }
    }
    if (ende < 0) throw new Error("kaputte Zip-Datei (kein Verzeichnisende)");
    const anzahl = v.getUint16(ende + 10, true);
    let p = v.getUint32(ende + 16, true);
    const eintraege = {};
    for (let n = 0; n < anzahl; n++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error("kaputte Zip-Datei (Verzeichnis)");
      const methode = v.getUint16(p + 10, true), groesse = v.getUint32(p + 20, true);
      const nameLaenge = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), kommentar = v.getUint16(p + 32, true);
      const kopf = v.getUint32(p + 42, true);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLaenge));
      const lokalName = v.getUint16(kopf + 26, true), lokalExtra = v.getUint16(kopf + 28, true);
      eintraege[name] = {methode, groesse, start: kopf + 30 + lokalName + lokalExtra};
      p += 46 + nameLaenge + extra + kommentar;
    }
    return eintraege;
  }

  /** Rohes Deflate entpacken – im Browser mit DecompressionStream, unter node mit zlib. */
  async function inflateRaw(daten) {
    if (typeof DecompressionStream !== "undefined") {
      const strom = new Blob([daten]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(strom).arrayBuffer());
    }
    return new Uint8Array(require("node:zlib").inflateRawSync(daten));
  }

  /** .omrp oder layout.json (Bytes) → geparstes JSON. */
  async function leseOmrp(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!istZip(b)) return JSON.parse(new TextDecoder().decode(b));
    const e = zipVerzeichnis(b)["layout.json"];
    if (!e) throw new Error("keine Planer-Datei: layout.json fehlt im Archiv");
    const roh = b.subarray(e.start, e.start + e.groesse);
    if (e.methode !== 0 && e.methode !== 8) throw new Error(`Zip-Kompression ${e.methode} wird nicht unterstützt`);
    return JSON.parse(new TextDecoder().decode(e.methode === 8 ? await inflateRaw(roh) : roh));
  }

  // ================================================================ Schreiben
  const crcTabelle = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = crcTabelle[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /** Alle Einträge des zentralen Verzeichnisses in Reihenfolge, mit den rohen (komprimierten) Daten. */
  function zipEintraege(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let ende = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { ende = i; break; }
    }
    if (ende < 0) throw new Error("kaputte Zip-Datei (kein Verzeichnisende)");
    const anzahl = v.getUint16(ende + 10, true);
    let p = v.getUint32(ende + 16, true);
    const liste = [];
    for (let n = 0; n < anzahl; n++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error("kaputte Zip-Datei (Verzeichnis)");
      const nameLaenge = v.getUint16(p + 28, true), extra = v.getUint16(p + 30, true), kommentar = v.getUint16(p + 32, true);
      const kopf = v.getUint32(p + 42, true), csize = v.getUint32(p + 20, true);
      const lokalName = v.getUint16(kopf + 26, true), lokalExtra = v.getUint16(kopf + 28, true);
      const start = kopf + 30 + lokalName + lokalExtra;
      liste.push({name: b.slice(p + 46, p + 46 + nameLaenge), methode: v.getUint16(p + 10, true), zeit: v.getUint16(p + 12, true),
                  datum: v.getUint16(p + 14, true), crc: v.getUint32(p + 16, true), usize: v.getUint32(p + 24, true),
                  roh: b.subarray(start, start + csize)});
      p += 46 + nameLaenge + extra + kommentar;
    }
    return liste;
  }

  /** Einträge {name (Bytes), methode, zeit, datum, crc, usize, roh} → Zip-Bytes (Größen im Kopf, ohne Datenbeschreiber). */
  function zipSchreiben(eintraege) {
    const teile = [], zentral = [];
    let offset = 0;
    for (const e of eintraege) {
      const lokal = new Uint8Array(30 + e.name.length), v = new DataView(lokal.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, e.methode, true);
      v.setUint16(10, e.zeit, true); v.setUint16(12, e.datum, true); v.setUint32(14, e.crc, true);
      v.setUint32(18, e.roh.length, true); v.setUint32(22, e.usize, true); v.setUint16(26, e.name.length, true);
      lokal.set(e.name, 30);
      const z = new Uint8Array(46 + e.name.length), w = new DataView(z.buffer);
      w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true);
      w.setUint16(10, e.methode, true); w.setUint16(12, e.zeit, true); w.setUint16(14, e.datum, true); w.setUint32(16, e.crc, true);
      w.setUint32(20, e.roh.length, true); w.setUint32(24, e.usize, true); w.setUint16(28, e.name.length, true);
      w.setUint32(42, offset, true);
      z.set(e.name, 46);
      zentral.push(z);
      teile.push(lokal, e.roh);
      offset += lokal.length + e.roh.length;
    }
    const groesse = zentral.reduce((s, z) => s + z.length, 0);
    const ende = new Uint8Array(22), v = new DataView(ende.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, eintraege.length, true); v.setUint16(10, eintraege.length, true);
    v.setUint32(12, groesse, true); v.setUint32(16, offset, true);
    const aus = new Uint8Array(offset + groesse + 22);
    let p = 0;
    for (const t of [...teile, ...zentral, ende]) { aus.set(t, p); p += t.length; }
    return aus;
  }

  const istAdresse = n => Number.isInteger(n) && n > 0;

  /** Adressen ins Layout schreiben (nur bekannte uids, nur positive ganze Zahlen). Gibt die Zahl geänderter Felder zurück. */
  function setzeAdressen(layout, adressen) {
    let geaendert = 0;
    const alt = (Number(layout.formatVersion) || 1) < 2;
    const gleich = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    for (const s of layout.pieces || []) {
      const liste = adressen[s.uid];
      if (!Array.isArray(liste) || !istAdresse(liste[0])) continue;      // Dreiwegweiche: nur die erste
      if (s.address !== liste[0]) { s.address = liste[0]; geaendert++; }
    }
    for (const a of layout.accessories || []) {
      const liste = adressen[a.uid];
      if (!Array.isArray(liste) || !liste.length || !liste.every(istAdresse)) continue;
      if (!Array.isArray(a.addresses) || !gleich(a.addresses, liste)) { a.addresses = liste.slice(); geaendert++; }
      // Format 1 kannte am Signal nur eine Adresse: Die Migration des Planers liest dann „address“, nicht „addresses“
      if (alt && a.address !== liste[0]) { a.address = liste[0]; geaendert++; }
    }
    return geaendert;
  }

  /** Text wie der Planer ihn schreibt (2 Einrückungen, Zeilenende am Schluss), sonst so wie das Original. */
  const layoutText = (layout, vorlage) =>
    JSON.stringify(layout, null, /^\{\r?\n {2}"/.test(vorlage) ? 2 : /^\{\r?\n\t"/.test(vorlage) ? "\t" : undefined) + (/\n$/.test(vorlage) ? "\n" : "");

  /**
   * Adressen {uid: [Zahlen]} in eine .omrp (oder ein blankes layout.json) schreiben. Alle anderen Zip-Einträge
   * bleiben Byte für Byte erhalten. Ändert sich nichts, kommt dasselbe Objekt (`bytes`) zurück.
   */
  async function schreibeAdressen(bytes, adressen) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!istZip(b)) {
      const text = new TextDecoder().decode(b), layout = JSON.parse(text);
      return setzeAdressen(layout, adressen) ? new TextEncoder().encode(layoutText(layout, text)) : b;
    }
    const eintraege = zipEintraege(b);
    const i = eintraege.findIndex(e => new TextDecoder().decode(e.name) === "layout.json");
    if (i < 0) throw new Error("keine Planer-Datei: layout.json fehlt im Archiv");
    const e = eintraege[i];
    if (e.methode !== 0 && e.methode !== 8) throw new Error(`Zip-Kompression ${e.methode} wird nicht unterstützt`);
    const text = new TextDecoder().decode(e.methode === 8 ? await inflateRaw(e.roh) : e.roh), layout = JSON.parse(text);
    if (!setzeAdressen(layout, adressen)) return b;
    const neu = new TextEncoder().encode(layoutText(layout, text));
    eintraege[i] = {...e, methode: 0, crc: crc32(neu), usize: neu.length, roh: neu};
    return zipSchreiben(eintraege);
  }

  // ================================================================ Geometrie
  const dreh = (x, y, w) => ({x: x * Math.cos(w * RAD) - y * Math.sin(w * RAD), y: x * Math.sin(w * RAD) + y * Math.cos(w * RAD)});
  const setze = (rahmen, lokal) => { const p = dreh(lokal.x, lokal.y, rahmen.angle); return {x: rahmen.x + p.x, y: rahmen.y + p.y, angle: rahmen.angle + lokal.angle}; };
  const istBogen = s => "arc" in s;
  const segLaenge = s => istBogen(s) ? s.arc.radius * Math.abs(s.arc.sweep) * RAD : s.line;
  const pfadLaenge = segs => segs.reduce((s, x) => s + segLaenge(x), 0);
  const umgekehrt = segs => segs.map(s => istBogen(s) ? {arc: {radius: s.arc.radius, sweep: -s.arc.sweep}} : s).reverse();

  function weiter(start, s) {
    if (!istBogen(s)) {
      return {x: start.x + Math.cos(start.angle * RAD) * s.line, y: start.y + Math.sin(start.angle * RAD) * s.line, angle: start.angle};
    }
    const seite = s.arc.sweep >= 0 ? 90 : -90;
    const cx = start.x + Math.cos((start.angle + seite) * RAD) * s.arc.radius;
    const cy = start.y + Math.sin((start.angle + seite) * RAD) * s.arc.radius;
    const p = dreh(start.x - cx, start.y - cy, s.arc.sweep);
    return {x: cx + p.x, y: cy + p.y, angle: start.angle + s.arc.sweep};
  }
  const pfadEnde = (start, segs) => segs.reduce(weiter, start);
  const eintritt = port => ({x: port.x, y: port.y, angle: port.angle + 180});

  /** Anschlüsse eines Stücks in seinem eigenen Rahmen (wie derivePorts im Planer). */
  function lokaleAnschluesse(def) {
    const ports = {[def.origin]: {x: 0, y: 0, angle: 180}};
    for (const p of def.paths) if (p.at && !ports[p.from]) ports[p.from] = p.at;
    for (let weiterSuchen = true; weiterSuchen;) {
      weiterSuchen = false;
      for (const p of def.paths) {
        const von = ports[p.from], nach = ports[p.to];
        if (von && !nach) { const e = pfadEnde(eintritt(von), p.segments); ports[p.to] = {...e, angle: norm(e.angle)}; weiterSuchen = true; }
        else if (nach && !von) { const e = pfadEnde(eintritt(nach), umgekehrt(p.segments)); ports[p.from] = {...e, angle: norm(e.angle)}; weiterSuchen = true; }
      }
    }
    return ports;
  }

  /** Länge eines gebogenen Flexgleises: kubische Bézierkurve wie im Planer, abgetastet. */
  function flexLaenge(f) {
    const sehne = Math.hypot(f.to.x, f.to.y);
    const p1 = {x: (f.bowFrom ?? 0.35) * sehne, y: 0};
    const p2 = {x: f.to.x - Math.cos(f.to.angle * RAD) * (f.bowTo ?? 0.35) * sehne,
                y: f.to.y - Math.sin(f.to.angle * RAD) * (f.bowTo ?? 0.35) * sehne};
    let l = 0, vor = {x: 0, y: 0};
    for (let i = 1; i <= 48; i++) {
      const t = i / 48, u = 1 - t;
      const p = {x: 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * f.to.x,
                 y: 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * f.to.y};
      l += Math.hypot(p.x - vor.x, p.y - vor.y);
      vor = p;
    }
    return l;
  }

  // ================================================================ Layout → Topologie
  const SYSTEM = {"maerklin-c": "ac-3-rail", "maerklin-k": "ac-3-rail", "maerklin-m": "ac-3-rail"};

  function layoutZuTopologie(layout) {
    if (!layout || !Array.isArray(layout.pieces) || !layout.definitions) {
      throw new Error("keine Planer-Datei (pieces/definitions fehlen)");
    }
    const hinweise = [];
    const stuecke = {};                 // uid → {uid, def, platz, zustand, adresse, ports (Welt), pfade, art}
    for (const p of layout.pieces) {
      const def = layout.definitions[p.def];
      if (!def) { hinweise.push(`Stück ${p.uid}: Definition ${p.def} fehlt in der Datei`); continue; }
      let lokal = lokaleAnschluesse(def), pfade = def.paths.map(x => ({von: x.from, nach: x.to, zustand: x.state ?? null,
        laenge: pfadLaenge(x.segments), winkel: x.segments.reduce((s, g) => s + (istBogen(g) ? g.arc.sweep : 0), 0)}));
      if (p.flex && def.paths.length === 1) {
        const pf = def.paths[0];
        lokal = {[pf.from]: {x: 0, y: 0, angle: 180}, [pf.to]: {x: p.flex.to.x, y: p.flex.to.y, angle: p.flex.to.angle}};
        pfade = [{von: pf.from, nach: pf.to, zustand: null, laenge: flexLaenge(p.flex), winkel: p.flex.to.angle}];
      }
      const rahmen = {x: p.placement.x, y: p.placement.y, angle: p.placement.angle};
      const ports = {};
      for (const [n, lp] of Object.entries(lokal)) { const w = setze(rahmen, lp); ports[n] = {x: w.x, y: w.y, angle: norm(w.angle)}; }
      const namen = Object.keys(ports);
      let art;
      if (def.kind === "end" || def.feature === "buffer") art = "prellbock";
      else if (def.states && def.states.length >= 2) art = def.kind === "slip" ? "slip" : "turnout";
      else if (namen.length > 2 || def.kind === "crossing") art = "crossing";
      else art = "gleis";
      stuecke[p.uid] = {uid: p.uid, def, zustand: p.state ?? null, adresse: p.address ?? null, ports, pfade, art};
    }

    const verbunden = {};               // "uid:port" → {piece, port}
    for (const c of layout.connections || []) {
      if (!stuecke[c.a.piece] || !stuecke[c.b.piece]) continue;
      verbunden[`${c.a.piece}:${c.a.port}`] = c.b;
      verbunden[`${c.b.piece}:${c.b.port}`] = c.a;
    }
    // Stöße, die im Plan aneinanderliegen, aber nicht verbunden wurden, gelten als verbunden
    const frei = [];
    for (const s of Object.values(stuecke)) {
      for (const [n, p] of Object.entries(s.ports)) {
        if (verbunden[`${s.uid}:${n}`] || (s.art === "prellbock" && n !== s.def.origin)) continue;
        frei.push({piece: s.uid, port: n, p});
      }
    }
    let gefunden = 0;
    for (const a of frei) {
      if (verbunden[`${a.piece}:${a.port}`]) continue;
      const b = frei.find(q => q !== a && !verbunden[`${q.piece}:${q.port}`] && q.piece !== a.piece &&
        Math.hypot(q.p.x - a.p.x, q.p.y - a.p.y) < 0.5 && Math.abs(norm(q.p.angle - a.p.angle) - 180) < 1);
      if (!b) continue;
      verbunden[`${a.piece}:${a.port}`] = {piece: b.piece, port: b.port};
      verbunden[`${b.piece}:${b.port}`] = {piece: a.piece, port: a.port};
      gefunden++;
    }
    if (gefunden) hinweise.push(`${gefunden} Stoß${gefunden === 1 ? "" : "e"} ohne Verbindung im Plan – als verbunden gelesen`);

    // ---- Knoten
    const knoten = [], knotenPort = {};  // "uid:port" → {node, port} für Ports, an denen eine Kante endet
    const pose = p => ({x: runde(p.x), y: runde(p.y), angle: runde(norm(p.angle))});
    const name = d => (d.name && (d.name.de || d.name.en)) || d.article || d.id;
    for (const s of Object.values(stuecke)) {
      if (s.art === "gleis") continue;
      if (s.art === "prellbock") {
        const namen = Object.keys(s.ports);
        const port = namen.find(n => verbunden[`${s.uid}:${n}`]) || s.def.origin;
        knoten.push({type: "end", id: s.uid, end: "buffer", piece: s.def.id, ports: [{name: port, at: pose(s.ports[port])}]});
        knotenPort[`${s.uid}:${port}`] = {node: s.uid, port};
        continue;
      }
      const n = {type: s.art, id: s.uid, piece: s.def.id, article: s.def.article, name: name(s.def),
                 ports: Object.entries(s.ports).map(([pn, p]) => ({name: pn, at: pose(p)})),
                 routes: s.pfade.map(r => ({from: r.von, to: r.nach, state: s.art === "crossing" ? null : r.zustand,
                                            lengthMm: runde(r.laenge), turnDeg: runde(r.winkel)}))};
      if (s.art !== "crossing") {
        n.states = s.def.states.slice();
        n.defaultState = s.def.defaultState || s.def.states[0];
        n.addresses = s.adresse ? [s.adresse] : [];
      }
      knoten.push(n);
      for (const pn of Object.keys(s.ports)) knotenPort[`${s.uid}:${pn}`] = {node: s.uid, port: pn};
    }

    // ---- Kanten: von jedem Knotenport aus durch das einfache Gleis laufen
    const kanten = {}, merkmale = [], abschnitte = {};   // Kanten-ID → [{uid, ab, laenge, vorwaerts}]
    let offeneEnden = 0;
    const offenesEnde = (uid, port) => {
      const id = `offen-${uid}-${port}`;
      if (!knotenPort[`${uid}:${port}#offen`]) {
        knoten.push({type: "end", id, end: "open", piece: null, ports: [{name: "a", at: pose(gegen(stuecke[uid].ports[port]))}]});
        knotenPort[`${uid}:${port}#offen`] = {node: id, port: "a"};
        offeneEnden++;
      }
      return knotenPort[`${uid}:${port}#offen`];
    };
    const gegen = p => ({x: p.x, y: p.y, angle: p.angle + 180});

    for (const [schluessel, start] of Object.entries(knotenPort)) {
      if (schluessel.includes("#")) continue;
      const [uid0, port0] = schluessel.split(":");
      let nach = verbunden[`${uid0}:${port0}`];
      const glieder = [];
      let laenge = 0, ende = null;
      if (!nach) ende = offenesEnde(uid0, port0);
      for (let schritt = 0; !ende && schritt < 100000; schritt++) {
        const ziel = knotenPort[`${nach.piece}:${nach.port}`];
        if (ziel) { ende = ziel; break; }
        const s = stuecke[nach.piece];
        const pfad = s.pfade.find(r => r.von === nach.port || r.nach === nach.port);
        if (!pfad) { ende = offenesEnde(nach.piece, nach.port); break; }
        const vorwaerts = pfad.von === nach.port;
        const raus = vorwaerts ? pfad.nach : pfad.von;
        glieder.push({uid: s.uid, ab: laenge, laenge: pfad.laenge, vorwaerts});
        laenge += pfad.laenge;
        const naechstes = verbunden[`${s.uid}:${raus}`];
        if (!naechstes) { ende = offenesEnde(s.uid, raus); break; }
        nach = naechstes;
      }
      if (!ende) continue;
      const a = `${start.node}.${start.port}`, b = `${ende.node}.${ende.port}`;
      const id = [a, b].sort().join("~");
      if (kanten[id]) continue;
      const umdrehen = a > b;
      kanten[id] = {id, from: umdrehen ? ende : start, to: umdrehen ? start : ende, lengthMm: runde(laenge),
                    pieces: (umdrehen ? glieder.slice().reverse() : glieder).map(x => x.uid)};
      abschnitte[id] = umdrehen
        ? glieder.map(x => ({...x, ab: laenge - x.ab - x.laenge, vorwaerts: !x.vorwaerts})).reverse()
        : glieder;
    }

    // ---- Merkmale (Kontaktgleise …) und Signale auf ihren Kanten
    const ortAuf = uid => {
      for (const [id, liste] of Object.entries(abschnitte)) {
        const x = liste.find(q => q.uid === uid);
        if (x) return {kante: id, ...x};
      }
      return null;
    };
    for (const s of Object.values(stuecke)) {
      const art = s.def.feature;
      if (s.art !== "gleis" || !["contact", "switch", "uncouple"].includes(art)) continue;
      const o = ortAuf(s.uid);
      if (!o) continue;
      merkmale.push({id: s.uid, kind: art, piece: s.def.id, article: s.def.article, addresses: s.adresse ? [s.adresse] : [],
                     location: {edge: o.kante, fromMm: runde(o.ab), toMm: runde(o.ab + o.laenge)}});
    }

    const signale = [];
    for (const a of layout.accessories || []) {
      const def = (layout.signalDefinitions || {})[a.def];
      if (!def) continue;                     // Fahrleitungsmasten u. Ä.
      const adressen = Array.isArray(a.addresses) ? a.addresses.slice() : typeof a.address === "number" ? [a.address] : [];
      const sig = {id: a.uid, signal: a.def, name: name(def), kind: def.kind, form: def.form,
                   aspects: (def.aspects || []).map(x => x.id), addresses: adressen, location: null};
      const s = a.piece ? stuecke[a.piece] : null;
      const facing = a.facing !== false;
      if (s?.art === "gleis") {
        const o = ortAuf(s.uid);
        if (o) {
          // atMm zählt ab dem Ursprungsanschluss; facing = gilt für Züge vom Ursprung weg
          const langUrsprung = Math.min(Math.max(a.atMm || 0, 0), o.laenge);
          const ursprungZuerst = o.vorwaerts === (s.pfade[0].von === s.def.origin);
          const at = o.ab + (ursprungZuerst ? langUrsprung : o.laenge - langUrsprung);
          sig.location = {edge: o.kante, atMm: runde(at), direction: facing === ursprungZuerst ? "forward" : "backward",
                          side: a.side === "left" ? "left" : "right"};
        }
      } else if (s) {
        // Signal auf einer Weiche: an die Kante vor dem Ursprungsanschluss bzw. hinter dem Fahrweg
        const pfad = s.pfade.find(r => r.von === s.def.origin && (r.zustand === null || r.zustand === s.zustand)) || s.pfade[0];
        const vorne = (a.atMm || 0) <= pfad.laenge / 2;
        const port = vorne ? pfad.von : pfad.nach;
        const e = Object.values(kanten).find(k => (k.from.node === s.uid && k.from.port === port) || (k.to.node === s.uid && k.to.port === port));
        if (e) {
          const amAnfang = e.from.node === s.uid && e.from.port === port;
          // facing: vom Ursprung weg = am Ursprungsende zum Knoten hin, am anderen Ende vom Knoten weg
          const zumKnoten = vorne ? facing : !facing;
          sig.location = {edge: e.id, atMm: amAnfang ? 0 : e.lengthMm, direction: (zumKnoten !== amAnfang) ? "forward" : "backward",
                          side: a.side === "left" ? "left" : "right"};
        }
      }
      signale.push(sig);
    }

    const systeme = [...new Set(Object.values(stuecke).map(s => s.def.system).filter(Boolean))]
      .map(id => ({id, currentSystem: SYSTEM[id] ?? null}));
    if (offeneEnden) hinweise.push(`${offeneEnden} offene${offeneEnden === 1 ? "s" : ""} Gleisende${offeneEnden === 1 ? "" : "n"} im Plan`);
    const nurGleis = Object.values(stuecke).filter(s => s.art === "gleis" && !Object.values(abschnitte).some(l => l.some(x => x.uid === s.uid)));
    if (nurGleis.length) hinweise.push(`${nurGleis.length} Gleisstücke in einem Kreis ohne Weiche fehlen`);

    return {format: "omrp-topology", formatVersion: 1, generator: "Stellwerk (aus einer .omrp-Datei)",
            name: layout.name ?? null, systems: systeme, nodes: knoten, edges: Object.values(kanten),
            signals: signale, features: merkmale, hinweise};
  }

  const runde = v => Math.round(v * 100) / 100;

  /** Was immer geöffnet wurde: .omrp, layout.json oder ein Topologie-Export → Topologie. */
  async function alsTopologie(bytes) {
    const daten = await leseOmrp(bytes);
    if (daten?.format === "omrp-topology") return daten;
    if (daten?.pieces && daten?.definitions) return layoutZuTopologie(daten);
    throw new Error("weder Planer-Datei (.omrp) noch Topologie-Export");
  }

  const Planer = {leseOmrp, schreibeAdressen, layoutZuTopologie, alsTopologie, lokaleAnschluesse};
  if (typeof module !== "undefined" && module.exports) module.exports = Planer;
  else wurzel.Planer = Planer;
})(typeof globalThis !== "undefined" ? globalThis : this);
