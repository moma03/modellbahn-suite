/* Zusatztasten: Gruppentasten jenseits der Grundbedienung – Selbststellbetrieb, Signal- und Fahrstraßensperren, Block,
 * Kennlicht, Bahnübergang, Achszähler, Störmelder und die Helligkeit des Tischs.
 *
 *  erzeuge(umwelt) → {handlungen, allein, pruefe, bueStellen, fahrstrasseGesperrt, signalGesperrt}
 *    handlungen  Einträge für HANDLUNGEN in stellwerk.js (Gruppentaste + Elementtaste)
 *    allein      Tasten, die ohne zweite Taste wirken
 *    pruefe      nach jeder Änderung: Selbststellbetrieb
 *  Zustand an den Elementen: signalSperre, strassenSperre, sb {ziel, verbraucht, stoert}, dauerzu, geschlossen, schliesst; in Z: stoerung, nacht, helligkeit.
 *  Seitenzahlen: Buch „SpDr60 Regelbetrieb“. Wo das Vorbild nicht belegt ist, steht „bei uns“. Braucht kern.js und gleisnetz.js. */
"use strict";

const Zusatztasten = (() => {
  const K = typeof Kern !== "undefined" ? Kern : require("./kern.js");
  const G = typeof Gleisnetz !== "undefined" ? Gleisnetz : require("./gleisnetz.js");
  const {nurVorsignal, istSperrsignal, istHauptsignal, istSelbstblock, istZugdeckung, fahrtrichtung, schluessel} = G;
  const GEGEN = {W: "O", O: "W", N: "S", S: "N", NW: "SO", SO: "NW", NO: "SW", SW: "NO"};
  const SCHLIESSZEIT = 5;                      // s, so lange braucht ein Bahnübergang bei uns zum Schließen
  const mitKennlicht = meta => /data-rolle="kl"/.test(meta.svg || "");

  /**
   * umwelt: E, Z, felder, elemente, selbsttaetig, gleisVoraus, belegung, abschnitteAn, setzeBegriff, ersatzsignal, raus, ziele,
   * kaeme(start, ziel): käme die Zugstraße jetzt auf Fahrt?, einstellen(start, ziel), bereit(): darf gestellt werden?,
   * bueZu(): ein Bahnübergang ist geschlossen, uhr, lagemeldung(), log, fehler, titel, geaendert, status.
   */
  function erzeuge(u) {
    const {Z, felder, elemente, selbsttaetig, log, fehler, titel, geaendert, setzeBegriff} = u;
    const strassenAb = f => Z.fahrstrassen.filter(fs => fs.start === f);

    // ---------------------------------------------------------- Signale
    /** LsSpT / LsESpT: Einzelsperrung eines Signals (Sperrmelder, S. 96). Gesperrt beginnt hier keine Fahrstraße und keine führt vorbei. */
    function signalSperren(e, an) {
      if (nurVorsignal(e.feld.meta) || istSelbstblock(e) || istZugdeckung(e)) return fehler(`${titel(e)} lässt sich so nicht sperren${istSelbstblock(e) ? " – dafür gibt es BlSpT" : ""}`);
      if (an && !["Hp0", "Kl"].includes(e.begriff)) return fehler(`${titel(e)} zeigt noch Fahrt – erst HaGT + Signaltaste, dann LsSpT`);
      e.signalSperre = an;
      log(`${titel(e)} ${an ? "gesperrt" : "entsperrt"}`);
      geaendert(e.feld);
      return true;
    }
    const nurBlock = (e, kz) => istSelbstblock(e) || fehler(`${kz} wirkt nur auf Selbstblocksignale, nicht auf ${titel(e)}`);
    function blockSperren(e, an) {
      if (!nurBlock(e, an ? "BlSpT" : "BlESpT")) return false;
      return selbsttaetig.halte(e, an);
    }
    /** BlGrT: das Selbstblocksignal vergisst den letzten Zug, wenn sein Abschnitt frei ist. */
    function blockGrundstellung(e) {
      if (!nurBlock(e, "BlGrT")) return false;
      if (u.gleisVoraus(e.feld, fahrtrichtung(e)).keys.some(k => u.belegung(k) !== false)) return fehler(`${titel(e)}: der Blockabschnitt ist noch besetzt`);
      e.blockBelegt = false;
      log(`${titel(e)}: Block in Grundstellung`);
      return true;
    }
    /** KeGT: ein Sperrsignal betrieblich abschalten. HaGT holt es zurück. */
    function kennlicht(e) {
      if (!istSperrsignal(e.feld.meta) || !mitKennlicht(e.feld.meta)) return fehler(`${titel(e)}: KeGT wirkt nur auf Sperrsignale mit Kennlicht`);
      if (e.begriff === "Kl") { log(`${titel(e)} zeigt schon Kennlicht`); return true; }
      if (e.begriff !== "Hp0" || strassenAb(e.feld).length) return fehler(`${titel(e)}: Kennlicht geht nur bei Halt und ohne Fahrstraße`);
      setzeBegriff(e, "Kl");
      return true;
    }

    // ---------------------------------------------------------- Fahrstraßen sperren
    /** FSpT / FESpT (Bedeutung bei uns): An dieser Start- oder Zieltaste beginnt und endet keine neue Fahrstraße. */
    function strassenSperren(e, an) {
      e.strassenSperre = an;
      log(`Fahrstraßen ab und bis ${titel(e)} ${an ? "gesperrt" : "wieder erlaubt"}`);
      geaendert(e.feld);
      return true;
    }
    /** Warum zwischen diesen Tasten keine Fahrstraße eingestellt werden darf, sonst null. */
    function fahrstrasseGesperrt(sf, zf) {
      const zu = [sf.el, zf.el].find(e => e?.strassenSperre);
      if (zu) return `Fahrstraßen ab und bis ${titel(zu)} sind gesperrt (FESpT + Taste)`;
      return sf.el?.signalSperre ? signalText(sf.el) : null;
    }
    const signalText = e => `${titel(e)} ist gesperrt (LsESpT + Signaltaste)`;
    const signalGesperrt = (n, aus) => n.el?.signalSperre && G.giltInRichtung(n, aus) ? signalText(n.el) : null;

    // ---------------------------------------------------------- Selbststellbetrieb mit Dauereinstellung (S. 152–154)
    function sbEin(e) {
      if (!istHauptsignal(e.feld.meta) || istSelbstblock(e) || istZugdeckung(e)) return fehler(`${titel(e)}: Selbststellbetrieb gibt es nur an Hauptsignalen, die du stellst`);
      const ziel = sbZiel(e);
      if (!ziel) return fehler(`${titel(e)}: von hier führt keine Zugstraße weiter – kein Selbststellbetrieb`);
      e.sb = {ziel, verbraucht: false, stoert: false};
      log(`${titel(e)}: Selbststellbetrieb ein – jeder Zug bekommt die Zugstraße nach ${titel(felder.get(ziel).el)}`);
      geaendert(e.feld);
      return true;
    }
    function sbAus(e) {
      if (!e.sb) return fehler(`${titel(e)} ist nicht im Selbststellbetrieb`);
      e.sb = null;
      log(`${titel(e)}: Selbststellbetrieb aus`);
      geaendert(e.feld);
      return true;
    }
    /** Wohin: wie die Zugstraße, die liegt oder zuletzt lag; sonst das nächste Ziel im geraden Strang. */
    function sbZiel(e) {
      const da = strassenAb(e.feld).find(fs => fs.art === "zug");
      if (da) return schluessel(da.ziel);
      if (e.letztesZiel) return e.letztesZiel;
      return u.ziele(schluessel(e.feld)).filter(z => z.art === "zug").sort((a, b) => a.abzweig - b.abzweig || a.laenge - b.laenge)[0]?.key || null;
    }
    /** Steht oder kommt ein Zug vor dem Signal? Besetzt muss sicher gemeldet sein: Ein gestörter Melder stellt nichts. */
    function angestossen(e) {
      const {keys} = u.gleisVoraus(e.feld, GEGEN[fahrtrichtung(e)]);
      for (const k of keys) {
        if (istHauptsignal(felder.get(k).meta)) break;
        if (u.belegung(k) === true) return true;
      }
      return Z.fahrstrassen.some(fs => fs.ziel === e.feld && fs.art === "zug" && fs.festgelegt);
    }
    function sbPruefen(e) {
      const {sb} = e, zug = angestossen(e);
      const stoert = an => { if (sb.stoert !== an) { sb.stoert = an; geaendert(e.feld); } return an; };
      if (!zug) { sb.verbraucht = false; return stoert(false); }
      const ab = strassenAb(e.feld);
      if (ab.length) {                                     // auch von Hand eingestellt: dieser Zug ist versorgt
        if (ab.some(fs => !fs.imLauf && !fs.zug)) sb.verbraucht = true;
        return stoert(false);
      }
      if (sb.verbraucht || !u.bereit()) return;
      const ziel = felder.get(sb.ziel);
      if (!u.kaeme(e.feld, ziel)) {
        if (!sb.stoert) log(`Selbststellbetrieb ${titel(e)}: ein Zug wartet, der Weg nach ${titel(ziel.el)} ist noch nicht frei`);
        return stoert(true);
      }
      sb.verbraucht = true;
      stoert(false);
      log(`Selbststellbetrieb ${titel(e)}: Zug kommt`);
      u.einstellen(e.feld, ziel);
    }

    // ---------------------------------------------------------- Bahnübergang
    const belegtVonStrasse = e => Z.fahrstrassen.some(fs => fs.weg.some(s => s.key === schluessel(e.feld) && !s.frei));
    /** Schranken stellen, ohne zu fragen. Dauernd geschlossen bleibt zu. */
    function bueStellen(e, zu) {
      if (!!e.geschlossen === zu || (!zu && e.dauerzu)) return;
      e.geschlossen = zu;
      u.uhr.clearTimeout(e.schliessUhr);
      const {adresse, geschlossen = 1, offen = 0, schliesszeit = e.cfg.virtuell ? 0 : SCHLIESSZEIT} = e.cfg;
      e.schliesst = zu && schliesszeit > 0;      // bis die Schranken unten sind, bleibt das Signal auf Halt (S. 223)
      if (e.schliesst) e.schliessUhr = u.uhr.setTimeout(() => { e.schliesst = false; geaendert(e.feld); u.bueZu(); }, schliesszeit * 1000);
      log(`${titel(e)} ${zu ? "schließt" : "öffnet"}`, adresse ? u.raus([[adresse[0], adresse[1], zu ? geschlossen : offen]]) : []);
      geaendert(e.feld);
    }
    function bueEin(e, dauernd) {
      if (dauernd) { e.dauerzu = true; log(`${titel(e)}: dauernd geschlossen, bis DELT es löscht`); }
      else if (e.geschlossen) log(`${titel(e)} ist schon geschlossen`);
      bueStellen(e, true);
      return true;
    }
    function bueOeffnen(e, kz) {
      if (belegtVonStrasse(e)) return fehler(`${titel(e)}: eine Fahrstraße führt darüber – erst auflösen`);
      if (u.belegung(schluessel(e.feld)) !== false) return fehler(`${titel(e)}: das Gleis ist besetzt oder unbekannt`);
      if (kz === "HAT" && e.dauerzu) return fehler(`${titel(e)} ist dauernd geschlossen – mit DELT löschen`);
      if (!e.geschlossen) return fehler(`${titel(e)} ist schon offen`);
      bueStellen(e, false);
      return true;
    }
    function bueDauerLoeschen(e) {
      if (!e.dauerzu) return fehler(`${titel(e)} ist nicht dauernd geschlossen`);
      e.dauerzu = false;
      log(`${titel(e)}: Dauereinschaltung gelöscht`);
      if (!belegtVonStrasse(e) && u.belegung(schluessel(e.feld)) === false) bueStellen(e, false);
      return true;
    }

    // ---------------------------------------------------------- Achszähler (S. 80)
    /** Das zusammenhängende Gleis um die Gleistaste, bis zur nächsten Weiche, zum nächsten Signal oder Ziel. */
    function gleisUm(f) {
      const keys = new Set([schluessel(f)]), offen = [f];
      while (offen.length) {
        const g = offen.pop();
        for (const v of g.meta.verbindungen) for (const aus of [v.a, v.b]) {
          if (!aus) continue;
          const [dx, dy, ein] = K.NACHBAR[aus], k = K.sl(g.x + dx, g.y + dy), n = felder.get(k);
          if (!n || keys.has(k) || n.el || n.meta.art !== "gleis" || !n.meta.verbindungen.some(w => w.a === ein || w.b === ein)) continue;
          keys.add(k);
          offen.push(n);
        }
      }
      return [...keys];
    }
    /** AzGrT + Gleistaste: ein von Hand besetzt gesetztes Gleis frei melden. Meldet ein Gleismelder besetzt, gilt der. */
    function achszaehler(e) {
      const keys = gleisUm(e.feld), hand = keys.filter(k => Z.besetzt.has(k));
      if (keys.some(k => u.melderBesetzt(k))) return fehler(`${titel(e)}: der Gleismelder meldet besetzt oder antwortet nicht – das löscht AzGrT nicht`);
      if (!hand.length) return fehler(`${titel(e)} ist schon frei`);
      for (const k of hand) Z.besetzt.delete(k);
      log(`${titel(e)}: Achszähler in Grundstellung, das Gleis ist frei (gezählt)`);
      geaendert(null);
      return true;
    }

    // ---------------------------------------------------------- Tasten, die allein wirken
    function quittieren(was, text) {
      log(Z.stoerung[was] ? text : "Keine Störung gemeldet");
      Z.stoerung[was] = false;
    }
    function helligkeit(nacht, stufe) {
      Z.nacht = nacht;
      Z.helligkeit = stufe;
      log(`Stelltisch: ${nacht ? "Nacht" : "Tag"}, Helligkeitsstufe ${"I".repeat(stufe)}`);
    }

    return {
      handlungen: {
        SGT:    {an: ["signal"], tue: e => selbsttaetig.fahrt(e) ?? fehler(`${titel(e)}: SGT wirkt nur auf Selbstblock- und Zugdeckungssignale. Andere Signale stellt die Fahrstraße`)},
        LsSpT:  {an: ["signal"], tue: e => signalSperren(e, true)},
        LsESpT: {an: ["signal"], tue: e => signalSperren(e, false)},
        BlSpT:  {an: ["signal"], tue: e => blockSperren(e, true)},
        BlESpT: {an: ["signal"], tue: e => blockSperren(e, false)},
        BlGrT:  {an: ["signal"], tue: blockGrundstellung},
        KeGT:   {an: ["signal"], tue: kennlicht},
        FfGT:   {an: ["signal"], zaehlt: true, tue: e => u.ersatzsignal(e, "Zs8")},
        FSpT:   {an: ["signal", "ziel"], tue: e => strassenSperren(e, true)},
        FESpT:  {an: ["signal", "ziel"], tue: e => strassenSperren(e, false)},
        SBET:   {an: ["signal"], tue: sbEin},
        SBRT:   {an: ["signal"], tue: sbAus},
        ET:     {an: ["bue"], tue: e => bueEin(e, false)},
        DET:    {an: ["bue"], tue: e => bueEin(e, true)},
        DELT:   {an: ["bue"], tue: bueDauerLoeschen},
        HAT:    {an: ["bue"], zaehlt: true, tue: e => bueOeffnen(e, "HAT")},
        AzGrT:  {an: ["gleis"], zaehlt: true, tue: achszaehler},
      },
      allein: {
        StT: u.lagemeldung,
        WUT: () => quittieren("W", "Wecker abgestellt – die Ursache bleibt, bis du sie behebst"),
        HUT: () => quittieren("S", "Hupe abgestellt – das Signal steht weiter auf Halt"),
        TaT: () => helligkeit(false, Z.helligkeit),
        NaT: () => helligkeit(true, Z.helligkeit),
        Hs1: () => helligkeit(Z.nacht, 1),
        Hs2: () => helligkeit(Z.nacht, 2),
        Hs3: () => helligkeit(Z.nacht, 3),
      },
      pruefe() { for (const e of Object.values(elemente)) if (e.sb) sbPruefen(e); },
      bueStellen, fahrstrasseGesperrt, signalGesperrt,
    };
  }

  return {erzeuge};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Zusatztasten;
