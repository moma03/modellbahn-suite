/* Stellwerk – Gleismelder anlernen, ohne DOM (auch unter node testbar: app/test/anlernen.test.js).
 *
 * Die Gleismelder hängen an den Gleisabschnitten der Topologie, bevor sie aufs Raster kommen:
 * Z.melder = {"k:<Kante>" | "n:<Knoten>": ["BLE-ADRESSE/Kanal", …]}. Teile mit demselben Kanal liegen an derselben
 * Melderschiene. topologie.js gibt das als `gleisabschnitte` an den Stelltisch weiter; welche Felder dazu gehören,
 * ergibt sich dort aus der Kante jedes Feldes – ein neu verlegter Weg ändert an der Zuordnung nichts.
 * Kein Taster am Melder (unter dem Gleis erreicht ihn niemand): Man wählt Gleis oder Weiche und belegt sie – Wagen
 * hinein oder Melderschiene zur Gegenschiene brücken. Der Kanal, der dann BELEGT meldet, gehört dazu. Zählt nur
 * frei → belegt; melden in `fenster` ms mehrere Kanäle, fragt der Editor noch einmal.
 *
 *  erzeuge()   Melderzustand wie vom Server (stand, melder, melderstatus) und das Warten auf den Kanal
 *  zuordnen()  Ergebnis in Z.melder eintragen – oder fragen, wenn der Kanal schon an anderen Teilen hängt
 */
"use strict";

const Anlernen = (() => {
  const UHR = {setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t)};
  // Kennungen sind Text; nur BLE-Adressen werden vereinheitlicht (Rückmelder der Zentrale: rbus:1, can:7:2 …)
  const kennung = a => /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(a) ? String(a).toUpperCase() : String(a);
  const schluessel = (adresse, kanal) => `${kennung(adresse)}/${kanal}`;

  /**
   * bescheid({art: "gefunden", kanal, ziel}) – genau ein Kanal hat belegt gemeldet, das Warten ist vorbei;
   * bescheid({art: "mehrdeutig", kanaele, ziel}) – mehrere zugleich, es wird weiter gewartet;
   * geaendert() – der Melderzustand hat sich geändert (Anzeige auffrischen).
   */
  function erzeuge({uhr = UHR, fenster = 400, bescheid = () => {}, geaendert = () => {}} = {}) {
    const melder = new Map();       // Adresse → {adresse, online, kanaele, belegt: [true|false|null], rssi, …}
    let warten = null;              // {ziel, gesammelt: Set, timer}

    function knoten(adresse) {
      const a = kennung(adresse);
      if (!melder.has(a)) melder.set(a, {adresse: a, online: false, kanaele: 0, belegt: [], rssi: null, neustarts: 0, gleisspannung: null});
      return melder.get(a);
    }

    /** Ganzer Stand vom Server: ersetzt alles, was bekannt war – nichts davon zählt als Anlernen. */
    function stand(liste) {
      melder.clear();
      for (const n of liste || []) Object.assign(knoten(n.adresse), n, {adresse: knoten(n.adresse).adresse, belegt: [...(n.belegt || [])]});
      geaendert();
    }

    function status(m) {
      const n = knoten(m.adresse);
      for (const k of ["online", "rssi", "neustarts", "gleisspannung", "grund"]) if (k in m) n[k] = m[k];
      if (Number.isInteger(m.kanaele)) n.kanaele = Math.max(n.kanaele, m.kanaele);
      geaendert();
    }

    /** Ein Kanal meldet sich: {adresse, kanal, belegt}. */
    function meldung(m) {
      const n = knoten(m.adresse), i = m.kanal - 1;
      if (!(i >= 0 && i < 8)) return;                 // Gleismelder haben bis 4, R-Bus und CAN bis 8 Eingänge
      const vorher = n.belegt[i] ?? null, jetzt = typeof m.belegt === "boolean" ? m.belegt : null;
      while (n.belegt.length <= i) n.belegt.push(null);
      n.belegt[i] = jetzt;
      n.kanaele = Math.max(n.kanaele, m.kanal);
      if (jetzt !== null) n.online = true;
      if (warten && vorher === false && jetzt === true) sammle(schluessel(n.adresse, m.kanal));
      geaendert();
    }

    function sammle(schl) {
      warten.gesammelt.add(schl);
      if (!warten.timer) warten.timer = uhr.setTimeout(auswerten, fenster);
    }

    function auswerten() {
      if (!warten) return;
      const kanaele = [...warten.gesammelt], ziel = warten.ziel;
      if (kanaele.length === 1) {
        warten = null;
        return bescheid({art: "gefunden", kanal: kanaele[0], ziel});
      }
      warten.gesammelt = new Set();
      warten.timer = null;
      bescheid({art: "mehrdeutig", kanaele, ziel});
    }

    function warte(ziel) {
      abbrechen();
      warten = {ziel, gesammelt: new Set(), timer: null};
    }

    function abbrechen() {
      if (warten?.timer) uhr.clearTimeout(warten.timer);
      warten = null;
    }

    /** Alle Kanäle, die der Empfänger kennt: [{schl, adresse, kanal, belegt, online}], nach Adresse sortiert. */
    function kanaele() {
      const liste = [];
      for (const n of [...melder.values()].sort((a, b) => a.adresse.localeCompare(b.adresse))) {
        for (let k = 1; k <= Math.max(n.kanaele, n.belegt.length); k++) {
          liste.push({schl: schluessel(n.adresse, k), adresse: n.adresse, kanal: k, belegt: n.online ? n.belegt[k - 1] ?? null : null, online: n.online});
        }
      }
      return liste;
    }

    /** Zustand eines Kanals: true, false oder null (unbekannt – auch, wenn der Melder nicht da ist). */
    function zustand(schl) {
      const [adresse, kanal] = schl.split("/");
      const n = melder.get(kennung(adresse));
      return n?.online ? n.belegt[kanal - 1] ?? null : null;
    }

    return {stand, status, meldung, warte, abbrechen, kanaele, zustand, melder,
            wartetAuf: () => warten?.ziel ?? null};
  }

  // ---------------------------------------------------------------- Zuordnung
  /** Teile, an denen ein Kanal hängt. */
  const teileVon = (Z, kanal) => Object.keys(Z.melder).filter(t => Z.melder[t].includes(kanal)).sort();
  /** Alle zugeordneten Kanäle, sortiert. */
  const kanaeleIn = Z => [...new Set(Object.values(Z.melder).flat())].sort();

  /** Kanal von einem Teil lösen; ein Teil ohne Kanal verschwindet aus Z.melder. */
  function loesen(Z, teil, kanal) {
    if (!Z.melder[teil]) return;
    Z.melder[teil] = Z.melder[teil].filter(k => k !== kanal);
    if (!Z.melder[teil].length) delete Z.melder[teil];
  }

  /**
   * Kanal `kanal` den gewählten Teilen geben. Hängt er schon an anderen Teilen, kommt ohne `mitAnderen` eine Frage
   * zurück: true – die gewählten liegen an derselben Melderschiene (die anderen behalten ihn), false – nur noch hier.
   * Ein neuer Kanal ersetzt den bisherigen eines Teils (getauschte Platine); `zusaetzlich` behält ihn
   * (ein Gleis mit zwei Meldern). Zurück: {art: "zugeordnet" | "dazu" | "umgehaengt" | "schon" | "frage", andere}
   */
  function zuordnen(Z, kanal, teile, {mitAnderen, zusaetzlich = false} = {}) {
    const andere = teileVon(Z, kanal).filter(t => !teile.includes(t));
    const hat = t => zusaetzlich ? (Z.melder[t] || []).includes(kanal) : (Z.melder[t] || []).join() === kanal;
    if (teile.every(hat) && (!andere.length || mitAnderen !== false)) return {art: "schon", andere};
    if (andere.length && mitAnderen === undefined) return {art: "frage", andere};
    if (mitAnderen === false) for (const t of andere) loesen(Z, t, kanal);
    for (const t of teile) Z.melder[t] = zusaetzlich ? [...new Set([...(Z.melder[t] || []), kanal])] : [kanal];
    return {art: !andere.length ? "zugeordnet" : mitAnderen ? "dazu" : "umgehaengt", andere};
  }

  return {erzeuge, schluessel, zuordnen, loesen, teileVon, kanaeleIn};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Anlernen;
