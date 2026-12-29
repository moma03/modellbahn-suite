/* Regelwerk – die Abläufe des Vorbilds (Sp Dr 60) als Zustandsmaschinen.
 *
 *  Quelle     Hein, Enders: Sp Dr 60-Stellwerke bedienen. Der Regelbetrieb, 4. Aufl. – in eigenen Worten, jeder
 *             Übergang nennt die Buchseite. Hier steht nur das Vorbild; was unser Stellwerk anders macht, steht in
 *             regelwerk-stand.js.
 *  Aufbau     Reine Daten, damit sie auch außerhalb von JavaScript taugen (`node app/regelwerk-wiki.js --json`):
 *             Maschine {id, titel, start, zustaende, uebergaenge}
 *             Übergang {id, von, ereignis, wenn, nach, seite, zaehlt?, text?}
 *             `wenn` ist eine Liste von Bedingungen, die alle gelten müssen; „!frei“ heißt nicht frei.
 *             nach === von heißt: Die Bedienung bleibt wirkungslos (oder der Zustand hält).
 *  Benutzt    app/test/regelwerk.test.js prüft stellwerk.js dagegen; Diagramme und Tabellen im Wiki schreibt
 *             `node app/regelwerk-wiki.js <Datei.md>` (zwischen die Marken REGELWERK).
 */
"use strict";

const Regelwerk = (() => {
  /** Kurzform: Übergang */
  const u = (id, von, ereignis, wenn, nach, seite, mehr = {}) => ({id, von, ereignis, wenn, nach, seite, ...mehr});

  /** Was die Bedingungen in `wenn` bedeuten: [erfüllt, mit „!“ davor]. */
  const BEDINGUNGEN = {
    frei: ["Abschnitt frei", "Abschnitt besetzt"],
    verschlossen: ["in einer Fahrstraße verschlossen", "nicht verschlossen"],
    gesperrt: ["einzeln gesperrt (WSpT)", "nicht einzeln gesperrt"],
    feindlich: ["eine andere Fahrstraße kreuzt oder berührt den Weg", "keine andere Fahrstraße im Weg"],
    wegFrei: ["Fahrweg (und Durchrutschweg) frei", "Fahrweg besetzt"],
    weichenRichtig: ["alle Fahrwegweichen in Endlage und verschlossen", "eine Fahrwegweiche liegt nicht richtig"],
    flankenschutz: ["Flankenschutz vorhanden", "Flankenschutz fehlt"],
    schutzabschnitteFrei: ["einmündende Schutzabschnitte frei", "ein einmündender Schutzabschnitt ist besetzt"],
    sperrsignaleSh1: ["Sperrsignale am Fahrweg zeigen Sh 1", "ein Sperrsignal am Fahrweg zeigt nicht Sh 1"],
    festgelegt: ["festgelegt (FfM leuchtet)", "nicht festgelegt"],
    vorherBesetzt: ["alle Abschnitte davor waren der Reihe nach besetzt, der letzte gleichzeitig mit diesem", "Abschnitte davor waren nicht der Reihe nach besetzt"],
    nachherBesetzt: ["der nächste Abschnitt war gleichzeitig mit diesem besetzt", "der nächste Abschnitt war nicht gleichzeitig besetzt"],
    grundstellungNoetig: ["Grundstellung vorgeschrieben", "keine Grundstellung vorgeschrieben"],
    zugHaelt: ["Zug steht am gewöhnlichen Halteplatz, Einfahrweichen geräumt", "Zug hält noch nicht"],
    naechstesHalt: ["das nächste Hauptsignal zeigt Halt", "das nächste Hauptsignal zeigt noch Fahrt"],
    verzoegerungAbgelaufen: ["Verzögerung (60–90 s) abgelaufen", "Verzögerung läuft noch"],
    tischGestoert: ["Bedienung gestört oder gesperrt", "Bedienung ungestört"],
    festgehalten: ["mit HaGT festgehalten", "nicht mit HaGT festgehalten"],
  };

  const MASCHINEN = [
    {
      id: "weiche", titel: "Weiche umstellen", start: "endlage",
      zustaende: {
        endlage: "In Endlage",
        laeuft: "Läuft um (StÜM blinkt)",
        stoerung: "Endlage nicht erreicht (Störwecker)",
        aufgefahren: "Aufgefahren (beide StÜM blinken)",
      },
      uebergaenge: [
        u("W1", "endlage", "WGT + WT", ["frei", "!verschlossen", "!gesperrt"], "laeuft", "78"),
        u("W2", "endlage", "WGT + WT", ["!frei"], "endlage", "79", {text: "besetzte Weiche: nur mit WHT"}),
        u("W3", "endlage", "WGT + WT", ["verschlossen"], "endlage", "81"),
        u("W4", "endlage", "WGT + WT", ["gesperrt"], "endlage", "82"),
        u("W5", "endlage", "WHT + WT", ["!frei", "!verschlossen", "!gesperrt"], "laeuft", "79", {zaehlt: "WHT"}),
        u("W6", "endlage", "WHT + WT", ["verschlossen"], "endlage", "81", {text: "erst den Verschluss auflösen"}),
        u("W7", "endlage", "WHT + WT", ["gesperrt"], "endlage", "82"),
        u("W8", "endlage", "Fahrstraße braucht andere Lage", ["frei", "!verschlossen", "!gesperrt"], "laeuft", "108"),
        u("W9", "endlage", "Fahrstraße braucht andere Lage", ["!frei"], "endlage", "79", {text: "auch nicht für eine Rangierstraße"}),
        u("W10", "endlage", "Fahrstraße braucht andere Lage", ["gesperrt"], "endlage", "82", {text: "VM blinkt (S. 81)"}),
        u("W11", "laeuft", "WGT + WT", [], "laeuft", "79", {text: "Gegenlauf: zurück in die Ausgangslage"}),
        u("W12", "laeuft", "Endlage erreicht", [], "endlage", "79", {text: "nach 3,5–6 s"}),
        u("W13", "laeuft", "6 s ohne Endlage", [], "stoerung", "79", {text: "Stellstrom aus"}),
        u("W14", "endlage", "Weiche aufgefahren", [], "aufgefahren", "78"),
      ],
    },
    {
      id: "sperre", titel: "Weiche einzeln sperren", start: "offen",
      zustaende: {offen: "Stellbar", gesperrt: "Gesperrt (Sperrmelder rot)"},
      uebergaenge: [
        u("S1", "offen", "WSpT + WT", [], "gesperrt", "81"),
        u("S2", "gesperrt", "WESpT + WT", [], "offen", "82"),
      ],
    },
    {
      id: "verschluss", titel: "Verschluss eines Fahrstraßenelements", start: "frei",
      zustaende: {frei: "Frei (VM dunkel)", verschlossen: "Verschlossen (VM leuchtet)", mahnt: "Umstellen gefordert (VM blinkt)"},
      uebergaenge: [
        u("V1", "frei", "in Fahrstraße, richtige Lage erreicht", [], "verschlossen", "109"),
        u("V2", "verschlossen", "Zug hat geräumt", ["!grundstellungNoetig"], "frei", "138", {text: "bleibt liegen, wie zuletzt gebraucht"}),
        u("V3", "verschlossen", "Zug hat geräumt", ["grundstellungNoetig"], "mahnt", "138", {text: "z. B. Gleissperre"}),
        u("V4", "verschlossen", "FHT + WT", ["festgelegt"], "frei", "149", {zaehlt: "EAZ, GZ", text: "ihre Flankenweichen lösen mit auf"}),
        u("V5", "verschlossen", "FRT + WT", ["!festgelegt"], "frei", "149", {text: "auch bei Rangierstraßen"}),
        u("V6", "frei", "Umstellen in der Fahrstraße verhindert", [], "mahnt", "81"),
        u("V7", "mahnt", "WGT + WT, Endlage erreicht", [], "frei", "81"),
      ],
    },
    {
      id: "zugstrasse", titel: "Zugstraße", start: "grund",
      zustaende: {
        grund: "Nicht eingestellt",
        laeuftEin: "Läuft ein (Weichen laufen)",
        eingelaufen: "Eingelaufen, nicht festgelegt (FfM dunkel)",
        festgelegt: "Festgelegt (FfM leuchtet)",
        befahren: "Zug in der Zugstraße",
      },
      uebergaenge: [
        u("Z1", "grund", "Start + Ziel (ZT + ZT)", ["!feindlich", "wegFrei"], "laeuftEin", "108"),
        u("Z2", "grund", "Start + Ziel (ZT + ZT)", ["feindlich"], "grund", "108"),
        u("Z3", "grund", "Start + Ziel (ZT + ZT)", ["!feindlich", "!wegFrei"], "laeuftEin", "113", {text: "läuft ein, wird aber nicht festgelegt"}),
        u("Z4", "laeuftEin", "Einlaufen beendet", ["wegFrei", "weichenRichtig", "flankenschutz", "schutzabschnitteFrei"], "festgelegt", "113"),
        u("Z5", "laeuftEin", "Einlaufen beendet", ["!wegFrei"], "eingelaufen", "113"),
        u("Z6", "laeuftEin", "Einlaufen beendet", ["!flankenschutz"], "eingelaufen", "113"),
        u("Z7", "laeuftEin", "Einlaufen beendet", ["!schutzabschnitteFrei"], "eingelaufen", "111"),
        u("Z8", "laeuftEin", "Einlaufen beendet", ["!weichenRichtig"], "eingelaufen", "113"),
        u("Z9", "laeuftEin", "FRT, dann Start + Ziel", [], "grund", "147"),
        u("Z10", "eingelaufen", "FRT, dann Start + Ziel", [], "grund", "147"),
        u("Z11", "festgelegt", "FRT, dann Start + Ziel", [], "festgelegt", "147"),
        u("Z12", "festgelegt", "FHT, dann Start + Ziel", [], "grund", "147", {zaehlt: "GAZ, GZ"}),
        u("Z13", "festgelegt", "Zug besetzt den ersten Abschnitt", [], "befahren", "137"),
        u("Z14", "befahren", "letzter Abschnitt aufgelöst", [], "grund", "138"),
      ],
    },
    {
      id: "rangierstrasse", titel: "Rangierstraße", start: "grund",
      zustaende: {
        grund: "Nicht eingestellt",
        laeuftEin: "Läuft ein (Weichen laufen)",
        eingestellt: "Eingestellt (FfM bleibt dunkel)",
        haengt: "Unvollständig (VM blinkt)",
        befahren: "Rangierfahrt in der Rangierstraße",
      },
      uebergaenge: [
        u("R1", "grund", "Start + Ziel (RT + RT)", ["!feindlich", "wegFrei"], "laeuftEin", "131"),
        u("R2", "grund", "Start + Ziel (RT + RT)", ["!feindlich", "!wegFrei"], "laeuftEin", "130", {text: "auch in und über besetzte Abschnitte"}),
        u("R3", "grund", "Start + Ziel (RT + RT)", ["feindlich"], "grund", "132"),
        u("R4", "laeuftEin", "Einlaufen beendet", ["weichenRichtig"], "eingestellt", "132", {text: "ohne Festlegung und Durchrutschweg"}),
        u("R5", "laeuftEin", "Einlaufen beendet", ["!weichenRichtig"], "haengt", "79", {text: "eine besetzte Weiche läuft nicht um"}),
        u("R6", "eingestellt", "FRT, dann Start + Ziel", [], "grund", "149"),
        u("R7", "haengt", "FRT, dann Start + Ziel", [], "grund", "149"),
        u("R8", "eingestellt", "Fahrt besetzt den ersten Abschnitt", [], "befahren", "142"),
        u("R9", "befahren", "letzter Abschnitt aufgelöst", [], "grund", "142"),
        u("R10", "befahren", "FRT + WT/GlT je Element", [], "grund", "150", {text: "Rest einer nicht ausgefahrenen Rangierstraße"}),
        u("R11", "grund", "RT + RT über ein Sperrsignal hinweg", ["!feindlich"], "laeuftEin", "134", {text: "Überdrücken: alle Signale am Weg zeigen Sh 1"}),
        u("R12", "eingestellt", "ZT + ZT auf demselben Weg", [], "eingestellt", "108", {text: "die Rangierstraße steht im Weg, erst zurücknehmen"}),
      ],
    },
    {
      id: "hauptsignal", titel: "Hauptsignal am Start einer Zugstraße", start: "halt",
      zustaende: {halt: "Hp 0", fahrt: "Hp 1 / Hp 2"},
      uebergaenge: [
        u("H1", "halt", "Zugstraße eingelaufen", ["festgelegt", "sperrsignaleSh1"], "fahrt", "113"),
        u("H2", "halt", "Zugstraße eingelaufen", ["!festgelegt"], "halt", "111"),
        u("H3", "halt", "Zugstraße eingelaufen", ["!sperrsignaleSh1"], "halt", "113"),
        u("H4", "fahrt", "erste Achse im Haltfallabschnitt", [], "halt", "137", {text: "mindestens 50 m hinter dem Signal"}),
        u("H5", "fahrt", "HaGT + ST", ["!tischGestoert"], "halt", "28"),
        u("H6", "fahrt", "Fahrweg nicht mehr frei", [], "halt", "113"),
        u("H7", "fahrt", "Flankenschutz verloren", [], "halt", "113"),
        u("H8", "fahrt", "Sperrsignal am Fahrweg verlässt Sh 1", [], "halt", "113"),
        u("H9", "fahrt", "Fahrwegweiche verlässt ihre Lage", [], "halt", "113"),
        u("H10", "fahrt", "HaGT + ST", ["tischGestoert"], "halt", "28", {text: "bleibt auch dann wirksam, wenn andere Tasten es nicht mehr sind"}),
      ],
    },
    {
      id: "sperrsignal", titel: "Startsignal einer Rangierstraße", start: "halt",
      zustaende: {halt: "Hp 0", sh1: "Sh 1"},
      uebergaenge: [
        u("L1", "halt", "Rangierstraße eingestellt", [], "sh1", "132", {text: "auch bei besetztem Fahrweg"}),
        u("L2", "sh1", "erste Achse hinter dem Signal", [], "sh1", "142"),
        u("L3", "sh1", "letzte Achse ist vorbei", [], "halt", "142", {text: "Siemens: der erste Abschnitt hinter dem Signal ist geräumt, Lorenz: der Abschnitt des Signals"}),
        u("L4", "sh1", "HaGT + ST", [], "halt", "150"),
      ],
    },
    {
      id: "zwischensignal", titel: "Lichtsperrsignal innerhalb einer Zugstraße", start: "halt",
      zustaende: {halt: "Hp 0", sh1: "Sh 1"},
      uebergaenge: [
        u("I1", "halt", "Zugstraße läuft ein", [], "sh1", "113", {text: "Siemens nach, Lorenz vor der Festlegung"}),
        u("I2", "sh1", "erste Achse hinter dem Signal", [], "sh1", "137"),
        u("I3", "sh1", "letzte Achse ist vorbei", [], "halt", "137", {text: "Siemens: Abschnitt dahinter geräumt, Lorenz: Abschnitt des Signals geräumt"}),
      ],
    },
    {
      id: "aufloesung", titel: "Auflösung eines Abschnitts hinter dem Zug", start: "verschlossen",
      zustaende: {
        verschlossen: "Verschlossen, noch nicht befahren",
        befahren: "Vom Zug besetzt",
        aufgeloest: "Aufgelöst, sofort wieder stellbar",
        gestoert: "Verschluss bleibt (Takt gestört)",
      },
      uebergaenge: [
        u("A1", "verschlossen", "Abschnitt wird besetzt", ["vorherBesetzt"], "befahren", "139"),
        u("A2", "verschlossen", "Abschnitt wird besetzt", ["!vorherBesetzt"], "gestoert", "137", {text: "z. B. Isolierstörung"}),
        u("A3", "befahren", "Abschnitt geräumt", ["nachherBesetzt"], "aufgeloest", "140"),
        u("A4", "befahren", "Abschnitt geräumt", ["!nachherBesetzt"], "gestoert", "139", {text: "nur Zugstraße; neuere Stellwerke verzichten darauf (S. 145)"}),
        u("A5", "gestoert", "FHT oder FRT + WT/GlT", [], "aufgeloest", "149"),
      ],
    },
    {
      id: "durchrutschweg", titel: "Durchrutschweg", start: "frei",
      zustaende: {frei: "Nicht beansprucht", gesichert: "Gesichert (D-Weg-Melder leuchtet)", wartet: "Zug im Zielabschnitt"},
      uebergaenge: [
        u("D1", "frei", "Einfahrzugstraße läuft ein", ["wegFrei"], "gesichert", "112"),
        u("D2", "gesichert", "Zug besetzt den Zielabschnitt", [], "wartet", "142"),
        u("D3", "wartet", "DRGT, dann FRT + ZT am Ziel", ["zugHaelt"], "frei", "142"),
        u("D4", "wartet", "selbsttätig nach Verzögerung", [], "frei", "142"),
        u("D5", "gesichert", "Ausfahrzugstraße befahren", [], "frei", "140"),
        u("D6", "gesichert", "DHT + ZT am Ziel", [], "frei", "148", {zaehlt: "DHT, GZ"}),
      ],
    },
    {
      id: "ausfahrsperre", titel: "Ausfahrsperre (Selbstblock 60)", start: "dunkel",
      zustaende: {dunkel: "Aus (Melder dunkel)", bereit: "Wirkbereit (Ausfahrstraße eingestellt)", wirksam: "Wirksam (Zug im Zugfolgeabschnitt)"},
      uebergaenge: [
        u("B1", "dunkel", "Ausfahrzugstraße eingestellt", [], "bereit", "259"),
        u("B2", "bereit", "Ausfahrzugstraße zurückgenommen", [], "dunkel", "259"),
        u("B3", "bereit", "Zug befährt den Ausfahrabschnitt", [], "wirksam", "259"),
        u("B4", "wirksam", "Zugfolgeabschnitt geräumt", ["naechstesHalt"], "dunkel", "260"),
        u("B5", "wirksam", "weitere Ausfahrzugstraße eingestellt", [], "wirksam", "123", {text: "läuft ein, Signal kommt nach dem Räumen von selbst"}),
      ],
    },
    {
      id: "selbstblock", titel: "Selbstblocksignal (Sb 60)", start: "fahrt",
      zustaende: {fahrt: "Fahrt (Grundstellung)", halt: "Halt"},
      uebergaenge: [
        u("K1", "fahrt", "Zug besetzt den Abschnitt dahinter", [], "halt", "259"),
        u("K2", "halt", "Abschnitt geräumt", ["naechstesHalt"], "fahrt", "260"),
        u("K3", "halt", "Abschnitt geräumt", ["!naechstesHalt"], "halt", "260"),
      ],
    },
    {
      id: "zugdeckung", titel: "Zugdeckungssignal", start: "kennlicht",
      zustaende: {kennlicht: "Kennlicht (Grundstellung)", halt: "Hp 0"},
      uebergaenge: [
        u("G1", "kennlicht", "Kurzeinfahrt bis hier, Gleis dahinter besetzt", [], "halt", "172"),
        u("G2", "kennlicht", "HaGT + ZT", [], "halt", "172", {text: "vor einer Kurzeinfahrt ins freie Gleis"}),
        u("G3", "halt", "Zug eingefahren, Gleis dahinter frei", ["verzoegerungAbgelaufen", "!festgehalten"], "kennlicht", "175"),
        u("G4", "halt", "Gleis dahinter wird frei", ["naechstesHalt", "!festgehalten"], "kennlicht", "177", {text: "Einfahrweg verlängert sich"}),
      ],
    },
    {
      id: "schluesselweiche", titel: "Schlüsselweiche", start: "fest",
      zustaende: {fest: "Schlüssel festgelegt (SlÜM)", angeboten: "Freigegeben (SlFM blinkt)", entnommen: "Schlüssel entnommen (SlFM ruhig)"},
      uebergaenge: [
        u("C1", "fest", "WGT + SWT", [], "angeboten", "90"),
        u("C2", "angeboten", "Schlüssel entnommen", [], "entnommen", "90"),
        u("C3", "angeboten", "WSpT + SWT", [], "fest", "91"),
        u("C4", "entnommen", "Schlüssel zurück und verschlossen", [], "fest", "91"),
      ],
    },
  ];

  const maschine = id => MASCHINEN.find(m => m.id === id);
  const alle = () => MASCHINEN.flatMap(m => m.uebergaenge.map(x => ({...x, maschine: m.id})));

  /** Gelten alle Bedingungen? fakten: {frei: true, gesperrt: false, …}; fehlende gelten als falsch. */
  const gilt = (wenn, fakten) => wenn.every(w => w[0] === "!" ? !fakten[w.slice(1)] : !!fakten[w]);

  /** Der Übergang des Vorbilds für dieses Ereignis, sonst null (dann ändert sich nichts). */
  const schritt = (m, zustand, ereignis, fakten = {}) =>
    m.uebergaenge.find(x => x.von === zustand && x.ereignis === ereignis && gilt(x.wenn, fakten)) || null;

  /** Kennt die Maschine irgendeinen Übergang von → nach? Für das Beobachten eines laufenden Stellwerks. */
  const erlaubt = (m, von, nach) => von === nach || m.uebergaenge.some(x => x.von === von && x.nach === nach);

  // ---------------------------------------------------------------- Wiki
  const zeilenumbruch = t => t.replace(/ \(/, "<br/>(");
  /** Mermaid-Zustandsdiagramm: nur Übergänge, die etwas ändern – was wirkungslos bleibt, steht in der Tabelle. */
  function diagramm(m) {
    const z = ["stateDiagram-v2", `  [*] --> ${m.start}`];
    for (const [id, text] of Object.entries(m.zustaende)) z.push(`  ${id} : ${zeilenumbruch(text)}`);
    const pfeile = new Map();
    for (const x of m.uebergaenge) {
      if (x.nach === x.von) continue;
      const k = `  ${x.von} --> ${x.nach}`;
      pfeile.set(k, [...(pfeile.get(k) || []), x]);
    }
    for (const [k, xs] of pfeile) z.push(`${k} : ${[...new Set(xs.map(x => x.ereignis))].join("<br/>")} (${xs.map(x => x.id).join(", ")})`);
    return z.join("\n");
  }

  const inWorten = w => w[0] === "!" ? BEDINGUNGEN[w.slice(1)][1] : BEDINGUNGEN[w][0];

  /** Ein Abschnitt fürs Wiki: Diagramm und Tabelle; `beiUns(übergang)` liefert den Text der letzten Spalte. */
  function abschnitt(m, beiUns) {
    const z = [`## ${m.titel}`, "", "```mermaid", diagramm(m), "```", "",
               "| Nr. | Ereignis | wenn | Folge | Buch | Bei uns |", "|---|---|---|---|---|---|"];
    for (const x of m.uebergaenge) {
      const folge = (x.nach === x.von ? `bleibt: ${m.zustaende[x.nach]}` : m.zustaende[x.nach]) +
        (x.zaehlt ? `, zählt (${x.zaehlt})` : "") + (x.text ? ` – ${x.text}` : "");
      z.push(`| ${x.id} | ${x.ereignis} | ${x.wenn.map(inWorten).join("; ") || "–"} | ${folge} | S. ${x.seite} | ${beiUns(x)} |`);
    }
    return z.join("\n");
  }

  return {MASCHINEN, BEDINGUNGEN, maschine, alle, gilt, schritt, erlaubt, diagramm, abschnitt};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Regelwerk;
