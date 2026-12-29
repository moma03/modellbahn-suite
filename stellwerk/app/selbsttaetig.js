/* Selbsttätige Einrichtungen: Selbstblocksignal, Zugdeckungssignal und Ausfahrsperre.
 *
 *  Jede Einrichtung ist ein Eintrag in ARTEN mit denselben Aufgaben (Strategie): passt(e), pruefe(e) nach jeder Änderung im
 *  Stellwerk und – bei Signalen – halt(e) für HaGT. Eine neue Einrichtung ist ein Eintrag mehr. Den Zustand halten die
 *  Elemente selbst (begriff, gehalten, sperre …); alles andere kommt über `umwelt` vom Stellwerk. Braucht gleisnetz.js. */
"use strict";

const Selbsttaetig = (() => {
  const G = typeof Gleisnetz !== "undefined" ? Gleisnetz : require("./gleisnetz.js");
  const {istSelbstblock, istZugdeckung, fahrtrichtung, schluessel} = G;
  const KENNLICHT_NACH = 75;                   // s, Zugdeckungssignal nach einer Kurzeinfahrt (Vorbild: 60–90 s)

  /** Ziel mit Ausfahrsperre: Feld mit Ausfahrsperrmelder oder Angabe im Plan. */
  const mitAusfahrsperre = e => e?.cfg.ausfahrsperre ?? (e?.feld.meta.art === "ziel" && /data-rolle="aspm"/.test(e.feld.meta.svg || ""));

  /**
   * umwelt: gleisVoraus(f, aus), besetzt(key), setzeBegriff(e, b), strassenZu(e) → Fahrstraßen mit diesem Ziel,
   * kommtFrei(fs): eine wartende Fahrstraße darf festlegen, erinnern(ms): nach dieser Zeit noch einmal prüfen, darf(): ist die
   * Anlage da? Sonst bleibt alles, wie es ist, bis auf das, was Richtung Halt geht,
   * ablauf(id), log, titel, geaendert, uhr.
   */
  function erzeuge({gleisVoraus, besetzt, setzeBegriff, strassenZu, kommtFrei, erinnern, ablauf, log, titel, geaendert, uhr, darf = () => true}) {
    // ---------------------------------------------------------- Selbstblocksignal
    /** HaGT hält es fest, noch einmal HaGT gibt es wieder frei. */
    const selbstblockHalt = e => halte(e, !e.gehalten);
    function halte(e, an) {
      e.gehalten = an;
      log(`${titel(e)}: ${e.gehalten ? "in Haltstellung festgehalten" : "wieder selbsttätig"}`);
      if (e.gehalten) setzeBegriff(e, "Hp0");
      return true;
    }

    /** Selbstblocksignal: steht auf Fahrt, fällt mit dem Zug und kommt wieder, wenn der Abschnitt frei ist und das nächste Signal Halt zeigt. */
    function pruefeSelbstblock(e) {
      const {keys, signal} = gleisVoraus(e.feld, fahrtrichtung(e)), d = ablauf("selbstblock");
      if (d("O1", keys.some(besetzt))) {
        e.blockBelegt = true;
        setzeBegriff(e, "Hp0");
        return d.ende("halt");
      }
      if (d("O2", !!e.gehalten)) return d.ende("halt");
      if (d("O3", e.blockBelegt && signal && signal.begriff !== "Hp0")) return d.ende("halt");
      e.blockBelegt = false;
      setzeBegriff(e, "Hp1");
      d.ende("fahrt");
    }

    // ---------------------------------------------------------- Zugdeckungssignal
    /** Zugdeckungssignal: HaGT + ZT. Aus dem Kennlicht auf Halt; danach festhalten oder, nach der Verzögerung, zurück auf Kennlicht. */
    function zugdeckungHalt(e) {
      if (e.begriff === "Kl") {
        setzeBegriff(e, "Hp0");
        e.dahinterBelegt = abschnittDahinter(e).belegt;
        log(`${titel(e)}: auf Halt gestellt`);
      } else if (e.gehalten || (!strassenZu(e).length && !(e.kennlichtAb > uhr.jetzt()))) {
        e.gehalten = false;
        setzeBegriff(e, "Kl");
        log(`${titel(e)}: wieder Kennlicht`);
      } else {
        e.gehalten = true;
        log(`${titel(e)}: in Haltstellung festgehalten`);
      }
      return true;
    }
    /** SGT + ZT: zurück auf Kennlicht (Abb. 5-39), frühestens nach der Verzögerungszeit. */
    function zugdeckungFahrt(e) {
      if (e.begriff === "Kl") { log(`${titel(e)} zeigt schon Kennlicht`); return true; }
      if (strassenZu(e).length || e.kennlichtAb > uhr.jetzt()) { log(`${titel(e)}: hier endet noch eine Einfahrt – Kennlicht geht erst danach`, null, "fehler"); return false; }
      Object.assign(e, {gehalten: false, dahinterBelegt: false, kennlichtAb: 0});
      setzeBegriff(e, "Kl");
      return true;
    }
    function abschnittDahinter(e) {
      const {keys, signal} = gleisVoraus(e.feld, fahrtrichtung(e));
      return {belegt: keys.some(besetzt), naechstesHalt: !signal || signal.begriff === "Hp0"};
    }
    function pruefeZugdeckung(e) {
      if (e.begriff !== "Hp0" || e.gehalten) return;
      const {belegt, naechstesHalt} = abschnittDahinter(e);
      const geraeumt = e.dahinterBelegt && !belegt && naechstesHalt;            // das Gleis dahinter wurde frei: der Einfahrweg verlängert sich
      const angekommen = e.kennlichtAb && e.kennlichtAb <= uhr.jetzt() && !belegt;
      if (!(geraeumt || angekommen) || !darf()) { e.dahinterBelegt ||= belegt; return; }
      Object.assign(e, {dahinterBelegt: false, kennlichtAb: 0});
      setzeBegriff(e, "Kl");
    }

    /** Eine Kurzeinfahrt ist bis hierher festgelegt: Halt statt Kennlicht. */
    function kurzeinfahrt(e, fs) {
      e.richtungAktiv = fs.weg.at(-1).aus;
      e.dahinterBelegt = abschnittDahinter(e).belegt;
      setzeBegriff(e, "Hp0");
    }
    /** Der Zug ist eingefahren: nach der Verzögerung zurück auf Kennlicht, wenn das Gleis dahinter frei ist. */
    function eingefahren(e) {
      e.kennlichtAb = uhr.jetzt() + KENNLICHT_NACH * 1000;
      erinnern(KENNLICHT_NACH * 1000 + 20);
    }

    // ---------------------------------------------------------- Ausfahrsperre
    /** Ausfahrsperre am Ziel: bereit mit der Ausfahrzugstraße, wirksam mit dem Zug, dunkel, wenn er den Zugfolgeabschnitt geräumt hat. */
    function pruefeAusfahrsperre(e) {
      const strassen = strassenZu(e);
      if (e.sperre === "bereit") {
        if (strassen.some(fs => fs.imLauf || fs.zug)) e.sperre = "wirksam";
        else if (!strassen.some(fs => fs.festgelegt)) e.sperre = null;
        else return;
        return geaendert(e.feld);
      }
      if (strassen.some(fs => fs.imLauf || fs.zug)) return;
      const aus = e.sperreAus || e.feld.meta.verbindungen[0].b, {keys, signal} = aus ? gleisVoraus(e.feld, aus) : {keys: [], signal: null};
      if (besetzt(schluessel(e.feld)) || keys.some(besetzt) || (signal && signal.begriff !== "Hp0")) return;
      if (!darf()) return;
      e.sperre = null;
      geaendert(e.feld);
      for (const fs of strassen) if (fs.wartetSperre) kommtFrei(fs);
    }

    /** Die Ausfahrzugstraße ist weg: mit dem Zug bleibt die Sperre wirksam, zurückgenommen erlischt sie. */
    function ausfahrtVorbei(e, fs, gefahren) {
      if (e?.sperre !== "bereit") return;
      e.sperre = gefahren ? "wirksam" : null;
      e.sperreAus = fs.weg.at(-1).aus;
    }

    const ARTEN = [
      {passt: istSelbstblock, pruefe: pruefeSelbstblock, halt: selbstblockHalt, fahrt: e => halte(e, false)},
      {passt: istZugdeckung, pruefe: pruefeZugdeckung, halt: zugdeckungHalt, fahrt: zugdeckungFahrt, festgelegt: kurzeinfahrt, angekommen: eingefahren},
      {passt: mitAusfahrsperre, pruefe: e => e.sperre && pruefeAusfahrsperre(e), festgelegt: e => { e.sperre = "bereit"; }},
    ];
    const artVon = e => ARTEN.find(a => a.passt(e));
    return {
      /** Nach jeder Änderung: alle Einrichtungen prüfen. */
      pruefe(elemente) { for (const e of Object.values(elemente)) artVon(e)?.pruefe(e); },
      /** HaGT: null, wenn das Signal nicht selbsttätig ist. */
      halt: e => artVon(e)?.halt?.(e) ?? null,
      /** SGT: ebenso. */
      fahrt: e => artVon(e)?.fahrt?.(e) ?? null,
      halte,
      /** Eine Zugstraße zu diesem Ziel ist festgelegt / ihr Zug ist angekommen / sie ist aufgelöst. */
      festgelegt: (e, fs) => { if (e) artVon(e)?.festgelegt?.(e, fs); },
      angekommen: e => { if (e) artVon(e)?.angekommen?.(e); },
      ausfahrtVorbei,
    };
  }

  return {erzeuge, mitAusfahrsperre};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Selbsttaetig;
