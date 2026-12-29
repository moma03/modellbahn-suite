/* Stellwerk – die Stellwerkslogik ohne DOM, auch unter node testbar (app/test/stellwerk.test.js).
 *
 *  Zustand    Weichenlagen, Signalbegriffe, Fahrstraßen, Besetzt, Zählwerke, Gleisspannung
 *  Bedienung  Zwei-Tasten-Prinzip: Die erste Taste wartet `zeitfenster` Sekunden auf die zweite, die
 *             Reihenfolge ist egal (im Vorbild drückt man beide gleichzeitig). Gruppentaste + Elementtaste
 *             → Tabelle HANDLUNGEN, Start + Ziel → Fahrstraße. LM, STOP und GO wirken allein.
 *  Regeln     aus den Einstellungen: ohne Gleisspannung gesperrt, Signal vor FRT/FHT auf Halt,
 *             ohne Gleisfreimeldung Fahrstraßen nach Zeit als befahren auflösen
 *  Freimeldung  Die Gleismelder hängen an den Gleisabschnitten der Topologie, nicht an Feldern:
 *             `plan.gleisabschnitte` = {"k:<Kante>" | "n:<Knoten>": {name, melder: ["BLE-Adresse/Kanal", …]}};
 *             jedes Feld nennt seine Kante (`kante`) oder ist der Knoten (`id`). Teile mit denselben Kanälen liegen
 *             an derselben Melderschiene und bilden einen Freimeldeabschnitt. Am Pi melden die Kanäle besetzt, frei
 *             oder unbekannt (Melder ausgefallen); **unbekannt gilt überall als besetzt**. Wird ein Abschnitt der
 *             Fahrstraße besetzt, fällt das Startsignal auf Halt; hinter dem Zug löst sie abschnittsweise auf.
 *  Abläufe    Die Entscheidungen (Weiche umstellen, Fahrstraße einstellen, festlegen, überwachen, auflösen …) stehen als
 *             Ablaufdiagramme in entscheidungen.js. `ablauf(id)` meldet jede Entscheidung an `spur`; der Test
 *             test/regelwerk.test.js vergleicht beides. Wer hier eine Entscheidung ändert, ändert auch das Diagramm.
 *  Anlage     Stellbefehle über `ausgabe` (Gateway-Protokoll v1), Meldungen von außen über `extern`
 *
 * Die Darstellung (stelltisch.js) zeichnet nur, was hier steht. `geaendert(feld)` nennt ihr das Feld, das neu
 * zu zeichnen ist (null = alle), `status()` meldet Auswahl, Gleisspannung oder Zählwerke. Braucht kern.js, gleisnetz.js,
 * selbsttaetig.js und zusatztasten.js. */
"use strict";

const Stellwerk = (() => {
  const K = typeof Kern !== "undefined" ? Kern : require("./kern.js");
  const G = typeof Gleisnetz !== "undefined" ? Gleisnetz : require("./gleisnetz.js");
  const S = typeof Selbsttaetig !== "undefined" ? Selbsttaetig : require("./selbsttaetig.js");
  const ZT = typeof Zusatztasten !== "undefined" ? Zusatztasten : require("./zusatztasten.js");
  const {sl, hex} = K;
  const {nurVorsignal, istSperrsignal, istHauptsignal, istSelbstblock, istZugdeckung, istSchluesselweiche, giltInRichtung, sollLage, schluessel} = G;

  /** Einstellungen und ihre Standardwerte. Am Pi für alle Tablets gleich (GET/PUT /api/einstellungen). */
  const EINSTELLUNGEN = {
    sperreOhneGleisspannung: true,   // ohne Gleisspannung nimmt der Tisch nur STOP/GO, LM und Lage zeigen an
    haltVorAufloesen: true,          // FRT/FHT erst, wenn das Startsignal Halt zeigt (HaGT) – wie im Vorbild
    zeitAufloesung: 0,               // s; > 0: ohne Gleisfreimeldung löst die Fahrstraße danach auf, das Signal bleibt auf Fahrt
    zeitfenster: 5,                  // s für die zweite Taste
    ersatzsignalDauer: 90,           // s, so lange zeigt Zs 1 (Vorbild: etwa 90 s oder bis der Zug vorbei ist)
    durchrutschwegZeit: 60,          // s nach der Ankunft, dann löst der Durchrutschweg selbst auf; 0: nur mit DRGT oder DHT
    flankenschutz: true,             // Zugstraßen: Weichen und Gleissperren daneben so stellen, dass sie von ihr wegführen
    gruppentastenFest: true,         // Darstellung: Gruppentasten oben in einer eigenen Leiste statt im Spurplan
  };
  const BEGRIFF = {Hp0: "Hp 0 (Halt)", Hp1: "Hp 1 (Fahrt)", Hp2: "Hp 2 (Langsamfahrt)", Sh1: "Sh 1 (Rangierfahrt)",
                   Vr0: "Vr 0 (Halt erwarten)", Vr1: "Vr 1 (Fahrt erwarten)", Vr2: "Vr 2 (Langsamfahrt erwarten)", Zs1: "Zs 1 (Ersatzsignal)", Zs8: "Zs 8 (Gegengleis-Ersatzsignal)", Kl: "Kennlicht"};
  const STELLUNG = {gerade: 1, abzweig: 0, ab: 1, auf: 0};
  const LAUFZEIT = 1200;                       // ms, so lange gilt eine Weiche als laufend
  const mitErsatzsignal = meta => /data-rolle="ersm"/.test(meta.svg || "");
  /** Was ein Vorsignal zum Begriff des Hauptsignals dahinter zeigt. */
  const vrZu = b => b === "Hp1" ? "Vr1" : b === "Hp2" ? "Vr2" : "Vr0";
  const UHR = {jetzt: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t)};
  /** Kennungen von Meldern sind Text. Nur BLE-Adressen werden vereinheitlicht (Großbuchstaben). */
  const BLE = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i;
  const melderKennung = a => BLE.test(a) ? String(a).toUpperCase() : String(a);
  /** Schlüssel eines Melderkanals im Spurplan: Kennung, Schrägstrich, Kanal. */
  const kanalSchluessel = (adresse, kanal) => `${melderKennung(adresse)}/${kanal}`;
  /** Kurz für Meldungen: die letzten vier Stellen der BLE-Adresse (wie mit Filzstift auf der Platine),
   *  Rückmelder der Zentrale mit ihrer ganzen Kennung. */
  const kanalKurz = schl => { const [a, k] = schl.split("/"); return BLE.test(a) ? `…${a.replace(/:/g, "").slice(-4)} Kanal ${k}` : schl; };

  // ---------------------------------------------------------------- Märklin-CAN (fürs Protokoll im Browser)
  const HASH = 0x4711;
  const canId = befehl => ((befehl << 17) | HASH) >>> 0;   // Prio 0, Antwortbit 0, eigener Hash

  function zubehoer(protokoll, nr, stellung, ms = 200) {
    const uid = (protokoll === "dcc" ? 0x3800 : 0x3000) + nr - 1;
    const daten = [0, 0, uid >> 8 & 255, uid & 255, stellung, 1];
    return [{id: canId(0x0B), d: daten, info: `${protokoll.toUpperCase()} ${nr}, Stellung ${stellung} ${stellung ? "(grün)" : "(rot)"}`},
            {id: canId(0x0B), d: [...daten.slice(0, 5), 0], info: `nach ${ms} ms Strom aus`}];
  }
  const befehleZuRahmen = (befehle, ms) => (befehle || []).flatMap(([p, nr, st]) => zubehoer(p, nr, st, ms));
  const systemRahmen = go => ({id: canId(0x00), d: [0, 0, 0, 0, go ? 1 : 0], info: go ? "System Go" : "System Stop"});
  const cansend = fr => `cansend can0 ${hex(fr.id, 8)}#${fr.d.map(b => hex(b, 2)).join("")}   ; ${fr.info}`;

  // ---------------------------------------------------------------- Stellwerk
  /**
   * gleismelder: Die Gleismelder melden wirklich (am Pi, mit der Anlage verbunden). Ohne sie – Demo, Probebetrieb –
   * haben die Abschnitte keinen Melderzustand; „Besetzt setzen“ geht wie immer feldweise.
   */
  function erzeuge(plan, kacheln, {log = () => {}, ausgabe = null, geaendert = () => {}, status = () => {},
                                   einstellungen = {}, uhr = UHR, gleismelder = !!ausgabe, spur = null} = {}) {
    const E = {...EINSTELLUNGEN, ...einstellungen};
    const felder = K.felderLesen(plan, kacheln, text => log(text, null, "fehler"));
    const elemente = {};
    const stellungen = new Map();          // bekannte Stellung je Zubehöradresse, "mm:5" → 0…3
    const nachholen = new Map();           // ohne Gleisspannung gesendet: nach GO noch einmal (die Decoder hörten nichts)
    // besetzt: von Hand oder von der Zugfahrt-Demo besetzte Felder; kanaele: Zustand je zugeordnetem Melderkanal
    // dwege: Durchrutschwege {name, ziel, weg, flanken, wartet}; sie bleiben nach dem Auflösen der Fahrstraße stehen
    const Z = {fahrstrassen: [], dwege: [], besetzt: new Set(), kanaele: {}, zaehler: {}, lagemeldungDauernd: true, gleisspannung: true, angehalten: false,
               komfort: false, auswahl: null, stoerung: {W: false, S: false}, nacht: false, helligkeit: 1};
    let anlageBereit = true, anlageGrund = "";   // am Pi: Gateway verbunden und Bus bereit?
    let nurStop = false;                         // nicht bereit, aber STOP geht noch (ein anderes Modul belegt den Bus)
    /** Ohne Anlage ändert sich nichts Richtung Fahrt: nichts stellen, nichts festlegen, nichts selbsttätig auflösen. */
    const anlageFehlt = () => !!ausgabe && !anlageBereit;
    let erste = null;                            // erste Taste einer Bedienhandlung, wartet auf die zweite

    /** Entscheidungen eines Ablaufs an `spur` melden: a("U1", wert) gibt den Wert zurück, a.ende("laeuft") nennt den Ausgang. */
    function ablauf(id) {
      if (!spur) { const still = (_k, wert) => wert; still.ende = () => {}; return still; }
      const weg = [], a = (knoten, wert) => (weg.push([knoten, !!wert]), wert);
      a.ende = e => { weg.push(["ende", e]); };
      spur(id, weg);
      return a;
    }
    for (const f of felder.values()) {
      if (f.meta.zaehler) Z.zaehler[f.meta.zaehler] = 0;
      if (!f.id && (f.meta.gleistaste || f.meta.art === "erlaubnis" || f.meta.art === "bue")) f.id = `@${sl(f.x, f.y)}`;   // Taste ohne Namen im Plan
      if (!f.id) continue;
      const cfg = plan.elemente?.[f.id] || {};
      const e = elemente[f.id] = {id: f.id, cfg, feld: f};
      if (f.meta.lagen) e.lage = cfg.grundstellung || f.meta.lagen[0];
      if (f.meta.art === "signal") e.begriff = nurVorsignal(f.meta) ? null : istZugdeckung(e) ? "Kl" : "Hp0";
      if (nurVorsignal(f.meta)) e.vr = "Vr0";
      f.el = e;
    }
    const netz = G.erzeuge(felder), {gleisVoraus, suche, zwischensignale, flankenSuche} = netz;

    // Freimeldeabschnitte: Gleisabschnitte der Topologie (Kanten, Knoten) mit denselben Melderkanälen gehören zu
    // einer Melderschiene. Ihre Felder findet das Stellwerk über `kante`/`id` der Felder. Ein Feld kann zwei
    // Abschnitten gehören (Kreuzung, Überführung) – dann ist es besetzt, wenn einer davon besetzt ist.
    const abschnitte = {}, abschnittVonTeil = {}, abschnitteAn = new Map(), kanalZu = {};
    for (const [teil, g] of Object.entries(plan.gleisabschnitte || {})) {
      const kanaele = [...new Set((g.melder || []).map(roh => kanalSchluessel(...roh.split("/"))))].sort();
      if (!kanaele.length) continue;
      const id = kanaele.join("+");
      const ab = abschnitte[id] ??= {id, name: "", teile: [], felder: [], kanaele};
      ab.teile.push(teil);
      ab.name = ab.name ? `${ab.name}, ${g.name || teil}` : g.name || teil;
      abschnittVonTeil[teil] = ab;
    }
    for (const ab of Object.values(abschnitte)) for (const schl of ab.kanaele) {
      (kanalZu[schl] ??= []).push(ab);
      if (gleismelder) Z.kanaele[schl] = null;    // bis der Melder sich meldet: unbekannt
    }
    for (const f of felder.values()) {
      const teile = [f.kante && `k:${f.kante}`, ...(f.kanten || []).map(k => `k:${k}`), f.id && `n:${f.id}`];
      const hier = [...new Set(teile.map(t => abschnittVonTeil[t]).filter(Boolean))];
      if (!hier.length) continue;
      abschnitteAn.set(sl(f.x, f.y), hier);
      for (const ab of hier) ab.felder.push(sl(f.x, f.y));
    }

    const fehler = text => (log(text, null, "fehler"), false);

    // ---------------------------------------------------------- Gleisfreimeldung
    /** Zustand eines Abschnitts: true besetzt, false frei, null unbekannt – undefined, wenn er keinen Melder hat. */
    function abschnittZustand(a) {
      if (!gleismelder || !a?.kanaele.length) return undefined;
      const werte = a.kanaele.map(s => Z.kanaele[s] ?? null);
      return werte.includes(true) ? true : werte.includes(null) ? null : false;
    }

    /** Ein Feld: true besetzt (Melder oder von Hand), null unbekannt, false frei. */
    function belegung(key) {
      if (Z.besetzt.has(key)) return true;
      const z = (abschnitteAn.get(key) || []).map(abschnittZustand);
      return z.includes(true) ? true : z.includes(null) ? null : false;
    }
    /** Besetzt im Sinne der Stellwerkslogik: unbekannt zählt als besetzt. */
    const besetzt = key => belegung(key) !== false;

    /** Gemeldete Abschnitte entlang des Fahrwegs (ohne das Startfeld), in Fahrtrichtung; `bis` = letztes Feld darin. */
    function abschnitteImWeg(weg) {
      const liste = [];
      weg.forEach((s, i) => {
        if (i === 0) return;
        for (const a of abschnitteAn.get(s.key) || []) {
          if (abschnittZustand(a) === undefined) continue;
          const da = liste.find(x => x.a === a);
          if (da) da.bis = i; else liste.push({a, bis: i});
        }
      });
      return liste;
    }

    /** Ist ein Schutzabschnitt besetzt? Teilt er seinen Melder mit dem Gleis hinter dem Schutz, sagt dieser Melder nichts über ihn aus. */
    function schutzBesetzt({key, hinter}) {
      if (Z.besetzt.has(key)) return true;
      const jenseits = abschnitteAn.get(hinter) || [];
      return (abschnitteAn.get(key) || []).some(a => !jenseits.includes(a) && (abschnittZustand(a) ?? false) !== false);
    }

    /** Ein Melderkanal meldet sich: {adresse, kanal, belegt: true | false | null}. */
    function melderMeldung(m, still = false) {
      const schl = kanalSchluessel(m.adresse, m.kanal), betroffen = kanalZu[schl];
      if (!betroffen || !gleismelder) return;
      const neu = typeof m.belegt === "boolean" ? m.belegt : null;
      if (Z.kanaele[schl] === neu) return;
      const vorher = betroffen.map(abschnittZustand);
      Z.kanaele[schl] = neu;
      betroffen.forEach((a, i) => {
        const jetzt = abschnittZustand(a);
        if (vorher[i] === jetzt) return;
        if (!still && jetzt === null) log(`Abschnitt ${a.name}: Melder ${kanalKurz(schl)} meldet nicht – gilt als besetzt`, null, "fehler");
        else if (!still && vorher[i] === null) log(`Abschnitt ${a.name}: Melder ${kanalKurz(schl)} wieder da – ${jetzt ? "besetzt" : "frei"}`);
        for (const k of a.felder) geaendert(felder.get(k));
        for (const fs of [...Z.fahrstrassen]) abschnittInFahrstrasse(fs, a, vorher[i], jetzt);
      });
      ueberwachen();
      status();
    }

    /**
     * Wie im Vorbild: Wird ein Abschnitt der Fahrstraße besetzt (oder unbekannt), fällt das Startsignal auf Halt
     * (Signalhaltfall). Hinter dem Zug löst die Fahrstraße abschnittsweise auf: ein Abschnitt, den der Zug besetzt
     * hat und wieder frei meldet, gibt seine Felder frei – aber nur der Reihe nach. Besetzt sich ein
     * Abschnitt außer der Reihe, bleibt sein Verschluss (FHT + Weichentaste). Eine Rangierstraße behält Sh 1, bis der
     * erste Abschnitt hinter dem Signal geräumt ist. Hat der Zug den letzten
     * Abschnitt erreicht und sind alle davor frei, ist die Fahrstraße aufgelöst. Die Zugfahrt-Demo fährt allein.
     */
    function abschnittInFahrstrasse(fs, a, vorher, jetzt) {
      const nr = fs.abschnitte.findIndex(x => x.a === a);
      if (fs.zug || nr < 0) return;
      const s = fs.start.el, d = ablauf("abschnitt");
      if (d("T1", jetzt !== false)) {
        if (d("T2", vorher === false && fs.art === "zug" && s?.begriff && s.begriff !== "Hp0" && s.festgelegt)) {
          setzeBegriff(s, "Hp0");
          log(`${titel(s)}: Haltfall – Abschnitt ${a.name} ${jetzt === null ? "unbekannt (Melder ausgefallen)" : "besetzt"}`);
        }
        if (!d("T3", jetzt === true && fs.festgelegt)) d.ende("nichts");
        else {
          // Der Zug kommt der Reihe nach: der Abschnitt davor war schon besetzt (oder ist es seit dem Einstellen)
          const davor = fs.abschnitte[nr - 1]?.a.id;
          if (d("T4", nr === 0 || fs.befahrene.has(davor) || fs.vorbelegt.has(davor))) {
            fs.befahrene.add(a.id);
            fs.gestoert.delete(a.id);
            fs.imLauf = true;
            d.ende("befahren");
          } else {
            if (!fs.befahrene.has(a.id)) {
              fs.gestoert.add(a.id);
              log(`Abschnitt ${a.name} in ${fs.name} außer der Reihe besetzt – er löst nicht von selbst auf`, null, "fehler");
            }
            d.ende("gestoert");
          }
        }
        return aufloesenHinterZug(fs);
      }
      const bisher = fs.aufgeloest;
      aufloesenHinterZug(fs);
      d.ende(d("T5", fs.aufgeloest > bisher || !Z.fahrstrassen.includes(fs)) ? "aufgeloest" : "bleibt");
    }

    function aufloesenHinterZug(fs) {
      if (!fs.festgelegt || fs.zug || !Z.fahrstrassen.includes(fs)) return;
      const liste = fs.abschnitte, letzt = liste.length - 1;
      while (fs.aufgeloest < letzt) {
        const {a, bis} = liste[fs.aufgeloest], ab = fs.aufgeloest ? liste[fs.aufgeloest - 1].bis + 1 : 1;
        const hilfsweise = fs.weg.slice(ab, bis + 1).every(s => s.frei);        // mit FHT einzeln aufgelöst
        if (!hilfsweise && (!fs.befahrene.has(a.id) || abschnittZustand(a) !== false)) break;
        fs.weg.slice(0, bis + 1).forEach(s => freigeben(fs, s));
        fs.aufgeloest++;
        if (fs.art === "rangier" && fs.imLauf) setzeBegriff(fs.start.el, "Hp0");     // die letzte Achse ist am Signal vorbei
        geaendert(null);
      }
      // Am Ziel: der Zug steht im letzten Abschnitt. War der schon vorher besetzt (Rangierstraße ins besetzte Gleis),
      // genügt es, dass alle Abschnitte davor befahren und wieder frei sind.
      const ziel = liste[letzt];
      if (ziel && fs.imLauf && fs.aufgeloest === letzt && (fs.befahrene.has(ziel.a.id) || (letzt > 0 && fs.vorbelegt.has(ziel.a.id)))) {
        entfernen(fs);
        log(`Zug am Ziel – Fahrstraße ${fs.name} aufgelöst`);
      }
    }

    /** Übersicht für die Statuszeile: zugeordnete Melderkanäle, davon unbekannt und besetzt. */
    function melderUebersicht() {
      const werte = Object.values(Z.kanaele);
      return {kanaele: gleismelder ? werte.length : 0, unbekannt: werte.filter(v => v === null).length,
              besetzt: werte.filter(v => v === true).length, abschnitte: Object.keys(abschnitte).length};
    }

    function titel(e) {
      if (!e) return "Feld";
      const art = e.feld.meta.art;
      return ({weiche: "Weiche ", dreiweg: "Weiche ", dkw: "DKW ", ekw: "EKW ", signal: "Signal ", ziel: "Ziel ",
               prellbock: "Ziel ", anschluss: "Anschluss ", gleis: "Gleis ", erlaubnis: "Erlaubnis ", gleissperre: "Gleissperre ",
               bue: ""}[art] ?? "") + (e.cfg.name || (e.id?.includes("@") ? `Feld ${e.feld.x + 1}/${e.feld.y + 1}` : e.id));
    }

    /** Wofür eine Elementtaste steht: Weiche (auch Gleissperre), Signal, Fahrstraßenziel, Gleistaste, Erlaubnisfeld. */
    function artVon(f) {
      if (f.meta.lagen) return "weiche";
      if (f.meta.gleistaste) return "gleis";
      if (f.meta.art === "erlaubnis") return "erlaubnis";
      if (f.meta.art === "signal") return "signal";
      if (zielErlaubt(f)) return "ziel";
      return f.meta.art;
    }

    // ---------------------------------------------------------- Regeln
    /** Ohne Gleisspannung bekommen die Decoder nichts – der Tisch würde etwas zeigen, das draußen nicht stimmt. */
    const gesperrt = () => !!E.sperreOhneGleisspannung && !Z.gleisspannung;

    /** Darf jetzt gestellt werden? Sonst steht der Grund im Protokoll. */
    function stellenErlaubt() {
      if (ausgabe && !anlageBereit) return fehler(`Anlage nicht bereit – ${anlageGrund || "keine Verbindung"}`);
      if (gesperrt()) return fehler("Gleisspannung aus – der Stelltisch ist gesperrt. Erst GO drücken.");
      return true;
    }

    /** Vor FRT und FHT muss das Startsignal Halt zeigen – sonst könnte gerade ein Zug einfahren. */
    function haltGestellt(fs, kz) {
      const s = fs.start.el;
      if (!E.haltVorAufloesen || !s?.begriff || s.begriff === "Hp0") return true;
      return fehler(`${titel(s)} zeigt noch ${BEGRIFF[s.begriff] || s.begriff} – erst HaGT + Signaltaste, dann ${kz}`);
    }

    // ---------------------------------------------------------- Ausgabe an die Anlage
    /** Stellbefehle [[protokoll, adresse, stellung], …] ausgeben; zurück kommen die CAN-Rahmen fürs Protokoll. */
    function raus(befehle, ms) {
      for (const [p, nr, st] of befehle || []) {
        stellungen.set(`${p}:${nr}`, st);
        const b = {typ: "zubehoer", protokoll: p, adresse: Number(nr), stellung: st, ...(ms ? {schaltzeit_ms: ms} : {})};
        if (anlageFehlt()) { nachholen.set(`${p}:${nr}`, b); continue; }      // z. B. Haltfall: geht nach der Freigabe hinaus
        ausgabe?.(b);
        // Ohne Gleisspannung (z. B. Haltfall, weil die Melder mit dem Strom ausfielen) erreicht der Befehl keinen Decoder
        if (ausgabe && !Z.gleisspannung) nachholen.set(`${p}:${nr}`, b);
      }
      return befehleZuRahmen(befehle, ms);
    }

    /** Gleisspannung bzw. Anlage wieder da: was ohne sie gestellt wurde, (noch einmal) senden – dann stimmt draußen, was der Tisch zeigt. */
    function nachholenSenden(frei = false) {
      if (!nachholen.size || anlageFehlt()) return;
      const liste = [...nachholen.values()];
      nachholen.clear();
      for (const b of liste) ausgabe?.(b);
      const wort = `${liste.length} Stellbefehl${liste.length === 1 ? "" : "e"}`;
      log(frei ? `Anlage wieder frei – ${wort} zurückgehalten, jetzt gesendet` : `Gleisspannung wieder da – ${wort} ohne Strom gesendet, noch einmal`);
    }

    /**
     * Die Anlage hat einen Stellbefehl abgelehnt: Der Tisch darf nicht glauben, er sei ausgeführt. Eine Weiche liegt wieder wie
     * vorher (bzw. wie zuletzt bekannt), ein Signal zeigt Halt. Ein abgelehnter Haltbefehl bleibt Halt und wird nachgeholt.
     */
    function abgelehnt(b, bekannt) {
      if (b?.typ === "gleisspannung" && typeof bekannt === "boolean") { Z.gleisspannung = bekannt; geaendert(null); return status(); }
      if (b?.typ !== "zubehoer") return;
      const schl = `${b.protokoll}:${b.adresse}`, betrifft = befehle => !!befehle?.some(([p, nr, st]) => `${p}:${nr}` === schl && st === b.stellung);
      let halt = false, weiche = false;
      for (const e of Object.values(elemente)) {
        if (e.feld.meta.lagen && e.vorLage && betrifft(weichenBefehle(e, e.lauf || e.lage))) {
          if (e.lauf) e.lauf = e.vorLage; else e.lage = e.vorLage;
          weiche = true;
          geaendert(e.feld);
        }
        if (e.feld.meta.art !== "signal") continue;
        if (e.begriff !== "Hp0" && betrifft(e.cfg.begriffe?.[e.begriff])) {
          e.begriff = "Hp0"; e.ersatzBis = 0; e.fahrtOhneFahrstrasse = false;
          aktualisiereVorsignale();
          geaendert(e.feld);
        } else if (betrifft(e.cfg.begriffe?.Hp0)) halt = true;
      }
      if (halt) nachholen.set(schl, b);
      else if (bekannt === undefined || bekannt === null) stellungen.delete(schl);
      else stellungen.set(schl, bekannt);
      if (weiche) ueberwachen();                 // nur dann: sonst stellte ein Selbstblocksignal sofort denselben Befehl
      status();
    }

    /** Passen alle Befehle zu den bekannten Stellungen – und betrifft einer davon die eben geänderte Adresse? */
    const passend = (befehle, schl) => !!befehle?.length && befehle.some(([p, nr]) => `${p}:${nr}` === schl) &&
      befehle.every(([p, nr, st]) => stellungen.get(`${p}:${nr}`) === st);

    /** Eine Stellung, die von außen kam: Weichenlage und Signalbegriff daraus ablesen, ohne selbst zu senden. */
    function vonAussen(schl, melden) {
      for (const e of Object.values(elemente)) {
        if (e.feld.meta.lagen) {
          const lagen = e.feld.meta.lagen.filter(l => passend(weichenBefehle(e, l), schl));
          if (e.lauf) { if (lagen.length === 1) e.lauf = lagen[0]; continue; }      // im Lauf umgesteuert
          if (lagen.length === 1 && e.lage !== lagen[0]) {
            e.lage = lagen[0];
            if (melden) log(`${titel(e)} → ${e.lage} (von außen)` + (e.verschlossen ? " – Achtung: Weiche liegt in einer Fahrstraße!" : ""),
                            null, e.verschlossen ? "fehler" : undefined);
            geaendert(e.feld);
          }
        }
        if (e.feld.meta.art !== "signal" || !e.cfg.begriffe) continue;
        const vr = nurVorsignal(e.feld.meta);
        const begriffe = Object.entries(e.cfg.begriffe)
          .filter(([b, bef]) => (vr ? /^Vr/.test(b) : !/^(Vr|Zs)/.test(b)) && passend(bef, schl)).map(([b]) => b);
        if (begriffe.length !== 1 || (vr ? e.vr : e.begriff) === begriffe[0]) continue;
        if (vr) e.vr = begriffe[0];
        else { e.begriff = begriffe[0]; e.fahrtOhneFahrstrasse = false; if (e.begriff !== "Hp0") e.ersatzBis = 0; }
        if (melden) log(`${titel(e)} zeigt ${BEGRIFF[begriffe[0]] || begriffe[0]} (von außen)`);
        geaendert(e.feld);
      }
      ueberwachen();
    }

    /** Meldung vom Server: {typ: "zubehoer" | "gleisspannung" | "melder", …}. */
    function extern(m) {
      if (m.typ === "melder") return melderMeldung(m);
      // Halt als Zustand (Z21): Strom ist an, aber bis GO fährt nichts
      if (m.typ === "gleisspannung" && typeof m.angehalten === "boolean" && Z.angehalten !== m.angehalten) {
        Z.angehalten = m.angehalten;
        log(m.angehalten ? "Zentrale hält alle Loks – GO gibt die Fahrt frei" : "Halt aufgehoben");
        geaendert(null);
        status();
      }
      if (m.typ === "gleisspannung" && typeof m.ein === "boolean") {
        if (Z.gleisspannung === m.ein) return;
        Z.gleisspannung = m.ein;
        log(`Gleisspannung ${m.ein ? "ein" : "aus"}${m.quelle === "bus" ? " – an MS2 oder Zentrale geschaltet" : ""}`);
        if (m.ein) nachholenSenden();
        geaendert(null);
        return status();
      }
      if (m.typ !== "zubehoer") return;
      const schl = `${m.protokoll}:${m.adresse}`;
      if (stellungen.get(schl) === m.stellung) return;     // schon bekannt, z. B. der eigene Befehl
      stellungen.set(schl, m.stellung);
      vonAussen(schl, true);
    }

    /** Bekannter Zustand der Anlage beim Verbinden: Lagen, Begriffe und Gleismelder still übernehmen. */
    function stand(s) {
      for (const z of s.zubehoer || []) {                        // was noch hinausgehen soll, gilt vor dem alten Stand
        const schl = `${z.protokoll}:${z.adresse}`;
        if (!nachholen.has(schl)) stellungen.set(schl, z.stellung);
      }
      for (const schl of stellungen.keys()) vonAussen(schl, false);
      if (typeof s.gleisspannung === "boolean") Z.gleisspannung = s.gleisspannung;
      Z.angehalten = s.angehalten === true;
      if (Array.isArray(s.melder)) {             // nicht gemeldete Melder bleiben unbekannt
        const da = new Map();
        for (const n of s.melder) (n.belegt || []).forEach((b, i) => da.set(kanalSchluessel(n.adresse, i + 1), n.online ? b : null));
        for (const schl of Object.keys(Z.kanaele)) {
          const [adresse, kanal] = schl.split("/");
          melderMeldung({adresse, kanal, belegt: da.get(schl) ?? null}, true);
        }
      }
      ueberwachen();
      geaendert(null);
      status();
    }

    // ---------------------------------------------------------- Bedienung (Zwei-Tasten-Prinzip)
    /** Modellbahn-Tasten, die allein wirken. */
    function lagemeldung() {
      Z.lagemeldungDauernd = !Z.lagemeldungDauernd;
      log(`Lagemeldung ${Z.lagemeldungDauernd ? "dauernd ein" : "aus – nur auf Weichentaste"}`);
      geaendert(null);
    }
    const ALLEIN = {
      LM: lagemeldung,
      STOP: () => gleisspannungSetzen(false),
      GO: () => gleisspannungSetzen(true),
    };

    /**
     * Gruppentaste + Elementtaste. `an`: welche Elementtasten passen (weiche, signal, ziel), `zaehlt`: zählpflichtig –
     * das Zählwerk zählt, wenn die Handlung gelingt. `tue` gibt zurück, ob sie gelungen ist.
     * Eine neue Gruppentaste ist ein Eintrag mehr; die Taste selbst kommt aus dem Kachelsatz.
     */
    const HANDLUNGEN = {
      WGT:   {an: ["weiche"], tue: e => istSchluesselweiche(e) && e.schluessel !== "entnommen" ? schluesselFreigeben(e) : umstellen(e, andereLage(e))},
      WHT:   {an: ["weiche"], zaehlt: true, tue: e => umstellen(e, andereLage(e), "WHT")},
      WSpT:  {an: ["weiche"], tue: e => e.schluessel ? schluesselZuruecknehmen(e) : sperren(e, true)},
      WESpT: {an: ["weiche"], tue: e => sperren(e, false)},
      HaGT:  {an: ["signal"], tue: e => signalHalt(e)},
      ErsGT: {an: ["signal"], zaehlt: true, tue: e => ersatzsignal(e)},
      FRT:   {an: ["signal", "ziel", "weiche", "gleis"], tue: e => einzeln(e) ? teilaufloesen(e, "FRT") : aufloesen(e, "FRT")},
      FHT:   {an: ["signal", "ziel", "weiche", "gleis"], zaehlt: true, zaehltMit: e => einzeln(e) ? "EAZ" : "GAZ",
              tue: e => einzeln(e) ? teilaufloesen(e, "FHT") : aufloesen(e, "FHT")},
      "DRGT+FRT": {an: ["signal", "ziel"], tue: e => durchrutschwegZuruecknehmen(e)},      // DRGT allein, dann FRT + Zieltaste
      DHT:   {an: ["signal", "ziel"], zaehlt: true, tue: e => durchrutschwegHilfsweise(e)},
      EaGT:  {an: ["erlaubnis"], tue: e => erlaubnisAbgeben(e)},
    };

    const einzeln = e => !!(e.feld.meta.lagen || e.feld.meta.gleistaste);

    /** Erst allein, dann Start und Ziel (S. 135, 179): Umfahrweg, Gleis ohne Fahrleitung. */
    const VORWAHL = {UFGT: {umfahr: true}, FfrT: {freigabe: true}};

    /** Eine Taste: {gt: "WGT"} oder {feld: "x,y", rolle: "wt" | "zt" | "rt" | "glt" | "eat" | "buet"}. */
    function taste(t) {
      const neu = t.gt ? {gt: t.gt} : {f: felder.get(t.feld), rolle: t.rolle};
      if (!neu.gt && !neu.f) return;
      if (neu.gt && ALLEIN[neu.gt]) { ALLEIN[neu.gt](); return status(); }
      const vorher = erste;
      loescheErste();
      if (!vorher) return beginne(neu);
      if (vorher.gt && neu.gt) {
        if ([vorher.gt, neu.gt].sort().join("+") === "DRGT+FRT") return beginne({gt: "DRGT+FRT"});
        if (vorher.gt !== neu.gt) return beginne(neu);
        log(`${neu.gt} zurückgenommen`);
        return status();
      }
      if (VORWAHL[vorher.gt]) return beginne({...neu, vorwahl: vorher.gt});
      if (VORWAHL[neu.gt]) return beginne(neu);
      if (vorher.gt || neu.gt) {
        const element = vorher.gt ? neu : vorher;
        handlung(vorher.gt || neu.gt, element.f);
        return status();
      }
      // zwei Elementtasten: Start und Ziel einer Fahrstraße
      if (vorher.f === neu.f) { log("Start zurückgenommen"); return status(); }
      if (vorher.f.meta.art !== "signal" || neu.rolle === "wt") return beginne(neu);
      fahrstrasseEinstellen(vorher.f, neu.f, vorher.rolle === "rt" ? "rangier" : "zug", VORWAHL[vorher.vorwahl]);
      status();
    }

    function beginne(t) {
      // Ohne Gleisfreimeldung nach Zeit aufgelöst, Signal noch auf Fahrt: die Starttaste allein stellt es auf Halt
      const s = t.f?.el;
      if (s?.fahrtOhneFahrstrasse && s.begriff !== "Hp0" && (t.rolle === "zt" || t.rolle === "rt")) {
        if (stellenErlaubt()) {
          setzeBegriff(s, "Hp0");
          log(`${titel(s)}: Haltstellung mit der Starttaste – die Fahrstraße war schon aufgelöst`);
        }
        return status();
      }
      if (t.rolle === "wt") {               // Weichentaste allein zeigt die Lage; mit Komfortbedienung stellt sie um
        if (Z.komfort && t.f.el) { umstellen(t.f.el, andereLage(t.f.el)); return status(); }
        zeigeLage(t.f);
      }
      const still = t.rolle === "wt";
      erste = {...t, timer: uhr.setTimeout(() => {
        if (!still) log(`${t.gt || titel(t.f.el)}: keine zweite Taste innerhalb ${E.zeitfenster} s`, null, "fehler");
        erste = null;
        Z.auswahl = null;
        if (still && !anlageFehlt()) schluesselBewegen(t.f.el);
        status();
      }, E.zeitfenster * 1000)};
      Z.auswahl = t.gt ? {gt: t.gt} : {feld: schluessel(t.f), rolle: t.rolle};
      status();
    }

    function loescheErste() {
      if (erste) uhr.clearTimeout(erste.timer);
      erste = null;
      Z.auswahl = null;
    }

    function handlung(kz, f) {
      const h = HANDLUNGEN[kz], e = f.el;
      if (kz === "DRGT") return fehler("DRGT: als Nächstes FRT, dann die Zieltaste");
      if (!h) return fehler(`${kz} ist bei uns ohne Funktion – das Fragezeichen erklärt die Taste`);
      if (!e || !h.an.includes(artVon(f))) return fehler(`${kz} + ${titel(e)}: keine Funktion`);
      // HaGT wirkt immer (Buch S. 28), auch ohne Gleisspannung: der Haltbefehl geht nach GO noch einmal hinaus
      if (!(kz === "HaGT" && !(ausgabe && !anlageBereit)) && !stellenErlaubt()) return false;
      const ok = h.tue(e);
      if (ok && h.zaehlt) {
        zaehle(kz);
        const mit = h.zaehltMit?.(e);
        if (mit in Z.zaehler) zaehle(mit);             // GAZ und EAZ zählen mit, wenn ihre Felder im Plan liegen
      }
      ueberwachen();
      return ok;
    }

    function zaehle(kz) {
      Z.zaehler[kz] = (Z.zaehler[kz] || 0) + 1;
      status();
    }

    function gleisspannungSetzen(an) {
      if (anlageFehlt() && !(nurStop && !an)) return fehler(`Anlage nicht bereit – ${anlageGrund || "keine Verbindung"}`);
      Z.gleisspannung = an;
      log(`Gleisspannung ${an ? "ein" : "aus (Nothalt)"}`, [systemRahmen(an)]);
      ausgabe?.({typ: "gleisspannung", ein: an});
      if (an) nachholenSenden();
      geaendert(null);
    }

    function besetztUmschalten(f) {
      if (!f?.meta.verbindungen.length) return;
      if (anlageFehlt()) return stellenErlaubt();
      const key = schluessel(f);
      Z.besetzt.has(key) ? Z.besetzt.delete(key) : Z.besetzt.add(key);
      ueberwachen();
      geaendert(f);
    }

    // ---------------------------------------------------------- Weichen
    function zeigeLage(f) {
      const e = f.el;
      if (!e) return;
      e.zeigeBis = uhr.jetzt() + 3000;
      geaendert(f);
      uhr.setTimeout(() => geaendert(f), 3050);
      log(`${titel(e)} liegt ${e.lage}`);
    }

    /** Wohin WGT stellt: die nächste Lage – im Lauf zurück in die Ausgangslage (Gegenlauf). */
    function andereLage(e) {
      const l = e.feld.meta.lagen;
      return e.lauf && e.lauf !== e.lage ? e.lage : l[(l.indexOf(e.lage) + 1) % l.length];
    }
    const grundlage = e => e.cfg.grundstellung || e.feld.meta.lagen[0];

    function weichenBefehle(e, lage) {
      if (e.cfg.virtuell) return [];
      if (e.cfg.befehle) return e.cfg.befehle[lage] || [];
      if (!e.cfg.adresse) return [];
      const stellung = lage in e.cfg ? e.cfg[lage] : STELLUNG[lage];
      return [[e.cfg.adresse[0], e.cfg.adresse[1], stellung]];
    }

    /**
     * Eine Weiche oder Gleissperre umstellen. wie: "" Einzelbedienung, "WHT" Hilfsbedienung, "fahrstraße" oder "flanke"
     * vom Stellwerk selbst (den eigenen Verschluss prüft dann der Aufrufer).
     */
    function umstellen(e, lage, wie = "") {
      const d = ablauf("weiche"), nein = text => { d.ende("abgelehnt"); return fehler(text); };
      const selbst = wie === "fahrstraße" || wie === "flanke";
      if (d("U1", lage === sollLage(e))) { d.ende("nichts"); return true; }
      if (!d("U2", stellenErlaubt())) { d.ende("abgelehnt"); return false; }
      if (d("U3", !selbst && (e.verschlossen || e.flanke?.size))) {
        return nein(e.verschlossen ? `${titel(e)} ist in einer Fahrstraße verschlossen` : `${titel(e)} sichert die Flanke von ${[...e.flanke][0].name}`);
      }
      if (d("U4", e.gesperrt || (selbst && e.schluessel))) {
        return nein(e.gesperrt ? `${titel(e)} ist gesperrt (WESpT + Weichentaste)` : `${titel(e)}: der Schlüssel ist freigegeben`);
      }
      const gegenlauf = d("U5", !!e.lauf);
      if (!gegenlauf && d("U6", besetzt(schluessel(e.feld)) && wie !== "WHT")) {
        return nein(`${titel(e)} ist ${belegung(schluessel(e.feld)) === null ? "unbekannt (Melder ausgefallen) – gilt als besetzt" : "besetzt"} – nur mit WHT`);
      }
      const text = `${titel(e)} → ${lage}${wie === "WHT" ? " (WHT)" : gegenlauf ? " (Gegenlauf)" : ""}`;
      uhr.clearTimeout(e.laufUhr);
      e.vorLage = e.lauf || e.lage;
      const fertig = () => {
        e.lage = e.lauf || lage;
        e.lauf = null;
        if (e.mahnt && !(e.cfg.grundstellungPflicht && e.lage !== grundlage(e))) e.mahnt = false;
        aktualisiereVorsignale();
        ueberwachen();
        geaendert(e.feld);
      };
      if (e.cfg.virtuell) { log(text); e.lauf = lage; fertig(); }       // nichts zu senden, nichts abzuwarten
      else {
        log(text, raus(weichenBefehle(e, lage), e.cfg.schaltzeit_ms));
        e.lauf = lage;
        geaendert(e.feld);
        e.laufUhr = uhr.setTimeout(fertig, LAUFZEIT);
      }
      d.ende(gegenlauf ? "gegenlauf" : "laeuft");
      return true;
    }

    /** Die Befehle für die Lage, in der das Element schon liegt, noch einmal senden – falls es draußen jemand verstellt hat. */
    function nachstellen(e) {
      const b = weichenBefehle(e, e.lage);
      if (b.length && !e.lauf) raus(b, e.cfg.schaltzeit_ms);
      return b.length > 0 && !e.lauf;
    }

    // ---------------------------------------------------------- Flankenschutz
    /** Warum das Flankenschutzelement nicht in seine Schutzlage kann, sonst null. */
    const flankenGrund = ({e, key, lage}) => sollLage(e) === lage ? null : e.verschlossen ? "liegt in einer anderen Fahrstraße"
      : e.gesperrt ? "ist gesperrt" : e.schluessel ? "hat den Schlüssel freigegeben" : besetzt(key) ? "ist besetzt" : null;

    /** Eine gefundene Flankenschutzeinrichtung für `halter` (Fahrstraße, Durchrutschweg) stellen und verschließen. true: sie läuft um. */
    function flankeStellen(halter, z) {
      const d = ablauf("flanke");
      halter.schutz.push(...z.schutz.map(x => ({...x, seg: z.seg})));
      if (!d("Q1", !!z.e)) { halter.lichter.push({seg: z.seg, e: z.signal}); d.ende("lichtschutz"); return false; }
      const {e, lage, seg} = z, richtig = d("Q2", sollLage(e) === lage);
      if (!richtig) {
        if (d("Q3", e.flanke?.size && !e.flanke.has(halter))) {       // Zwieschutzweiche: folgt, sobald die andere Flanke frei ist
          halter.zwieschutz.push(z);
          log(`Flankenschutz: ${titel(e)} sichert schon ${[...e.flanke][0].name} – stellt sich danach für ${halter.name} um`);
          d.ende("zwieschutz");
          return false;
        }
        const grund = flankenGrund(z), gestellt = !grund && umstellen(e, lage, "flanke");
        if (d("Q4", !gestellt)) {
          mahne(halter, e);
          halter.flanken.push({seg, e, lage});
          log(`Flankenschutz: ${titel(e)} ${grund || "lässt sich nicht stellen"} – Flanke von ${halter.name} ungesichert`, null, "fehler");
          d.ende("fehlt");
          return false;
        }
      } else if (!e.flanke?.size) nachstellen(e);
      (e.flanke ??= new Set()).add(halter);
      e.flankeLage = lage;
      halter.flanken.push({seg, e, lage});
      d.ende(richtig ? "verschlossen" : "laeuft");
      return !!e.lauf;
    }

    /** Eine Flanke ist frei geworden: Wartet eine andere Fahrstraße auf diese Zwieschutzweiche, stellt sie sich jetzt für sie um. */
    function zwieschutzNachstellen(e) {
      if (e.flanke?.size) return;
      for (const h of [...Z.fahrstrassen, ...Z.dwege]) {
        const i = h.zwieschutz.findIndex(z => z.e === e);
        if (i < 0) continue;
        const [z] = h.zwieschutz.splice(i, 1);
        flankeStellen(h, z);
        const f = h.flanken.find(q => q.e === e);
        if (f) f.nachlauf = true;                       // läuft unter fahrtzeigendem Signal, wie im Vorbild
        return;
      }
    }

    /** Verschlussmelder blinkt: Das fahrstraßenmäßige Umstellen war verhindert – einzeln stellen, dann Start + Ziel wiederholen. */
    function mahne(halter, e) {
      e.mahnt = true;
      Z.stoerung.W = true;
      if (!halter.mahnt.includes(e)) halter.mahnt.push(e);
      geaendert(e.feld);
    }
    /** Nach dem Auflösen blinkt er nur weiter, wenn eine Grundstellung vorgeschrieben ist und das Element nicht darin liegt. */
    function mahnungPruefen(e) {
      if (!e?.feld.meta.lagen) return;
      e.mahnt = !!e.cfg.grundstellungPflicht && !e.verschlossen && !e.flanke?.size && sollLage(e) !== grundlage(e);
      geaendert(e.feld);
    }

    // ---------------------------------------------------------- Schlüsselweiche
    /** WGT + SWT: den Schlüssel zum Entnehmen freigeben. Die Weiche stellt dann der Rangierer. */
    function schluesselFreigeben(e) {
      if (e.schluessel) return fehler(`${titel(e)}: der Schlüssel ist schon freigegeben`);
      if (e.verschlossen || e.flanke?.size) return fehler(`${titel(e)} ist in einer Fahrstraße verschlossen – kein Schlüssel`);
      if (e.gesperrt) return fehler(`${titel(e)} ist gesperrt (WESpT + Weichentaste)`);
      e.schluessel = "angeboten";
      log(`${titel(e)}: Schlüssel freigegeben – entnehmen: Weichentaste allein drücken und ${E.zeitfenster} s warten`);
      geaendert(e.feld);
      return true;
    }
    function schluesselZuruecknehmen(e) {
      if (e.schluessel === "entnommen") return fehler(`${titel(e)}: der Schlüssel ist entnommen – erst zurückbringen`);
      e.schluessel = null;
      log(`${titel(e)}: Schlüsselfreigabe zurückgenommen`);
      geaendert(e.feld);
      return true;
    }
    /** Der Rangierer vor Ort: Schlüssel entnehmen oder – in Grundstellung – zurückbringen. */
    function schluesselBewegen(e) {
      if (!e?.schluessel) return;
      if (e.schluessel === "angeboten") { e.schluessel = "entnommen"; log(`${titel(e)}: Schlüssel entnommen – WGT stellt die Weiche vor Ort`); }
      else if (e.lauf || e.lage !== grundlage(e)) return fehler(`${titel(e)}: erst in die Grundstellung (${grundlage(e)}), dann passt der Schlüssel`);
      else { e.schluessel = null; log(`${titel(e)}: Schlüssel zurück und verschlossen`); }
      geaendert(e.feld);
    }

    function sperren(e, an) {
      e.gesperrt = an;
      log(`${titel(e)} ${an ? "gesperrt" : "entsperrt"}`);
      geaendert(e.feld);
      return true;
    }

    /**
     * Erlaubnis des eingleisigen Streckengleises abgeben oder (im Simulator) zurückholen. Im Vorbild holt man sie
     * nicht selbst zurück: Der Nachbar gibt sie ab. Wechseln geht nur ohne Zugstraße in das Gleis und bei freier Strecke (S. 186).
     */
    function erlaubnisAbgeben(e) {
      const fs = Z.fahrstrassen.find(x => x.art === "zug" && erlaubnisseAuf(x.weg, x.ziel).includes(e));
      if (fs) return fehler(`${titel(e)}: die Zugstraße ${fs.name} führt in dieses Gleis – erst danach wechselt die Erlaubnis`);
      if ([schluessel(e.feld), ...gleisVoraus(e.feld, hinaus(e)).keys].some(besetzt)) return fehler(`${titel(e)}: das Streckengleis ist besetzt oder unbekannt – die Erlaubnis bleibt, wo sie ist`);
      e.erlaubnis = e.erlaubnis === "abgegeben" ? "hier" : "abgegeben";
      log(`${titel(e)}: ${e.erlaubnis === "abgegeben" ? "Erlaubnis an den Nachbarn abgegeben" : "Erlaubnis wieder hier (Simulator)"}`);
      geaendert(e.feld);
      return true;
    }

    /** Die ablaufende Richtung eines Erlaubnisfelds: wohin der Pfeil des Erlaubnismelders zeigt. */
    const hinaus = e => e.feld.meta.verbindungen[0].b;
    /** Erlaubnisfelder, über die eine Zugstraße hinausführt – im Fahrweg oder dahinter bis zum nächsten Hauptsignal. */
    function erlaubnisseAuf(weg, zf) {
      const letzt = weg.at(-1), dahinter = letzt.aus && zf.meta.art !== "signal" ? gleisVoraus(zf, letzt.aus).schritte : [];
      return [...weg, ...dahinter].map(s => ({e: felder.get(s.key).el, aus: s.aus}))
        .filter(({e, aus}) => e?.feld.meta.art === "erlaubnis" && aus === hinaus(e)).map(x => x.e);
    }

    // ---------------------------------------------------------- Signale
    function signalHalt(e) {
      if (nurVorsignal(e.feld.meta)) return fehler(`${titel(e)} ist ein Vorsignal – es folgt seinem Hauptsignal`);
      const selbst = selbsttaetig.halt(e);
      if (selbst !== null) return selbst;
      const ersatz = e.ersatzBis > uhr.jetzt();
      for (const fs of Z.fahrstrassen) if (fs.start === e.feld && fs.wartetBue) {
        fs.wartetBue = false;                     // sonst ginge es auf Fahrt, sobald die Schranken unten sind
        log(`${titel(e)}: bleibt auf Halt, auch wenn der Bahnübergang geschlossen ist`);
      }
      if (e.begriff === "Hp0" && !ersatz) { log(`${titel(e)} zeigt schon Halt`); return true; }
      e.ersatzBis = 0;
      setzeBegriff(e, "Hp0");
      log(`${titel(e)}: Haltstellung mit HaGT`);
      geaendert(e.feld);
      return true;
    }

    /** Zs 1 mit ErsGT oder Zs 8 (Fahrt auf dem Gegengleis) mit FfGT. */
    function ersatzsignal(e, art = "Zs1") {
      if (!mitErsatzsignal(e.feld.meta)) return fehler(`${titel(e)} hat kein Ersatzsignal`);
      if (e.begriff !== "Hp0") return fehler(`${titel(e)} zeigt ${BEGRIFF[e.begriff]} – das Ersatzsignal braucht es nur bei Halt`);
      const dauer = E.ersatzsignalDauer * 1000;
      e.ersatzBis = uhr.jetzt() + dauer;
      log(`${titel(e)}: ${art === "Zs1" ? "Ersatzsignal Zs 1" : "Gegengleis-Ersatzsignal Zs 8"} für ${E.ersatzsignalDauer} s (gezählt)`, raus(e.cfg.begriffe?.[art]));
      geaendert(e.feld);
      uhr.setTimeout(() => {
        if (e.ersatzBis > uhr.jetzt() || !e.ersatzBis) return;     // verlängert oder schon mit HaGT gelöscht
        e.ersatzBis = 0;
        if (e.cfg.begriffe?.[art]) log(`${titel(e)}: Ersatzsignal erloschen`, raus(e.cfg.begriffe.Hp0));
        geaendert(e.feld);
      }, dauer + 20);
      return true;
    }

    function setzeBegriff(e, b) {
      if (e.begriff === b || (b !== "Hp0" && anlageFehlt())) return;
      if (b !== "Hp0") e.ersatzBis = 0;         // das Signal zeigt wieder selbst etwas: sein Ablauf darf es nicht auf Halt stellen
      e.fahrtOhneFahrstrasse = false;
      const begriffe = e.cfg.begriffe;
      if (begriffe && Object.keys(begriffe).length && !(b === "Hp0" || begriffe[b])) b = b === "Hp2" ? "Hp1" : b;
      e.begriff = b;
      log(`${titel(e)} zeigt ${BEGRIFF[b]}`, raus(begriffe?.[b]));
      aktualisiereVorsignale();
      geaendert(e.feld);
    }

    /**
     * Das Hauptsignal, das ein allein stehendes Vorsignal ankündigt: von hier in seiner Richtung
     * dem Gleis folgen, über die Weichen so, wie sie liegen, bis zum ersten Hauptsignal dieser Richtung.
     * Ein von Hand gesetztes `zu` geht vor.
     */
    function hauptsignalVor(v) {
      if (v.cfg.zu) return elemente[v.cfg.zu] || null;
      const start = v.feld.meta.richtung;
      return !K.NACHBAR[start] ? null : gleisVoraus(v.feld, start).signal;
    }

    /**
     * Was das Vorsignal am Mast eines Hauptsignals ankündigt: das Zielsignal seiner Zugstraße oder, wenn sie an einer Zieltaste
     * endet, das nächste Hauptsignal dahinter. Dunkel bei Halt; undefined: seine Fahrstraße ist schon aufgelöst, es bleibt, wie es ist.
     */
    function vrAmMast(e) {
      if (e.begriff !== "Hp1" && e.begriff !== "Hp2") return null;
      if (istSelbstblock(e)) return vrZu(gleisVoraus(e.feld, fahrtrichtung(e)).signal?.begriff);
      const fs = Z.fahrstrassen.find(x => x.start === e.feld && x.festgelegt);
      if (!fs) return undefined;
      const z = fs.ziel;
      return vrZu(z.meta.art === "signal" ? istHauptsignal(z.meta) && z.el.begriff : gleisVoraus(z, fs.weg.at(-1).aus).signal?.begriff);
    }

    /** Vorsignale nachführen: am Mast eines Hauptsignals und allein stehend (Vr 0 bei Halt). */
    function aktualisiereVorsignale() {
      for (const v of Object.values(elemente)) {
        if (!v.feld.meta.signal) continue;
        if (v.feld.meta.vr && !nurVorsignal(v.feld.meta)) {
          const vr = vrAmMast(v);
          if (vr !== undefined) setzeVr(v, vr);
          continue;
        }
        if (!nurVorsignal(v.feld.meta)) continue;
        const h = hauptsignalVor(v), vr = vrZu(h?.begriff);
        if (v.vr === vr) continue;
        v.vr = vr;
        log(`Vorsignal ${titel(v)} zeigt ${BEGRIFF[vr]}`, raus(v.cfg.begriffe?.[vr]));
        geaendert(v.feld);
      }
    }

    function setzeVr(e, vr) {
      if (e.vr === vr) return;
      e.vr = vr;
      if (vr) log(`${titel(e)}: Vorsignal zeigt ${BEGRIFF[vr]}`, raus(e.cfg.begriffe?.[vr]));
      geaendert(e.feld);
    }

    // ---------------------------------------------------------- Fahrstraßen
    /** Zweigt der Weg im Planer ab? Dann Hp 2. Ohne Angabe gilt die Lage der Kachel. */
    const zweigtAb = weg => weg.some(s => s.lage && G.istLangsam(felder.get(s.key), s.lage));

    /** Hp 2: der Weg zweigt ab oder endet an einem Zugdeckungssignal (Kurzeinfahrt ohne Durchrutschweg, S. 171). */
    const langsamfahrt = fs => zweigtAb(fs.weg) || istZugdeckung(fs.ziel.el);

    /**
     * Leuchtet der Zusatzanzeiger? Er gehört zu einem Hauptsignal und sagt nur etwas, solange es Fahrt zeigt:
     * Zs 6 bei Fahrt auf das Gegengleis, Zs 3 bei Langsamfahrt, Zs 3v, wenn das Zielsignal Langsamfahrt zeigt.
     */
    function anzeigerAn(f) {
      const signal = netz.signalZuAnzeiger(f), key = schluessel(f);
      const fs = Z.fahrstrassen.find(x => x.art === "zug" && (x.start.el.begriff === "Hp1" || x.start.el.begriff === "Hp2") &&
        (signal ? x.start.el === signal : x.weg.some(s => s.key === key && s.aus === f.meta.richtung)));
      if (!fs) return false;
      if (f.meta.signal === "zs6") return netz.gegengleis(fs.weg);
      if (f.meta.signal === "zs3") return langsamfahrt(fs);
      if (f.meta.signal === "zs3v") return fs.ziel.el?.begriff === "Hp2";
      return true;
    }

    function zielErlaubt(f) {
      return f.meta.art === "signal" ? (f.meta.tasten || []).length > 0 : f.meta.art === "ziel" || !!f.meta.ziel;
    }

    /** wahl: {umfahr: über den Weg, wie die Weichen liegen (UFGT), freigabe: auch in ein Gleis ohne Fahrleitung (FfrT)} */
    function fahrstrasseEinstellen(sf, zf, art, {umfahr = false, freigabe = false} = {}) {
      const name = `${titel(sf.el)} → ${titel(zf.el)}`, d = ablauf("einstellen");
      const nein = text => { d.ende("abgelehnt"); return fehler(text); };
      if (!d("E1", stellenErlaubt())) { d.ende("abgelehnt"); return false; }
      const unpassend = art === "rangier" && !(sf.meta.tasten || []).includes("rt") ? `${titel(sf.el)} hat keine Rangierstraßentaste`
        : istSelbstblock(sf.el) || istZugdeckung(sf.el) ? `${titel(sf.el)} arbeitet selbsttätig – hier beginnt keine Fahrstraße`
        : !zielErlaubt(zf) ? `${titel(zf.el)} ist kein Fahrstraßenziel`
        : art === "zug" && zf.meta.nurRangier ? `${titel(zf.el)} ist nur Ziel für Rangierstraßen – mit der Rangierstraßentaste beginnen`
        : zf.el?.cfg.ohneFahrleitung && !freigabe ? `${titel(zf.el)} hat keine Fahrleitung – erst FfrT allein, dann Start und Ziel`
        : zusatz.fahrstrasseGesperrt(sf, zf);
      if (!d("E2", !unpassend)) return nein(unpassend);
      const vorhanden = Z.fahrstrassen.find(fs => fs.start === sf && fs.ziel === zf && !fs.zug);
      if (d("E3", !!vorhanden)) {        // wiederholen: nach HaGT, nach einem Haltfall oder wenn beim ersten Mal etwas fehlte
        const grund = vorhanden.art !== art ? `hier liegt schon eine ${vorhanden.art === "zug" ? "Zugstraße" : "Rangierstraße"} – erst zurücknehmen`
          : vorhanden.imLauf ? "der Zug ist schon am Signal vorbei – erst auflösen" : !vorhanden.eingelaufen ? "läuft noch ein" : null;
        if (!d("E4", !grund)) return nein(`Fahrstraße ${name}: ${grund}`);
        if (einlaufen(vorhanden, true)) warteAufEinlaufen(vorhanden); else abschliessen(vorhanden);
        geaendert(null);
        d.ende("wiederholt");
        return true;
      }
      let weg = null;
      const hinderer = [];
      for (const r of sf.meta.richtung === "beide" ? ["W", "O"] : [sf.meta.richtung]) {
        if ((weg = suche(sf, zf, r, art, hinderer, umfahr))) { sf.el.richtungAktiv = r; break; }
      }
      if (!d("E5", !!weg)) {
        const n = hinderer.find(h => h.el);
        return nein(`Fahrstraße ${name}: ` + (umfahr ? "so wie die Weichen liegen, führt kein Weg dorthin – erst den Umfahrweg mit WGT vorbereiten" : n ? `eine ${art === "zug" ? "Zugstraße" : "Rangierstraße"} endet am nächsten Hauptsignal – erst bis ${titel(n.el)}, dann von dort weiter`
          : "kein Fahrweg in dieser Richtung"));
      }
      const dweg = art === "zug" ? netz.durchrutschweg(zf, weg, ausfahrtAb(zf)) : [];
      const grund = hindernis(weg, art, sf, zf, dweg);
      if (!d("E6", !grund)) return nein(`Fahrstraße ${name}: ${grund}`);
      // abschnitte: gemeldete Abschnitte im Fahrweg; befahrene: vom Zug der Reihe nach besetzt; gestoert: außer der Reihe;
      // aufgeloest: so viele Abschnitte sind hinter dem Zug schon frei; vorbelegt: beim Einstellen schon besetzt
      const fs = {name, art, weg, start: sf, ziel: zf, festgelegt: false, eingelaufen: false, mangel: null, abschnitte: abschnitteImWeg(weg),
                  zwischen: zwischensignale(weg), ...leererHalter(),
                  befahrene: new Set(), gestoert: new Set(), aufgeloest: 0, vorbelegt: new Set(), imLauf: false};
      Z.fahrstrassen.push(fs);
      log(`${art === "zug" ? "Zugstraße" : "Rangierstraße"} ${name} wird eingestellt`);
      if (dweg.length) {
        const da = Z.dwege.find(w => w.ziel === zf);
        if (da) { da.wartet = false; uhr.clearTimeout(da.uhr); }
        else Z.dwege.push({name: `Durchrutschweg hinter ${titel(zf.el)}`, ziel: zf, weg: dweg, wartet: false, dweg: true, ...leererHalter()});
      }
      warteAufEinlaufen(fs, einlaufen(fs));
      geaendert(null);
      d.ende("laeuftEin");
      return true;
    }

    /** Was eine Fahrstraße oder ein Durchrutschweg außer dem Weg festhält. */
    const leererHalter = () => ({flanken: [], lichter: [], schutz: [], zwieschutz: [], mahnt: []});
    const ausfahrtAb = zf => Z.fahrstrassen.find(fs => fs.start === zf && fs.art === "zug" && !fs.imLauf && !fs.zug);
    const dwegVon = fs => fs.art === "zug" ? Z.dwege.find(w => w.ziel === fs.ziel) : null;

    /** Alle Weichen, Gleissperren und Flankenschutzelemente der Fahrstraße (und ihres Durchrutschwegs) stellen. true: etwas läuft noch. */
    function einlaufen(fs, erneut = false) {
      const dw = dwegVon(fs), halter = [fs, dw].filter(Boolean);
      let laeuft = false, nochmal = 0;
      for (const h of halter) {
        for (const e of h.mahnt.splice(0)) e.mahnt = false;
        for (const s of h.weg) {
          const e = s.lage && !s.frei ? felder.get(s.key).el : null;
          if (!e) continue;
          if (sollLage(e) === s.lage) { if (!erneut && nachstellen(e)) nochmal++; }    // von Hand verstellt merkt der Tisch nicht
          else if (!umstellen(e, s.lage, "fahrstraße")) { mahne(h, e); verschliesse(e); continue; }
          if (e.lauf) laeuft = true;
          verschliesse(e);
        }
      }
      if (E.flankenschutz && fs.art === "zug") {
        for (const h of halter) {
          for (const {e} of h.flanken) { e.flanke?.delete(h); }
          Object.assign(h, {flanken: [], lichter: [], schutz: [], zwieschutz: []});
          const andere = halter.filter(x => x !== h).flatMap(x => x.weg);
          for (const z of flankenSuche(h.weg.filter(s => !s.frei), andere)) if (flankeStellen(h, z)) laeuft = true;
        }
        const liste = halter.flatMap(h => h.flanken).filter(f => f.e.flanke?.size);
        if (liste.length && !erneut) log(`Flankenschutz: ${liste.map(f => `${titel(f.e)} ${f.lage}`).join(", ")}`);
      }
      if (nochmal) log(`${nochmal} ${nochmal === 1 ? "Weiche lag schon richtig, ihr Befehl ging" : "Weichen lagen schon richtig, ihre Befehle gingen"} trotzdem noch einmal hinaus`);
      return laeuft;
    }

    function warteAufEinlaufen(fs, laeuft = true) {
      uhr.clearTimeout(fs.einlaufUhr);
      fs.eingelaufen = false;
      fs.einlaufUhr = uhr.setTimeout(() => { if (Z.fahrstrassen.includes(fs)) abschliessen(fs); }, laeuft ? LAUFZEIT + 200 : 350);
    }

    /** Verschlossen ist ein Element, solange eine Fahrstraße oder ein Durchrutschweg es in seiner Lage braucht. */
    function verschliesse(e) {
      const key = schluessel(e.feld);
      e.verschlossen = [...Z.fahrstrassen, ...Z.dwege].some(h => h.weg.some(s => s.key === key && s.lage && !s.frei && s.lage === sollLage(e)));
    }

    /**
     * Bedingungen einer Fahrstraße in der Reihenfolge des Ablaufdiagramms „festlegen“: finde(fs, halter) liefert das erste
     * Element, an dem es fehlt, text(…) den Grund. `halter`: die Fahrstraße und ihr Durchrutschweg. Eine Rangierstraße
     * braucht nur ihre Weichen (nurZug fehlt).
     */
    const BEDINGUNGEN = [
      {knoten: "F1", text: e => `${titel(e)} liegt nicht richtig`,
       finde: (_fs, halter) => halter.flatMap(h => h.weg).filter(s => s.lage && !s.frei)
         .map(s => ({e: felder.get(s.key).el, lage: s.lage})).find(({e, lage}) => e && (e.lauf || e.lage !== lage))?.e},
      {knoten: "F3", nurZug: true, text: s => `${s.imDweg ? "Durchrutschweg" : "Fahrweg"} besetzt oder unbekannt`,
       finde: (fs, halter) => halter.flatMap(h => h.weg.map(s => ({key: s.key, frei: s.frei, imDweg: h !== fs})).slice(h === fs ? 1 : 0))
         .find(s => !s.frei && besetzt(s.key))},
      {knoten: "F4", nurZug: true, text: e => `Flankenschutz fehlt (${titel(e)})`,
       finde: (_fs, halter) => (halter.flatMap(h => h.flanken).find(f => !(f.nachlauf && f.e.lauf === f.lage) && (f.e.lauf || f.e.lage !== f.lage)) ||
         halter.flatMap(h => h.lichter).find(l => l.e.begriff !== "Hp0"))?.e},
      {knoten: "F5", nurZug: true, text: ({key}) => { const f = felder.get(key); return `Schutzabschnitt besetzt (Feld ${f.x + 1}/${f.y + 1})`; },
       finde: (_fs, halter) => halter.flatMap(h => h.schutz).find(schutzBesetzt)},
    ];

    /**
     * Was der Fahrstraße noch oder nicht mehr fehlt (Text), sonst null. Dieselbe Prüfung gilt beim Festlegen und danach
     * dauernd, solange das Signal Fahrt zeigt. `d` meldet die Entscheidungen.
     */
    function mangel(fs, d = (_k, wert) => wert) {
      const halter = [fs, dwegVon(fs)].filter(Boolean), zug = fs.art === "zug";
      for (const b of BEDINGUNGEN) {
        if (b.nurZug && !zug) break;
        const woran = b.finde(fs, halter);
        if (d(b.knoten, !!woran)) return b.text(woran);
        if (b.knoten === "F1") d("F2", zug);
      }
      return null;
    }

    /** Die Weichen liegen: festlegen und das Signal stellen – oder sagen, was fehlt. */
    function abschliessen(fs) {
      const sf = fs.start, d = ablauf("festlegen");
      if (anlageFehlt()) {                       // erst wenn die Anlage wieder da ist; dann zählt, wie die Weichen wirklich liegen
        uhr.clearTimeout(fs.einlaufUhr);
        fs.einlaufUhr = uhr.setTimeout(() => { if (Z.fahrstrassen.includes(fs)) abschliessen(fs); }, 1000);
        return;
      }
      fs.eingelaufen = true;
      fs.wartetSperre = fs.wartetBue = false;
      const fehlt = mangel(fs, d);
      if (fehlt) {
        fs.mangel = fehlt;
        log(`Fahrstraße ${fs.name} ${fs.festgelegt ? "festgelegt" : "eingelaufen, aber nicht festgelegt"} – ${fehlt}, ${titel(sf.el)} bleibt Halt. ` +
            `Beheben und Start + Ziel wiederholen${fs.festgelegt ? "" : " oder mit FRT zurücknehmen"}`, null, "fehler");
        geaendert(null);
        return d.ende("unvollstaendig");
      }
      fs.mangel = null;
      if (fs.art === "zug" && d("F6", fs.ziel.el?.sperre === "wirksam")) {
        fs.wartetSperre = true;
        log(`Fahrstraße ${fs.name}: Ausfahrsperre – ${titel(sf.el)} kommt von selbst, wenn der Zug voraus geräumt hat`);
        geaendert(null);
        return d.ende("wartet");
      }
      fs.festgelegt = true;
      sf.el.festgelegt = true;
      sf.el.festArt = fs.art;
      if (fs.art === "zug") sf.el.letztesZiel = schluessel(fs.ziel);
      for (const s of fs.weg) {
        const n = felder.get(s.key);
        if (n.meta.art === "bue" && n.el) zusatz.bueStellen(n.el, true);
      }
      if (fs.art === "zug") selbsttaetig.festgelegt(fs.ziel.el, fs);
      for (const {a} of fs.abschnitte) if (abschnittZustand(a) !== false) fs.vorbelegt.add(a.id);
      for (const s of fs.zwischen) if (!s.frei) setzeBegriff(felder.get(s.key).el, "Sh1");
      fs.wartetBue = d("F7", !fs.imLauf && fs.weg.some(s => !s.frei && felder.get(s.key).el?.schliesst));
      if (fs.wartetBue) {
        log(`Fahrstraße ${fs.name}: ${titel(sf.el)} kommt von selbst, wenn der Bahnübergang geschlossen ist`);
        ueberwachen();
        geaendert(null);
        return d.ende("wartetBue");
      }
      setzeBegriff(sf.el, fs.art === "rangier" ? "Sh1" : langsamfahrt(fs) ? "Hp2" : "Hp1");
      planeBefahren(fs);
      ueberwachen();
      geaendert(null);
      d.ende("gestellt");
    }

    // ---------------------------------------------------------- Dauerüberwachung
    const selbsttaetig = S.erzeuge({gleisVoraus, besetzt, setzeBegriff, ablauf, log, titel, geaendert, uhr, kommtFrei: abschliessen,
      darf: () => !anlageFehlt(),
      strassenZu: e => Z.fahrstrassen.filter(fs => fs.ziel === e.feld && fs.art === "zug"), erinnern: ms => uhr.setTimeout(ueberwachen, ms)});
    const zusatz = ZT.erzeuge({Z, felder, elemente, selbsttaetig, gleisVoraus, belegung, setzeBegriff, ersatzsignal, raus, ziele, lagemeldung, log, fehler, titel, geaendert, uhr,
      bueZu: () => { for (const fs of [...Z.fahrstrassen]) if (fs.wartetBue) abschliessen(fs); },
      melderBesetzt: key => (abschnitteAn.get(key) || []).some(a => ![undefined, false].includes(abschnittZustand(a))),
      bereit: () => !(ausgabe && !anlageBereit) && !gesperrt(),
      kaeme: (sf, zf) => { const z = ziele(schluessel(sf)).find(q => q.key === schluessel(zf)); return !!z?.frei; },
      einstellen: (sf, zf) => fahrstrasseEinstellen(sf, zf, "zug")});
    Object.assign(HANDLUNGEN, zusatz.handlungen);
    Object.assign(ALLEIN, zusatz.allein);
    let inUeberwachung = false, nocheinmal = false;
    /**
     * Nach jeder Änderung an Besetzung, Lagen und Signalen: Ein Signal auf Fahrt fällt auf Halt, sobald seiner Zugstraße etwas
     * fehlt. Danach die selbsttätigen Einrichtungen: Ausfahrsperre, Selbstblock- und Zugdeckungssignale.
     */
    function ueberwachen() {
      if (inUeberwachung) { nocheinmal = true; return; }
      inUeberwachung = true;
      let runden = 0;
      do {
        nocheinmal = false;
        for (const fs of [...Z.fahrstrassen]) ueberwacheFahrstrasse(fs);
        selbsttaetig.pruefe(elemente);
        zusatz.pruefe();
      } while (nocheinmal && ++runden < 20);
      inUeberwachung = false;
    }

    function ueberwacheFahrstrasse(fs) {
      const s = fs.start.el, d = ablauf("ueberwachen");
      if (!d("M1", fs.art === "zug" && fs.festgelegt && !fs.imLauf && !fs.zug && /^Hp[12]$/.test(s.begriff || ""))) return d.ende("nichts");
      const zeigtHalt = t => {
        const e = felder.get(t.key).el;
        return istZugdeckung(e) && giltInRichtung(e.feld, t.aus) ? e.begriff !== "Kl" : fs.zwischen.includes(t) && e.begriff !== "Sh1";
      };
      const halt = fs.weg.slice(1, -1).find(t => !t.frei && zeigtHalt(t)), signal = halt && felder.get(halt.key).el;
      const fehlt = d("M2", !!signal) ? `${titel(signal)} am Fahrweg zeigt Halt` : mangel(fs);
      if (!signal && !d("M3", !!fehlt)) return d.ende("bleibt");
      setzeBegriff(s, "Hp0");
      fs.mangel = fehlt;
      Z.stoerung.S = true;
      log(`${titel(s)} fällt auf Halt – ${fehlt}`, null, "fehler");
      d.ende("halt");
    }

    // ---------------------------------------------------------- Durchrutschweg (cfg.durchrutschweg = Felder hinter dem Zielsignal)
    function durchrutschwegLoesen(dw, text) {
      uhr.clearTimeout(dw.uhr);
      dw.weg.forEach(s => freigeben(dw, s));
      Z.dwege.splice(Z.dwege.indexOf(dw), 1);
      for (const e of dw.mahnt) mahnungPruefen(e);
      if (text) log(`${dw.name} ${text}`);
      geaendert(null);
    }

    /** DRGT allein, dann FRT + Zieltaste: erst, wenn die Einfahrzugstraße hinter dem Zug aufgelöst oder zurückgenommen ist. */
    function durchrutschwegZuruecknehmen(e) {
      const dw = Z.dwege.find(w => w.ziel === e.feld);
      if (!dw) return fehler(`DRGT: hinter ${titel(e)} ist kein Durchrutschweg gesichert`);
      if (Z.fahrstrassen.some(fs => fs.ziel === e.feld && fs.art === "zug")) return fehler(`${dw.name}: die Einfahrzugstraße ist noch eingestellt – erst muss der Zug angekommen sein`);
      durchrutschwegLoesen(dw, "zurückgenommen (DRGT)");
      return true;
    }
    function durchrutschwegHilfsweise(e) {
      const dw = Z.dwege.find(w => w.ziel === e.feld);
      if (!dw) return fehler(`DHT: hinter ${titel(e)} ist kein Durchrutschweg gesichert`);
      for (const fs of Z.fahrstrassen) if (fs.ziel === e.feld && fs.art === "zug" && !haltGestellt(fs, "DHT")) return false;
      for (const fs of Z.fahrstrassen) if (fs.ziel === e.feld && fs.art === "zug") setzeBegriff(fs.start.el, "Hp0");
      durchrutschwegLoesen(dw, "hilfsweise aufgelöst (DHT, gezählt)");
      return true;
    }

    /** Was die Fahrstraße ausschließt (Text), sonst null: eine andere Fahrstraße, ein Durchrutschweg oder eine Flanke. */
    function hindernis(weg, art, sf = null, zf = null, dweg = []) {
      const letzt = weg.length - 1;
      const fort = art === "zug" && zf && erlaubnisseAuf(weg, zf).find(e => e.erlaubnis === "abgegeben");
      if (fort) return `${titel(fort)} ist an den Nachbarn abgegeben – erst zurückholen (EaGT + Taste im Erlaubnisfeld)`;
      const andereEbene = (n, s, t) => n.meta.art === "ueberfuehrung" && t.v !== s.v;
      for (const [i, s] of [...weg, ...dweg].entries()) {
        const n = felder.get(s.key), imDweg = i > letzt;
        const zu = i > 0 && i < letzt && zusatz.signalGesperrt(n, s.aus);
        if (zu) return zu;
        // Das Signalfeld am Übergang darf Ziel der einen und Start der nächsten Fahrstraße sein;
        // auf einer Überführung stören sich nur Fahrstraßen auf derselben Ebene
        const fremd = Z.fahrstrassen.some(fs => fs.weg.some((t, j) => t.key === s.key && !t.frei && !andereEbene(n, s, t) &&
          !(i === 0 && j === fs.weg.length - 1) && !(i === letzt && j === 0) &&
          !(imDweg && fs.start === zf && fs.art === "zug" && t.v === s.v)));          // die Ausfahrt liegt über dem Durchrutschweg
        if (fremd) return `Feld ${n.x + 1}/${n.y + 1} liegt schon in einer Fahrstraße`;
        const dw = Z.dwege.find(w => w.ziel !== zf && w.weg.some(t => t.key === s.key && !t.frei && !andereEbene(n, s, t) &&
          !(art === "zug" && w.ziel === sf && t.v === s.v)));
        if (dw) return `der ${dw.name} liegt im Weg`;
        if (s.lage && n.el?.flanke?.size && n.el.flankeLage !== s.lage) {
          return `${titel(n.el)} sichert die Flanke von ${[...n.el.flanke][0].name}`;
        }
      }
      return null;
    }

    /** Käme die Fahrstraße jetzt sicher auf Fahrt? Für die Automatik, ohne etwas zu stellen. */
    function kaemeAufFahrt(weg, art, sf, zf) {
      if (zusatz.fahrstrasseGesperrt(sf, zf) || zf.el?.cfg.ohneFahrleitung) return false;
      const dweg = art === "zug" ? netz.durchrutschweg(zf, weg, ausfahrtAb(zf)) : [], alle = [...weg, ...dweg];
      if (hindernis(weg, art, sf, zf, dweg)) return false;
      const fest = s => { const e = s.lage && felder.get(s.key).el; return e && sollLage(e) !== s.lage && (e.gesperrt || e.schluessel || besetzt(s.key)); };
      if (alle.some(fest)) return false;
      if (art !== "zug") return true;
      if (alle.some((s, i) => i > 0 && besetzt(s.key)) || zf.el?.sperre === "wirksam") return false;
      return !E.flankenschutz || flankenSuche(alle).every(z => !z.schutz.some(schutzBesetzt) &&
        (z.signal ? z.signal.begriff === "Hp0" : (z.e.flanke?.size && z.e.flankeLage !== z.lage) || !flankenGrund(z)));
    }

    /**
     * Ohne Gleisfreimeldung: nach `zeitAufloesung` s gilt die Fahrstraße als befahren. Ausleuchtung und Verschlüsse
     * lösen auf, das Signal bleibt auf Fahrt – der Zug fährt vielleicht noch. Die Starttaste allein (oder HaGT +
     * Starttaste) stellt es dann auf Halt.
     */
    function planeBefahren(fs) {
      if (!(E.zeitAufloesung > 0) || fs.abschnitte.length) return;   // mit Gleismeldern löst der Zug selbst auf
      uhr.clearTimeout(fs.befahren);
      const sekunden = E.zeitAufloesung;
      fs.befahren = uhr.setTimeout(function los() {
        if (!Z.fahrstrassen.includes(fs)) return;
        if (gesperrt() || (ausgabe && !anlageBereit) || fs.zug) { fs.befahren = uhr.setTimeout(los, 1000); return; }
        const s = fs.start.el, fahrt = s?.begriff && s.begriff !== "Hp0";
        entfernen(fs, {signalBleibt: true});
        log(`${fs.name}: nach ${sekunden} s als befahren angenommen, Fahrstraße aufgelöst` +
            (fahrt ? ` – ${titel(s)} bleibt auf Fahrt, Starttaste drücken stellt es auf Halt` : ""));
      }, sekunden * 1000);
    }

    function freigeben(fs, s) {
      if (s.frei) return;
      s.frei = true;
      if (!fs.dweg) Z.besetzt.delete(s.key);
      const n = felder.get(s.key);
      if (s.lage && n.el) { verschliesse(n.el); if (!n.el.verschlossen) mahnungPruefen(n.el); }
      for (const fl of fs.flanken.filter(x => x.seg === s)) {
        if (!fl.e.flanke?.delete(fs)) continue;
        if (!fl.e.flanke.size) { zwieschutzNachstellen(fl.e); mahnungPruefen(fl.e); }
        geaendert(fl.e.feld);
      }
      for (const k of ["flanken", "lichter", "schutz", "zwieschutz"]) fs[k] = fs[k].filter(x => x.seg !== s);
      // Fährt der Zug aus, löst er den Durchrutschweg unter seiner Ausfahrzugstraße mit auf
      if (!fs.dweg && (fs.imLauf || fs.zug)) {
        const dw = Z.dwege.find(w => w.ziel === fs.start);
        dw?.weg.filter(t => t.key === s.key).forEach(t => freigeben(dw, t));
      }
      if (fs.zwischen?.includes(s) && n.el?.begriff === "Sh1") setzeBegriff(n.el, "Hp0");
      if (n.meta.art === "bue" && n.el && !fs.dweg) zusatz.bueStellen(n.el, false);
    }

    /** Fahrstraße auflösen; mit signalBleibt bleibt das Startsignal auf Fahrt und wartet auf seine Starttaste. */
    function entfernen(fs, {signalBleibt = false} = {}) {
      uhr.clearTimeout(fs.befahren);
      uhr.clearTimeout(fs.einlaufUhr);
      const s = fs.start.el, gefahren = fs.imLauf || fs.zug || signalBleibt;
      // Ist hinter dem Zug schon die nächste Fahrstraße ab diesem Signal eingestellt, gehört es ihr
      const weitere = Z.fahrstrassen.some(x => x !== fs && x.start === fs.start);
      if (!weitere) {
        if (!signalBleibt) setzeBegriff(s, "Hp0");
        else if (s.begriff && s.begriff !== "Hp0") s.fahrtOhneFahrstrasse = true;
        s.festgelegt = false;
      }
      fs.weg.forEach(s => freigeben(fs, s));
      Z.fahrstrassen.splice(Z.fahrstrassen.indexOf(fs), 1);
      for (const e of fs.mahnt) mahnungPruefen(e);
      const ziel = fs.ziel.el;
      if (fs.art === "zug") selbsttaetig.ausfahrtVorbei(ziel, fs, fs.imLauf || fs.zug);
      if (gefahren) {
        const alt = Z.dwege.find(w => w.ziel === fs.start), dw = dwegVon(fs);
        if (alt) durchrutschwegLoesen(alt, "mit der Ausfahrt aufgelöst");
        if (dw && !Z.fahrstrassen.some(x => x.ziel === fs.ziel && x.art === "zug")) {
          dw.wartet = true;                           // Zug im Zielabschnitt
          if (E.durchrutschwegZeit > 0) dw.uhr = uhr.setTimeout(function los() {
            if (anlageFehlt()) { dw.uhr = uhr.setTimeout(los, 1000); return; }
            if (Z.dwege.includes(dw) && !Z.fahrstrassen.some(x => x.start === dw.ziel && x.art === "zug")) durchrutschwegLoesen(dw, "selbsttätig aufgelöst");
          }, E.durchrutschwegZeit * 1000);
        }
        if (fs.art === "zug") selbsttaetig.angekommen(ziel);
      }
      ueberwachen();
      geaendert(null);
    }

    /** FRT oder FHT + Start- oder Zieltaste: die ganze Fahrstraße. Ihr Durchrutschweg bleibt und wird gesondert zurückgenommen. */
    function aufloesen(e, kz) {
      const f = e.feld, d = ablauf("aufloesen"), nein = text => { d.ende("abgelehnt"); return fehler(text); };
      const fs = Z.fahrstrassen.find(x => x.start === f && !x.zug) || Z.fahrstrassen.find(x => x.ziel === f && !x.zug);
      if (!d("X1", !!fs)) return nein(`${kz}: an ${titel(e)} beginnt oder endet keine Fahrstraße`);
      if (d("X2", kz === "FRT") && d("X3", fs.art === "zug" && fs.festgelegt)) {
        return nein(`${fs.name} ist festgelegt – FRT geht nur vorher. Hilfsweise: HaGT + Signaltaste, dann FHT + Signaltaste`);
      }
      if (!d("X4", haltGestellt(fs, kz))) { d.ende("abgelehnt"); return false; }
      const imLauf = fs.imLauf;
      fs.imLauf = false;                      // von Hand aufgelöst ist nicht ausgefahren: Durchrutschwege bleiben
      const sperre = fs.ziel.el?.sperre;
      entfernen(fs);
      if (imLauf && sperre) fs.ziel.el.sperre = sperre;
      log(`Fahrstraße ${fs.name} ${kz === "FRT" ? "zurückgenommen (FRT)" : "hilfsweise aufgelöst (FHT, gezählt)"}`);
      d.ende("aufgeloest");
      return true;
    }

    /** FRT oder FHT + Weichen- oder Gleistaste: nur dieses Element lösen. Liegt nichts Bedienbares mehr darin, ist die Fahrstraße weg. */
    function teilaufloesen(e, kz) {
      const key = schluessel(e.feld);
      const fs = Z.fahrstrassen.find(x => !x.zug && x.weg.some(s => s.key === key && !s.frei));
      if (!fs) return fehler(`${kz}: ${titel(e)} liegt in keiner Fahrstraße`);
      if (kz === "FRT" && fs.art === "zug" && fs.festgelegt) return fehler(`${fs.name} ist festgelegt – einzeln nur mit FHT`);
      if (!haltGestellt(fs, kz)) return false;
      if (fs.start.el.begriff !== "Hp0") setzeBegriff(fs.start.el, "Hp0");
      fs.weg.filter(s => s.key === key).forEach(s => freigeben(fs, s));
      log(`${titel(e)} aus ${fs.name} ${kz === "FRT" ? "zurückgenommen (FRT)" : "hilfsweise aufgelöst (FHT, gezählt)"}`);
      const bedienbar = s => { const m = felder.get(s.key).meta; return m.lagen || m.gleistaste; };
      if (!fs.weg.some(s => !s.frei && bedienbar(s))) entfernen(fs);
      else aufloesenHinterZug(fs);
      geaendert(null);
      return true;
    }

    /**
     * Grundstellung: alle Weichen in ihre Grundlage, alle Signale auf Halt – und jeden Befehl senden, auch wenn der
     * Tisch meint, es liege schon so. Nur ohne eingestellte Fahrstraße.
     */
    function grundstellung() {
      if (!stellenErlaubt()) return false;
      if (Z.dwege.length) return fehler(`Grundstellung: erst den ${Z.dwege[0].name} zurücknehmen`);
      if (Z.fahrstrassen.length) return fehler(`Grundstellung: erst alle Fahrstraßen auflösen (${Z.fahrstrassen.length} eingestellt)`);
      let weichen = 0, signale = 0;
      const nicht = [];
      for (const e of Object.values(elemente)) {
        const m = e.feld.meta;
        if (m.lagen && m.art !== "bue") {
          const grund = e.cfg.grundstellung || m.lagen[0];
          if (e.schluessel || (e.gesperrt && e.lage !== grund)) { nicht.push(`${titel(e)} (${e.schluessel ? "Schlüssel" : "gesperrt"})`); continue; }
          if (e.lage !== grund) { if (umstellen(e, grund)) weichen++; else nicht.push(titel(e)); }
          else if (nachstellen(e)) weichen++;
        }
        if (m.art === "signal" && e.begriff && !istSelbstblock(e) && !istZugdeckung(e)) {
          e.ersatzBis = 0;
          e.fahrtOhneFahrstrasse = false;
          if (e.begriff !== "Hp0") setzeBegriff(e, "Hp0");
          else raus(e.cfg.begriffe?.Hp0);
          signale++;
        }
      }
      aktualisiereVorsignale();
      log(`Grundstellung: ${weichen} Weichen und ${signale} Signale gestellt` + (nicht.length ? ` – nicht gestellt: ${nicht.join(", ")}` : ""),
          null, nicht.length ? "fehler" : undefined);
      geaendert(null);
      return true;
    }

    /** Demo: der Zug fährt die zuletzt eingestellte Fahrstraße ab und löst sie hinter sich auf. */
    function zugfahrt() {
      const fs = [...Z.fahrstrassen].reverse().find(x => x.festgelegt && !x.wartetBue && !x.zug);
      if (!fs) return fehler("Keine festgelegte Fahrstraße – erst Start- und Zieltaste drücken");
      fs.zug = true;
      log(`Zugfahrt über ${fs.name}`);
      let i = 0;
      const schritt = () => {
        if (!Z.fahrstrassen.includes(fs)) return;
        if (i < fs.weg.length) {
          Z.besetzt.add(fs.weg[i].key);
          if (i === (fs.art === "zug" ? 1 : 3)) { setzeBegriff(fs.start.el, "Hp0"); fs.start.el.festgelegt = false; }   // Signalhaltfall
          if (i >= 2) freigeben(fs, fs.weg[i - 2]);
          i++;
          ueberwachen();
          geaendert(null);
          return uhr.setTimeout(schritt, 600);
        }
        fs.weg.slice(0, -1).forEach(s => freigeben(fs, s));
        geaendert(null);
        uhr.setTimeout(() => { entfernen(fs); log(`Zug am Ziel – Fahrstraße ${fs.name} aufgelöst`); }, 1500);
      };
      schritt();
      return true;
    }

    // ---------------------------------------------------------- Simulierte Züge (zuege.js, Probebetrieb)
    /** Ein Zug belegt das Feld. Seine Fahrstraßen: das Startsignal fällt auf Halt, sobald er daran vorbei ist. */
    function zugBelegt(key, strassen) {
      const neu = !Z.besetzt.has(key);
      Z.besetzt.add(key);
      for (const fs of strassen) {
        if (!Z.fahrstrassen.includes(fs) || !fs.weg.some((s, i) => i > 0 && s.key === key)) continue;
        if (!fs.zug && fs.art === "zug") { setzeBegriff(fs.start.el, "Hp0"); fs.start.el.festgelegt = false; }
        fs.zug = fs.imLauf = true;
      }
      if (neu) ueberwachen();
      if (neu) geaendert(felder.get(key));
    }

    /** Der Zug hat das Feld geräumt: in seinen Fahrstraßen lösen sich dieses Feld und alle davor auf. */
    function zugFrei(key, strassen) {
      Z.besetzt.delete(key);
      for (const fs of strassen) {
        const i = fs.weg.findIndex(s => s.key === key && !s.frei);
        if (fs.zug && i >= 0 && Z.fahrstrassen.includes(fs)) fs.weg.slice(0, i + 1).forEach(s => freigeben(fs, s));
        if (fs.zug && i > 0 && fs.art === "rangier" && fs.start.el.begriff === "Sh1") setzeBegriff(fs.start.el, "Hp0");   // letzte Achse vorbei
      }
      ueberwachen();
      geaendert(null);
    }

    /** Fahrstraße auflösen, wenn der Zug am Ziel ist und keine Weiche mehr unter sich hat. true: sie ist weg. */
    function zugAmZiel(fs, sofort = false) {
      if (!Z.fahrstrassen.includes(fs)) return true;
      if (!sofort && (!fs.amZiel || fs.weg.some(s => s.lage && !s.frei))) return false;
      entfernen(fs);
      log(sofort ? `Fahrstraße ${fs.name} aufgelöst` : `Zug am Ziel – Fahrstraße ${fs.name} aufgelöst`);
      return true;
    }

    /** Die Fahrstraße ab diesem Signal; mit `auchLaufend` auch eine, deren Weichen noch laufen. */
    const strasseAb = (key, auchLaufend = false) =>
      Z.fahrstrassen.find(fs => fs.start === felder.get(key) && !fs.zug && (fs.festgelegt || auchLaufend)) || null;

    /** Liegt das Feld in einer Fahrstraße, die nicht zu `eigene` gehört? Ihr Startfeld darf man anfahren. */
    const fremdeStrasse = (key, v, eigene) => Z.fahrstrassen.some(fs => !eigene.includes(fs) && fs.weg.some((s, i) => i > 0 &&
      s.key === key && !s.frei && !(felder.get(key).meta.art === "ueberfuehrung" && s.v !== v)));

    /** Mögliche Ziele ab einem Signal: [{key, art, frei}]; Hauptsignale für Zugstraßen, Sperrsignale für Rangierstraßen. */
    function ziele(key) {
      const sf = felder.get(key), art = istHauptsignal(sf.meta) ? "zug" : "rangier", liste = [];
      if (art === "rangier" && !(sf.meta.tasten || []).includes("rt")) return liste;
      for (const zf of felder.values()) {
        if (zf === sf || !zielErlaubt(zf) || (art === "zug" && zf.meta.nurRangier)) continue;
        const weg = (sf.meta.richtung === "beide" ? ["W", "O"] : [sf.meta.richtung]).map(r => suche(sf, zf, r, art)).find(Boolean);
        if (weg) liste.push({key: schluessel(zf), art, abzweig: zweigtAb(weg), laenge: weg.length, frei: kaemeAufFahrt(weg, art, sf, zf)});
      }
      return liste;
    }

    /** Quadratischer Fahrstraßenfestlegemelder am Startsignal: nur Zugstraßen werden festgelegt (Buch S. 112, 133). */
    const festlegemelder = f => !!f.el?.festgelegt && f.el.festArt !== "rangier";

    /**
     * Runder Durchrutschwegmelder am Zielsignal (Buch S. 97, 116): "ruhe", sobald die Zugstraße eingelaufen ist und bis der
     * Durchrutschweg auflöst; "blinkt", solange nach der Ankunft die Verzögerungszeit läuft; sonst null.
     */
    function durchrutschwegmelder(f) {
      const dw = Z.dwege.find(w => w.ziel === f);
      if (!dw) return null;
      if (dw.wartet) return E.durchrutschwegZeit > 0 ? "blinkt" : "ruhe";
      const hin = Z.fahrstrassen.filter(fs => fs.ziel === f && fs.art === "zug");
      return !hin.length || hin.some(fs => fs.eingelaufen) ? "ruhe" : null;
    }

    const START_ROLLEN = ["zt", "rt"];
    /** Für die Statuszeile: was als erste Taste wartet. */
    function auswahlText() {
      const a = Z.auswahl;
      if (!a) return null;
      if (a.gt) return a.gt;
      const e = felder.get(a.feld)?.el;
      return (START_ROLLEN.includes(a.rolle) ? "Start " : "") + titel(e);
    }

    /** Für die Statuszeile: welche Taste als Nächstes gemeint ist – aus derselben Tabelle, die sie ausführt. */
    const TASTE_AN = {weiche: "Weichentaste", signal: "Starttaste am Signal", ziel: "Zieltaste", gleis: "Gleistaste", bue: "Taste am Bahnübergang", erlaubnis: "Erlaubnistaste"};
    function naechsteTaste() {
      const a = Z.auswahl;
      if (!a) return null;
      if (!a.gt) return START_ROLLEN.includes(a.rolle) ? "Zieltaste" : "Gruppentaste";
      if (VORWAHL[a.gt]) return "Starttaste";
      if (a.gt === "DRGT") return "Taste FRT";
      const an = HANDLUNGEN[a.gt]?.an;
      return an ? an.map(x => TASTE_AN[x]).join(" oder ") : "Taste";
    }

    // ---------------------------------------------------------- Schnappschuss (für den Server und mitlesende Tablets)
    /** Dynamische Felder eines Elements, die so übernommen werden; Zeiten (ersatzBis, zeigeBis) gehen als Rest in ms. */
    const EL_FELDER = ["lage", "lauf", "begriff", "vr", "verschlossen", "gesperrt", "festgelegt", "festArt", "geschlossen",
                       "erlaubnis", "fahrtOhneFahrstrasse", "flankeLage", "richtungAktiv", "mahnt", "schluessel", "sperre", "gehalten",
                       "signalSperre", "strassenSperre", "sb", "dauerzu", "schliesst"];
    let schnappNr = 0;

    /**
     * Alles, was die Darstellung braucht, als reines JSON (keine Sets, Maps, Zeitgeber, Verweise): Elementzustand,
     * Fahrstraßen samt Fahrweg, Besetzt, Melderkanäle, Zählwerke, Gleisspannung, Komfort, wartende erste Taste.
     * `nr` steigt mit jedem Aufruf. Gegenstück: uebernehme().
     */
    function schnappschuss() {
      const jetzt = uhr.jetzt(), rest = t => t > jetzt ? Math.round(t - jetzt) : 0;
      const halter = [...Z.fahrstrassen, ...Z.dwege], indexVon = h => halter.indexOf(h);
      const els = {};
      for (const [id, e] of Object.entries(elemente)) {
        const o = {};
        for (const k of EL_FELDER) if (e[k] !== undefined) o[k] = k === "sb" && e.sb ? {...e.sb} : e[k];
        if (e.flanke?.size) o.flanke = [...e.flanke].map(indexVon).filter(i => i >= 0);
        if (rest(e.ersatzBis)) o.ersatzRest = rest(e.ersatzBis);
        if (rest(e.zeigeBis)) o.zeigeRest = rest(e.zeigeBis);
        els[id] = o;
      }
      return {
        nr: ++schnappNr,
        elemente: els,
        fahrstrassen: Z.fahrstrassen.map(fs => ({
          name: fs.name, art: fs.art, festgelegt: fs.festgelegt, eingelaufen: fs.eingelaufen, mangel: fs.mangel, zug: !!fs.zug, imLauf: fs.imLauf, aufgeloest: fs.aufgeloest,
          wartetBue: !!fs.wartetBue, start: schluessel(fs.start), ziel: schluessel(fs.ziel), weg: fs.weg.map(s => ({...s})),
          zwischen: (fs.zwischen || []).map(s => fs.weg.indexOf(s)),
          befahrene: [...fs.befahrene], gestoert: [...fs.gestoert], vorbelegt: [...fs.vorbelegt],
          abschnitte: fs.abschnitte.map(x => ({id: x.a.id, bis: x.bis})),
          flanken: fs.flanken.map(f => ({seg: fs.weg.indexOf(f.seg), e: f.e.id, lage: f.lage})),
        })),
        dwege: Z.dwege.map(w => ({name: w.name, ziel: schluessel(w.ziel), wartet: w.wartet, weg: w.weg.map(s => ({...s}))})),
        besetzt: [...Z.besetzt], kanaele: {...Z.kanaele}, zaehler: {...Z.zaehler},
        lagemeldungDauernd: Z.lagemeldungDauernd, gleisspannung: Z.gleisspannung, angehalten: Z.angehalten, komfort: Z.komfort,
        stoerung: {...Z.stoerung}, nacht: Z.nacht, helligkeit: Z.helligkeit,
        auswahl: Z.auswahl ? {...Z.auswahl} : null,
        anlage: {bereit: anlageBereit, grund: anlageGrund},
        einstellungen: {...E},
      };
    }

    /**
     * Einen Schnappschuss übernehmen, ohne Logik: nichts wird gesendet, kein Zeitgeber startet. Der Aufbau (Felder,
     * Elemente) kommt aus dem eigenen Spurplan; unbekannte Elemente im Schnappschuss werden übergangen.
     * Zeichnet danach alles neu (geaendert(null), status()).
     */
    function uebernehme(snap) {
      if (!snap || typeof snap !== "object") return false;
      const jetzt = uhr.jetzt();
      Object.assign(E, EINSTELLUNGEN, snap.einstellungen || {});
      Z.fahrstrassen.length = 0;
      for (const o of snap.fahrstrassen || []) {
        const start = felder.get(o.start), ziel = felder.get(o.ziel);
        if (!start || !ziel) continue;
        const weg = (o.weg || []).map(s => ({...s}));
        const fs = {name: o.name, art: o.art, weg, start, ziel, festgelegt: !!o.festgelegt, eingelaufen: !!o.eingelaufen, mangel: o.mangel ?? null, ...leererHalter(), zug: !!o.zug, imLauf: !!o.imLauf, wartetBue: !!o.wartetBue,
                    aufgeloest: o.aufgeloest || 0, befahrene: new Set(o.befahrene), gestoert: new Set(o.gestoert), vorbelegt: new Set(o.vorbelegt),
                    abschnitte: (o.abschnitte || []).filter(x => abschnitte[x.id]).map(x => ({a: abschnitte[x.id], bis: x.bis})),
                    zwischen: (o.zwischen || []).map(i => weg[i]).filter(Boolean),
                    flanken: (o.flanken || []).filter(f => weg[f.seg] && elemente[f.e]).map(f => ({seg: weg[f.seg], e: elemente[f.e], lage: f.lage}))};
        Z.fahrstrassen.push(fs);
      }
      Z.dwege.length = 0;
      for (const o of snap.dwege || []) if (felder.get(o.ziel)) {
        Z.dwege.push({name: o.name, ziel: felder.get(o.ziel), wartet: !!o.wartet, weg: (o.weg || []).map(s => ({...s})), dweg: true, ...leererHalter()});
      }
      const halter = [...Z.fahrstrassen, ...Z.dwege];
      for (const [id, e] of Object.entries(elemente)) {
        const o = snap.elemente?.[id];
        if (!o) continue;
        for (const k of EL_FELDER) if (k in o) e[k] = o[k]; else delete e[k];
        e.ersatzBis = o.ersatzRest ? jetzt + o.ersatzRest : 0;
        e.zeigeBis = o.zeigeRest ? jetzt + o.zeigeRest : 0;
        delete e.flanke;
        if (o.flanke?.length) e.flanke = new Set(o.flanke.map(i => halter[i]).filter(Boolean));
      }
      Z.besetzt.clear();
      for (const k of snap.besetzt || []) Z.besetzt.add(k);
      for (const k of Object.keys(Z.kanaele)) Z.kanaele[k] = snap.kanaele?.[k] ?? null;
      for (const k of Object.keys(Z.zaehler)) Z.zaehler[k] = snap.zaehler?.[k] || 0;
      for (const k of ["lagemeldungDauernd", "gleisspannung", "angehalten", "komfort", "nacht"]) if (typeof snap[k] === "boolean") Z[k] = snap[k];
      Z.stoerung = {W: !!snap.stoerung?.W, S: !!snap.stoerung?.S};
      Z.helligkeit = snap.helligkeit || 1;
      Z.auswahl = snap.auswahl ? {...snap.auswahl} : null;
      if (snap.anlage) { anlageBereit = !!snap.anlage.bereit; anlageGrund = snap.anlage.grund || ""; }
      if (Number.isInteger(snap.nr)) schnappNr = Math.max(schnappNr, snap.nr);
      geaendert(null);
      status();
      return true;
    }

    ueberwachen();                               // selbsttätige Signale in ihre Grundstellung
    return {
      felder, elemente, Z, taste, schnappschuss, uebernehme, extern, stand, zugfahrt, grundstellung, besetztUmschalten, titel, auswahlText, naechsteTaste, anzeigerAn, gesperrt,
      zugBelegt, zugFrei, zugAmZiel, strasseAb, istSelbstblock, istZugdeckung,
      /** Automatik: eine Fahrstraße, deren Signal nicht (mehr) Fahrt zeigt, noch einmal einstellen; eine nicht festgelegte zurücknehmen. */
      wiederhole: fs => fahrstrasseEinstellen(fs.start, fs.ziel, fs.art, {freigabe: true}),
      nimmZurueck(fs) { if (fs.festgelegt || !Z.fahrstrassen.includes(fs)) return false; entfernen(fs); log(`Fahrstraße ${fs.name} zurückgenommen`); return true; }, fremdeStrasse, ziele,
      partner: netz.partner,
      /** Muss ein Zug, der das Feld nach `aus` verlässt, dieses Signal beachten? */
      haltsignal: (f, aus) => f.meta.art === "signal" && !!f.el && !nurVorsignal(f.meta) && giltInRichtung(f, aus),
      stelleWeiche: (e, lage) => !besetzt(schluessel(e.feld)) && !e.verschlossen && !e.flanke?.size && !e.gesperrt && !e.schluessel && umstellen(e, lage),
      fahrstrasse: (start, ziel, art) => fahrstrasseEinstellen(felder.get(start), felder.get(ziel), art),
      abschnitte, hauptsignalVor, festlegemelder, durchrutschwegmelder, belegung, besetzt, melderUebersicht, abschnittZustand,
      jetzt: () => uhr.jetzt(),
      einstellungen: () => ({...E}),
      setzeEinstellungen(neu) { Object.assign(E, EINSTELLUNGEN, neu); geaendert(null); status(); },
      setzeKomfort(an) { Z.komfort = an; log(`Komfortbedienung ${an ? "ein" : "aus"}`); status(); },
      abgelehnt,
      setzeAnlage(bereit, grund = "", stop = false) {
        const fehlte = anlageFehlt();
        anlageBereit = bereit; anlageGrund = grund; nurStop = stop;
        if (!fehlte || anlageFehlt()) return;
        if (Z.gleisspannung) nachholenSenden(true);
        ueberwachen();                             // selbsttätige Einrichtungen holen nach, was sie nicht durften
        geaendert(null);
        status();
      },
    };
  }

  return {erzeuge, EINSTELLUNGEN, BEGRIFF, cansend, zubehoer, nurVorsignal, istSperrsignal, kanalSchluessel, kanalKurz};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Stellwerk;
