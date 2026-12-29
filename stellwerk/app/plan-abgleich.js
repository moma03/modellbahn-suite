/* Stellwerk – geänderten Gleisplan in eine vorhandene Anordnung übernehmen (ohne DOM, auch unter node testbar).
 *
 * gleicheAb(alt, basis) legt die neue Topologie (Ergebnis von Topologie.importiereOmrp) unter die Anordnung des
 * Editors: Was es noch gibt – und noch dasselbe Stück ist –, behält Platz, Namen, Adressen, Schnitte und Melder.
 * Neue Knoten kommen in die Ablage, verschwundene fallen samt ihren Einträgen weg. Der Aufrufer bekommt einen
 * Bericht, was neu, entfernt und verloren ist.
 */
(function (wurzel) {
  "use strict";

  const Topo = typeof require !== "undefined" && typeof module !== "undefined" ? require("./topologie.js") : wurzel.Topologie;
  const kopie = w => JSON.parse(JSON.stringify(w));
  const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const WEICHEN = ["weiche", "dreiweg", "dkw", "ekw", "kreuzung"];
  const TYPNAME = {weiche: "Weiche", dreiweg: "Dreiwegweiche", dkw: "DKW", ekw: "EKW", kreuzung: "Kreuzung",
                   signal: "Signal", prellbock: "Prellbock", ende: "Gleisende"};
  const buchstabe = i => (i >= 26 ? buchstabe(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + i % 26);

  /** Dasselbe Stück: gleiche Art und gleiche Stückbezeichnung des Planers (eine wiederverwendete ID ist es nicht). */
  const selbes = (a, b) => !!a && !!b && a.typ === b.typ && (a.quelle?.piece ?? null) === (b.quelle?.piece ?? null);

  /** Weichen von links nach rechts auf der Platte – wie der Editor beim Import benennt. */
  const mitteX = k => { const p = Object.values(k.ports).map(q => q.at).filter(Boolean); return p.length ? p.reduce((s, q) => s + q.x, 0) / p.length : 0; };

  /** Welche Schnitte der Planer-Stand schon ohne Zutun vorschlagen würde (und der Nutzer bewusst weggelassen hat). */
  function vorschlaege(basis, schnitte, wende) {
    const fest = schnitte.concat(wende.filter(k => basis.kanten[k] && !schnitte.some(s => s.kante === k)).map(k => ({kante: k, name: "W", art: "wende"})));
    const r = Topo.vorschlagSchnitte(basis, fest);
    return r.schnitte.slice(fest.length);
  }

  /**
   * Alte Schnitte, deren Kante es nicht mehr gibt, weil neue Knoten mit zwei Anschlüssen (Signale) sie teilen:
   * dieselbe Strecke von Ende zu Ende suchen und den Schnitt auf ihr mittleres Teilstück legen.
   * Zurück: {kanten: alte → neue Kanten-ID, ids: alte → neue Anschluss-ID}.
   */
  function umzugSchnitte(z, altBasis, basis, behalten, neueKnoten) {
    const anPort = {};
    for (const e of Object.values(basis.kanten)) anPort[`${e.a.knoten}.${e.a.port}`] = anPort[`${e.b.knoten}.${e.b.port}`] = e;
    const gleichesEnde = (p, q) => p.knoten === q.knoten && p.port === q.port;
    const kette = (von, bis) => {
      const weg = [];
      let hier = von;
      for (let i = 0; i < 200; i++) {
        const e = anPort[`${hier.knoten}.${hier.port}`];
        if (!e) return null;
        weg.push({e, von: hier});
        const dort = gleichesEnde(e.a, hier) ? e.b : e.a;
        if (gleichesEnde(dort, bis)) return weg;
        const k = basis.knoten[dort.knoten], ports = Object.keys(k?.ports || {});
        if (!neueKnoten.has(dort.knoten) || ports.length !== 2) return null;
        hier = {knoten: dort.knoten, port: ports.find(p => p !== dort.port)};
      }
      return null;
    };
    const kanten = {}, ids = {};
    for (const s of z.schnitte) {
      const alt = altBasis.kanten[s.kante];
      if (!alt || basis.kanten[s.kante] || !behalten.has(alt.a.knoten) || !behalten.has(alt.b.knoten)) continue;
      const weg = kette(alt.a, alt.b);
      if (!weg || weg.length < 2) continue;
      const {e, von} = weg[Math.floor((weg.length - 1) / 2)];
      if (Object.values(kanten).includes(e.id) || z.schnitte.some(t => t.kante === e.id)) continue;
      const seiteA = gleichesEnde(e.a, von) ? "1" : "2";       // Anschluss 1 lag am Ende a der alten Kante
      kanten[s.kante] = e.id;
      ids[`S:${s.kante}:1`] = `S:${e.id}:${seiteA}`;
      ids[`S:${s.kante}:2`] = `S:${e.id}:${seiteA === "1" ? "2" : "1"}`;
    }
    return {kanten, ids};
  }

  function gleicheAb(alt, basis) {
    const z = kopie({...alt, basis: null, auswahl: null});
    const altBasis = alt.basis || {knoten: {}, kanten: {}};
    const neu = [], entfernt = [], verloren = [];
    const nameAlt = id => alt.namen?.[id] || id;

    // ---- Knoten: behalten, neu, entfernt
    const behalten = new Set();
    for (const [id, k] of Object.entries(basis.knoten)) {
      if (!altBasis.knoten[id]) neu.push(k);
      else if (selbes(altBasis.knoten[id], k)) behalten.add(id);
      else { entfernt.push(altBasis.knoten[id]); neu.push(k); }       // gleiche ID, anderes Stück
    }
    for (const [id, k] of Object.entries(altBasis.knoten)) if (!basis.knoten[id]) entfernt.push(k);

    // ---- Kanten: bestehen noch, wenn beide Enden dasselbe Stück sind
    const gewandert = new Set();                      // Kanten, auf die ein Schnitt umgezogen ist
    const kanteBleibt = id => { const e = basis.kanten[id]; return !!e && (gewandert.has(id) || (altBasis.kanten[id] && behalten.has(e.a.knoten) && behalten.has(e.b.knoten))); };
    const idBleibt = id => {
      const m = /^S:(.+):[12]$/.exec(id);
      return m ? kanteBleibt(m[1]) && z.schnitte.some(s => s.kante === m[1]) : behalten.has(id);
    };
    const kantenText = id => {
      const e = altBasis.kanten[id];
      return e ? `${nameAlt(e.a.knoten)} ↔ ${nameAlt(e.b.knoten)}` : id;
    };

    // ---- Schnitte, deren Verbindung neue Knoten (etwa Signale) geteilt haben, ziehen auf ein Teilstück um.
    // Mit ihnen ziehen die beiden Streckenanschlüsse um – Platz, Form, Drehung und Name bleiben.
    const umzug = umzugSchnitte(z, altBasis, basis, behalten, new Set(neu.map(k => k.id)));
    for (const s of z.schnitte) if (umzug.kanten[s.kante]) { s.kante = umzug.kanten[s.kante]; gewandert.add(s.kante); }
    z.wende = (z.wende || []).map(k => umzug.kanten[k] || k);
    const neueId = id => { const [kopf, ...rest] = id.split("|"); return [umzug.ids[kopf] || kopf, ...rest].join("|"); };
    for (const f of ["platz", "ablage", "wahlKachel", "signaltyp", "namen", "protokolle", "belegungen", "verhalten", "drehung", "melder"]) {
      if (z[f]) z[f] = Object.fromEntries(Object.entries(z[f]).map(([k, v]) => [f === "melder" ? k.slice(0, 2) + neueId(k.slice(2)) : neueId(k), v]));
    }
    for (const f of ["umgepolt", "gedreht", "getauscht"]) z[f] = (z[f] || []).map(neueId);

    // ---- Melder zuerst, damit der Bericht die alten Namen kennt
    const melder = {};
    for (const [teil, kanaele] of Object.entries(z.melder || {})) {
      const ref = teil.slice(2), ok = teil.startsWith("k:") ? kanteBleibt(ref) : behalten.has(ref);
      if (ok) melder[teil] = kanaele;
      else verloren.push(`Gleismelder ${kanaele.map(k => k.split("/")[0].replace(/:/g, "").slice(-4) + "/" + k.split("/")[1]).join(", ")} ` +
                         `an ${teil.startsWith("k:") ? "Gleis " + kantenText(ref) : (TYPNAME[altBasis.knoten[ref]?.typ] || "Knoten") + " " + nameAlt(ref)} ` +
                         `– dieses Gleis gibt es im neuen Plan nicht mehr`);
    }
    z.melder = melder;

    // ---- Schnitte
    const schnitteVorher = z.schnitte.length;
    z.schnitte = z.schnitte.filter(s => kanteBleibt(s.kante));
    z.wende = (z.wende || []).filter(kanteBleibt);
    const ignoriert = new Set(Object.keys(altBasis.knoten).length ? vorschlaege(altBasis, alt.schnitte || [], alt.wende || []).map(s => s.kante) : []);
    const namenS = new Set(z.schnitte.map(s => s.name));
    const neueSchnitte = [];
    if (Object.keys(basis.knoten).length) {
      for (const s of vorschlaege(basis, z.schnitte, z.wende)) {
        if (ignoriert.has(s.kante)) continue;
        let n = z.schnitte.length + neueSchnitte.length + 1, name = `S${n}`;
        while (namenS.has(name)) name = `S${++n}`;
        namenS.add(name);
        neueSchnitte.push({...s, name});
      }
    }
    z.schnitte.push(...neueSchnitte);
    const verlorenSchnitte = schnitteVorher - (z.schnitte.length - neueSchnitte.length);
    if (verlorenSchnitte > 0) verloren.push(`${verlorenSchnitte} Schnitt${verlorenSchnitte === 1 ? "" : "e"} – die Verbindung gibt es nicht mehr`);

    // ---- Maps und Listen nach Knoten-ID / Kanten-ID
    const nurKnoten = obj => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => idBleibt(k.split("|")[0])));
    for (const f of ["platz", "ablage", "wahlKachel", "signaltyp", "namen", "protokolle", "belegungen", "verhalten", "drehung"]) z[f] = nurKnoten(z[f]);
    for (const f of ["umgepolt", "gedreht", "getauscht"]) z[f] = (z[f] || []).filter(idBleibt);
    for (const f of ["wegpunkte", "fixiert"]) z[f] = Object.fromEntries(Object.entries(z[f] || {}).filter(([k]) => kanteBleibt(k)));
    z.ohneFreimeldung = (z.ohneFreimeldung || []).filter(kanteBleibt);
    z.obenLiegt = Object.fromEntries(Object.entries(z.obenLiegt || {}).filter(([, kante]) => kanteBleibt(kante)));

    // Plätze verschwundener Knoten sind weg – im Bericht, wenn sie schon auf dem Tisch lagen
    for (const k of entfernt) if (alt.platz?.[k.id]) verloren.push(`${TYPNAME[k.typ] || "Knoten"} ${nameAlt(k.id)} lag auf dem Tisch und ist im neuen Plan nicht mehr da`);

    // ---- Adressen: vom Nutzer geänderte bleiben, die nie angefassten folgen dem neuen Plan
    const adressen = {};
    for (const k of Object.values(basis.knoten)) {
      const ak = altBasis.knoten[k.id];
      if (behalten.has(k.id) && alt.adressen?.[k.id] && !gleich(alt.adressen[k.id], ak.adressen)) adressen[k.id] = alt.adressen[k.id].slice();
      else adressen[k.id] = k.adressen.slice();
    }
    z.adressen = adressen;

    // ---- Namen: bestehende bleiben, neue Knoten bekommen freie
    const vergeben = new Set([...Object.values(z.namen), ...Object.values(z.zieltasten || {}).map(t => t.name)]);
    const vergeb = (liste, name) => {
      for (const k of liste.sort((a, b) => mitteX(a) - mitteX(b))) {
        if (z.namen[k.id]) continue;
        let i = 0, n;
        do n = name(i++); while (vergeben.has(n));
        vergeben.add(n);
        z.namen[k.id] = n;
      }
    };
    vergeb(neu.filter(k => WEICHEN.includes(k.typ)), i => String(i + 1));
    vergeb(neu.filter(k => k.typ === "signal"), buchstabe);
    vergeb(neu.filter(k => k.typ === "prellbock" || k.typ === "ende"), i => `Z${i + 1}`);

    // ---- Name des Plans: folgt dem Planer, solange der Nutzer ihn nicht geändert hat
    if (!alt.name || alt.name === (altBasis.name || "Spurplan")) z.name = basis.name || alt.name || "Spurplan";
    z.basis = basis;

    const platziert = Object.keys(z.platz).length;           // nur Behaltenes ist noch drin
    return {zustand: z, bericht: {neu: neu.map(k => ({id: k.id, typ: k.typ, name: z.namen[k.id] || k.id})),
                                  entfernt: entfernt.map(k => ({id: k.id, typ: k.typ, name: nameAlt(k.id)})),
                                  behalten: platziert, verloren, neueSchnitte: neueSchnitte.map(s => s.name)}};
  }

  const PlanAbgleich = {gleicheAb};
  if (typeof module !== "undefined" && module.exports) module.exports = PlanAbgleich;
  else wurzel.PlanAbgleich = PlanAbgleich;
})(typeof globalThis !== "undefined" ? globalThis : this);
