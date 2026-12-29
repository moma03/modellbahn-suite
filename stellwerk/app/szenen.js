/* Stellwerk – Lehrszenen: kleine Spurpläne mit einem Drehbuch, die das echte Stellwerk (stellwerk.js) vorführt.
 *
 *  SZENEN   id → {titel, plan, gt, vorher, schritte}. Ein Schritt drückt eine Taste (`druck`), ändert die Besetzung (`besetzt`,
 *           `frei`), lässt einen Zug fahren (`zug`) oder wartet nur; `text` erklärt ihn, `gilt` nennt, was danach stimmen muss.
 *  THEMEN   id → {titel, kurz, wozu, szenen, seite}: was die Erklärung am Stelltisch zu einer Taste oder einem Feld zeigt.
 *  thema()  findet zu einem Tischfeld und der angetippten Taste das Thema.
 *
 * Ohne DOM: app/test/szenen.test.js spielt jede Szene mit einer Testuhr und prüft jedes `gilt`. Ändert sich das Verhalten des
 * Stellwerks, fällt hier ein Test um, bevor die Hilfe etwas Falsches zeigt. Abspielen im Browser: szenenspieler.js. */
"use strict";

const Szenen = (() => {
  const K = typeof Kern !== "undefined" ? Kern : require("./kern.js");
  const G = typeof Gleisnetz !== "undefined" ? Gleisnetz : require("./gleisnetz.js");
  const esc = K.esc;

  // ---------------------------------------------------------------- Kleine Spurpläne
  const f = (x, y, k, id, mehr) => ({x, y, k, ...(id ? {id} : {}), ...mehr});
  /** Spurpläne der Szenen: Felder und Angaben je Element. Die Gruppentasten der Szene kommen in die Zeile darunter. */
  const PLAENE = {
    // A ─ W1 ─ N1 (Gleis 1), nach unten N2 (Gleis 2)
    bahnhof: {spalten: 5, felder: [
      f(0, 0, "signal-hp-sh_O", "A"), f(1, 0, "weiche_W-O-SO", "W1"), f(2, 0, "gleis_W-O"), f(3, 0, "signal-hp-sh_O", "N1"), f(4, 0, "gleis_W-O"),
      f(2, 1, "knick_O-NW"), f(3, 1, "signal-hp-sh_O", "N2"), f(4, 1, "gleis_W-O")]},
    weiche: {spalten: 3, felder: [f(0, 0, "gleis_W-O"), f(1, 0, "weiche_W-O-SO", "W1"), f(2, 0, "gleis_W-O"), f(2, 1, "knick_O-NW")]},
    schluessel: {spalten: 3, felder: [f(0, 0, "gleis_W-O"), f(1, 0, "schluesselweiche_W-O-SO", "W1"), f(2, 0, "gleis_W-O"), f(2, 1, "knick_O-NW")]},
    dkw: {spalten: 3, felder: [f(0, 0, "knick_W-SO"), f(0, 1, "gleis_W-O"), f(1, 1, "dkw_W-O_NW-SO", "W1"), f(2, 1, "gleis_W-O"), f(2, 2, "knick_O-NW")]},
    gleissperre: {spalten: 3, felder: [f(0, 0, "prellbock_W"), f(1, 0, "gleissperre_W-O", "Gs1"), f(2, 0, "gleis_W-O")]},
    // Zielsignal N1 mit zwei Feldern Durchrutschweg
    durchrutsch: {spalten: 5, elemente: {N1: {durchrutschweg: 2}}, felder: [
      f(0, 0, "signal-hp_O", "A"), f(1, 0, "gleis_W-O"), f(2, 0, "signal-hp_O", "N1"), f(3, 0, "gleis_W-O"), f(4, 0, "gleis_W-O")]},
    gleistaste: {spalten: 5, felder: [
      f(0, 0, "signal-hp_O", "A"), f(1, 0, "gleistaste_W-O", "G1"), f(2, 0, "gleis_W-O"), f(3, 0, "signal-hp_O", "N1"), f(4, 0, "gleis_W-O")]},
    uebergang: {spalten: 5, elemente: {B1: {schliesszeit: 8}}, felder: [
      f(0, 0, "signal-hp_O", "A"), f(1, 0, "gleis_W-O"), f(2, 0, "bue_W-O", "B1"), f(3, 0, "gleis_W-O"), f(4, 0, "streckenende_O", "Z1")]},
    vorsignal: {spalten: 5, felder: [
      f(0, 0, "signal-vr_O", "a"), f(1, 0, "gleis_W-O"), f(2, 0, "signal-hp_O", "A"), f(3, 0, "gleis_W-O"), f(4, 0, "streckenende_O", "Z1")]},
    rangieren: {spalten: 4, felder: [
      f(0, 0, "signal-ls_O", "Ls1"), f(1, 0, "gleis_W-O"), f(2, 0, "gleis_W-O"), f(3, 0, "prellbock-ziel_O", "Z1")]},
    block: {spalten: 5, felder: [
      f(0, 0, "gleis_W-O"), f(1, 0, "signal-sb_O", "S1"), f(2, 0, "gleis_W-O"), f(3, 0, "gleis_W-O"), f(4, 0, "signal-hp_O", "A")]},
    blockhaengt: {spalten: 6, felder: [
      f(0, 0, "gleis_W-O"), f(1, 0, "signal-sb_O", "S1"), f(2, 0, "gleis_W-O"), f(3, 0, "signal-hp_O", "A"), f(4, 0, "gleis_W-O"), f(5, 0, "streckenende_O", "Z1")]},
    zugdeckung: {spalten: 3, felder: [f(0, 0, "gleis_W-O"), f(1, 0, "signal-zds", "Zd1"), f(2, 0, "gleis_W-O")]},
    erlaubnis: {spalten: 3, felder: [f(0, 0, "gleis_W-O"), f(1, 0, "erlaubnis_W-O", "E1"), f(2, 0, "gleis_W-O")]},
    // Weiche W2 liegt im Nachbargleis und führt auf die Fahrstraße zu
    flanke: {spalten: 5, elemente: {W2: {grundstellung: "abzweig"}}, felder: [
      f(0, 0, "signal-hp_O", "A"), f(1, 0, "gleis_W-O"), f(2, 0, "weiche_O-W-SW", "W1"), f(3, 0, "gleis_W-O"), f(4, 0, "streckenende_O", "Z1"),
      f(0, 1, "gleis_W-O"), f(1, 1, "weiche_W-O-NO", "W2"), f(2, 1, "gleis_W-O"), f(3, 1, "gleis_W-O"), f(4, 1, "gleis_W-O")]},
  };

  Object.assign(PLAENE, {
    dreiweg: {spalten: 3, felder: [f(0, 1, "gleis_W-O"), f(1, 1, "dreiweg_W-O-NO-SO", "W1"), f(2, 1, "gleis_W-O"), f(2, 0, "knick_O-SW"), f(2, 2, "knick_O-NW")]},
    kreuzung: {spalten: 5, felder: [...kreuz("kreuzung_W-O_NW-SO")]},
    ueberfuehrung: {spalten: 5, felder: [...kreuz("ueberfuehrung_W-O_NW-SO")]},
    ausfahrsperre: {spalten: 5, felder: [
      f(0, 0, "signal-hp_O", "N1"), f(1, 0, "gleis_W-O"), f(2, 0, "zieltaste-aspm_W-O", "Z1"), f(3, 0, "gleis_W-O"), f(4, 0, "gleis_W-O")]},
    // zwei Wege von A nach N1: gerade oder unten herum
    umfahr: {spalten: 6, felder: [
      f(0, 0, "signal-hp_O", "A"), f(1, 0, "weiche_W-O-SO", "W1"), f(2, 0, "gleis_W-O"), f(3, 0, "gleis_W-O"), f(4, 0, "weiche_O-W-SW", "W2"), f(5, 0, "signal-hp_O", "N1"),
      f(2, 1, "knick_O-NW"), f(3, 1, "knick_W-NO")]},
    fahrleitung: {spalten: 5, elemente: {N2: {ohneFahrleitung: true}}, felder: null},
    strecke: {spalten: 5, felder: [
      f(0, 0, "gleis_W-O"), f(1, 0, "signal-hp_O", "A"), f(2, 0, "gleis_W-O"), f(3, 0, "gleis_W-O"), f(4, 0, "streckenende_O", "Z1")]},
    kennlicht: {spalten: 4, felder: [
      f(0, 0, "signal-ls-kl_O", "Ls1"), f(1, 0, "gleis_W-O"), f(2, 0, "gleis_W-O"), f(3, 0, "prellbock-ziel_O", "Z1")]},
    achszaehler: {spalten: 3, felder: [f(0, 0, "gleis_W-O"), f(1, 0, "gleistaste_W-O", "G1"), f(2, 0, "gleis_W-O")]},
  });
  // zweigleisige Strecke nach rechts: unten das Regelgleis, oben das Gegengleis
  PLAENE.gleiswechsel = {spalten: 5, felder: [
    f(0, 1, "signal-hp_O", "A"), f(1, 1, "anzeiger-zs6_O"), f(2, 1, "weiche_W-O-NO", "W1"), f(3, 1, "gleis_W-O"), f(4, 1, "streckenende_O", "Z1"),
    f(3, 0, "knick_O-SW"), f(4, 0, "streckenende_O", "Z2")]};
  PLAENE.fahrleitung.felder = PLAENE.bahnhof.felder;
  /** A und C fahren über dieselbe Kachel in der Mitte: A geradeaus, C schräg. */
  function kreuz(mitte) {
    return [f(0, 0, "signal-hp_O", "C"), f(1, 0, "knick_W-SO"), f(1, 1, "signal-hp_O", "A"), f(2, 1, mitte), f(3, 1, "gleis_W-O"), f(4, 1, "streckenende_O", "Z1"),
            f(3, 2, "knick_O-NW"), f(4, 2, "streckenende_O", "Z2")];
  }

  // ---------------------------------------------------------------- Drehbücher
  const d = (druck, text, gilt) => ({druck, text, gilt});
  const w = (warte, text, gilt) => ({warte, text, gilt});
  /** Fahrstraße einstellen, ohne es noch einmal zu erklären. */
  const VORHER = {strasse: [{druck: "A"}, {druck: "N1"}, {warte: 1500}]};

  const SZENEN = {
    // ------------------------------------------------ Weichen
    "weiche-lage": {titel: "Lage ablesen", plan: "weiche", vorher: [{druck: "LM"}], schritte: [
      w(1200, "Die Weiche ist dunkel. Wie liegt sie?"),
      d("W1", "Tippe die Weichentaste allein. Der gelbe Melder zeigt 3 Sekunden lang die Lage.", {"W1.lage": "gerade"}),
      w(3200, "Danach geht er wieder aus. Umgestellt wurde nichts.", {"W1.lage": "gerade"})]},
    "weiche-umstellen": {titel: "Umstellen", plan: "weiche", gt: ["gt_WGT"], schritte: [
      d("WGT", "Tippe WGT.", {auswahl: "WGT"}),
      d("W1", "Tippe die Weichentaste. Die neue Lage blinkt, solange die Weiche läuft.", {"W1.lauf": "abzweig"}),
      w(1600, "Der Melder leuchtet ruhig: Die Weiche liegt.", {"W1.lage": "abzweig", "W1.lauf": null})]},
    "weiche-verschlossen": {titel: "Weiche ist verschlossen", plan: "bahnhof", gt: ["gt_WGT"], vorher: VORHER.strasse, schritte: [
      w(1600, "W1 liegt in einer Fahrstraße. Ihr Verschlussmelder leuchtet gelb.", {"W1.verschlossen": true}),
      d("WGT", "Du versuchst es trotzdem: WGT …"),
      d("W1", "… und Weichentaste. Das Stellwerk lehnt ab. Löse zuerst die Fahrstraße auf.", {"W1.lage": "gerade", fehler: "verschlossen"})]},
    "weiche-besetzt": {titel: "Besetzte Weiche", plan: "weiche", gt: ["gt_WGT", "gt_WHT"], schritte: [
      {besetzt: ["1,0"], text: "Die Weiche ist rot: Ein Fahrzeug steht darauf – oder der Melder ist gestört."},
      d("WGT", "WGT …"),
      d("W1", "… und Weichentaste: abgelehnt.", {"W1.lage": "gerade", fehler: "besetzt"}),
      d("WHT", "Du hast nachgesehen, die Weiche ist frei. Jetzt WHT …"),
      d("W1", "… und Weichentaste: Sie läuft um. Das Zählwerk zählt eins weiter.", {"W1.lauf": "abzweig", "zaehler.WHT": 1}),
      w(1600, "Die Weiche liegt in der neuen Lage.", {"W1.lage": "abzweig"})]},
    "weiche-sperren": {titel: "Sperren", plan: "weiche", gt: ["gt_WGT", "gt_WSpT-WESpT"], schritte: [
      d("WSpT", "Tippe WSpT …"),
      d("W1", "… und die Weichentaste. Der rote Sperrmelder leuchtet.", {"W1.gesperrt": true}),
      d("WGT", "Zur Probe umstellen: WGT …"),
      d("W1", "… und Weichentaste. Gesperrt heißt: Sie bleibt liegen.", {"W1.lage": "gerade", fehler: "gesperrt"})]},
    "weiche-entsperren": {titel: "Entsperren", plan: "weiche", gt: ["gt_WGT", "gt_WSpT-WESpT"], vorher: [{druck: "WSpT"}, {druck: "W1"}], schritte: [
      w(1200, "Die Weiche ist gesperrt, der rote Melder leuchtet.", {"W1.gesperrt": true}),
      d("WESpT", "Tippe WESpT …"),
      d("W1", "… und die Weichentaste. Der rote Melder geht aus.", {"W1.gesperrt": false}),
      d("WGT", "Jetzt geht es wieder: WGT …"),
      d("W1", "… und Weichentaste.", {"W1.lauf": "abzweig"}),
      w(1600, "Die Weiche liegt in der neuen Lage.", {"W1.lage": "abzweig"})]},
    "schluesselweiche": {titel: "Schlüssel freigeben und Weiche stellen", plan: "schluessel", gt: ["gt_WGT"], zeitfenster: 4, schritte: [
      d("WGT", "Tippe WGT …"),
      d("W1", "… und die Weichentaste. Der Schlüssel ist freigegeben, der Melder blinkt rot.", {"W1.schluessel": "angeboten"}),
      d("W1", "Weichentaste allein, dann kurz warten."),
      w(2200, "Der Melder leuchtet ruhig: Der Schlüssel ist entnommen.", {"W1.schluessel": "entnommen"}),
      d("WGT", "Jetzt stellst du die Weiche: WGT …"),
      d("W1", "… und Weichentaste.", {"W1.lauf": "abzweig"}),
      w(1600, "Sie liegt. Zurück geht es genauso, zuletzt wieder die Weichentaste allein.", {"W1.lage": "abzweig"})]},
    "dkw": {titel: "Kreuzungsweiche umstellen", plan: "dkw", gt: ["gt_WGT"], schritte: [
      d("WGT", "Tippe WGT …"),
      d("W1", "… und die Weichentaste. Die nächste Lage blinkt."),
      w(1600, "Sie liegt.", {"W1.lage": "abzweig"}),
      d("WGT", "Noch einmal WGT …"),
      d("W1", "… und Weichentaste: Sie läuft zurück."),
      w(1600, "Beide Wege über Kreuz sind wieder frei.", {"W1.lage": "gerade"})]},
    "gleissperre": {titel: "Auflegen und abnehmen", plan: "gleissperre", gt: ["gt_WGT"], schritte: [
      w(1400, "Die Gleissperre ist abgelegt: Das Gleis ist befahrbar.", {"Gs1.lage": "ab"}),
      d("WGT", "Tippe WGT …"),
      d("Gs1", "… und die Taste der Gleissperre. Sie läuft um."),
      w(1600, "Aufgelegt: Ein Wagen, der wegrollt, wird hier aufgehalten. Zurück geht sie nicht von selbst.", {"Gs1.lage": "auf"}),
      d("WGT", "Zum Ablegen wieder WGT …"),
      d("Gs1", "… und die Taste."),
      w(1600, "Das Gleis ist wieder befahrbar.", {"Gs1.lage": "ab"})]},

    // ------------------------------------------------ Fahrstraßen
    "zugstrasse": {titel: "Zugstraße einstellen", plan: "bahnhof", schritte: [
      d("A", "Tippe die Starttaste am Signal: grau mit rotem Punkt."),
      d("N2", "Tippe die Zieltaste am nächsten Signal. Die Weiche läuft um.", {"W1.lauf": "abzweig", "A.begriff": "Hp0"}),
      w(1800, "Alles liegt richtig: Das Band wird gelb, das Signal geht auf Fahrt.", {"W1.lage": "abzweig", "A.begriff": "Hp2", fest: 1})]},
    "zugfahrt": {titel: "Der Zug fährt", plan: "bahnhof", vorher: VORHER.strasse, schritte: [
      w(1600, "Die Zugstraße ist festgelegt, das Signal zeigt Fahrt.", {fest: 1, "A.begriff": "Hp1"}),
      {zug: true, dauer: 1400, text: "Der Zug fährt los. Hinter ihm fällt das Signal auf Halt.", gilt: {"A.begriff": "Hp0"}},
      w(3600, "Rot heißt besetzt. Hinter dem Zug wird Feld für Feld frei.", {strassen: 0}),
      w(1200, "Die Fahrstraße hat sich selbst aufgelöst.", {strassen: 0, "W1.verschlossen": false})]},
    "nicht-festgelegt": {titel: "Das Signal bleibt auf Halt", plan: "bahnhof", gt: ["gt_WSpT-WESpT"], vorher: [{druck: "WSpT"}, {druck: "W1"}], schritte: [
      d("A", "W1 ist gesperrt. Du stellst eine Zugstraße nach Gleis 2: Start …"),
      d("N2", "… und Ziel.", {fehler: "nicht festgelegt"}),
      w(1800, "Das Signal bleibt Halt. Der Verschlussmelder von W1 blinkt: Hier hakt es.", {"A.begriff": "Hp0", "W1.mahnt": true, fest: 0}),
      d("WESpT", "Behebe die Ursache: WESpT …"),
      d("W1", "… und Weichentaste entsperren die Weiche.", {"W1.gesperrt": false}),
      d("A", "Wiederhole Start …"),
      d("N2", "… und Ziel."),
      w(1800, "Jetzt läuft die Weiche um und das Signal kommt.", {fest: 1, "A.begriff": "Hp2"})]},
    "flankenschutz": {titel: "Flankenschutz", plan: "flanke", schritte: [
      w(1600, "W2 im Nachbargleis führt auf unser Gleis zu. Von dort könnte ein Wagen in die Fahrstraße rollen.", {"W2.lage": "abzweig"}),
      d("A", "Du stellst eine Zugstraße: Start …"),
      d("Z1", "… und Ziel. W2 läuft mit um.", {"W2.lauf": "gerade"}),
      w(1800, "W2 führt jetzt weg und ist verschlossen. Erst dann geht das Signal auf Fahrt.", {"W2.lage": "gerade", "A.begriff": "Hp1", fest: 1})]},
    "zeitfenster": {titel: "Zweite Taste vergessen", plan: "bahnhof", zeitfenster: 3, schritte: [
      d("A", "Du tippst nur die Starttaste. Sie blinkt und wartet auf das Ziel.", {auswahl: "Start Signal A"}),
      w(3200, "Kommt keine zweite Taste, wird sie vergessen. Gestellt wurde nichts.", {auswahl: null, strassen: 0})]},
    "rangierstrasse": {titel: "Rangierstraße einstellen", plan: "bahnhof", schritte: [
      d("A:rt", "Tippe die graue Rangierstraßentaste am Signal."),
      d("N2:rt", "Tippe das Ziel. Die Weiche läuft um."),
      w(1800, "Das Band wird weiß, das Signal zeigt Sh 1: Rangieren erlaubt.", {"A.begriff": "Sh1", fest: 1})]},
    "sperrsignal": {titel: "Rangieren ab dem Sperrsignal", plan: "rangieren", schritte: [
      d("Ls1:rt", "Tippe die graue Taste am Sperrsignal."),
      d("Z1", "Tippe das Ziel, hier der Prellbock."),
      w(1500, "Weißes Band und Sh 1: Die Rangierfahrt darf losfahren.", {"Ls1.begriff": "Sh1", fest: 1})]},
    "besetztes-ziel": {titel: "In ein besetztes Gleis", plan: "rangieren", schritte: [
      {besetzt: ["2,0"], text: "Im Gleis stehen schon Wagen. Eine Zugstraße ginge hier nicht."},
      d("Ls1:rt", "Eine Rangierstraße schon: Taste am Sperrsignal …"),
      d("Z1", "… und Ziel."),
      w(1500, "Sh 1 leuchtet trotzdem. Die Lok fährt auf Sicht an die Wagen heran.", {"Ls1.begriff": "Sh1", fest: 1})]},
    "bahnuebergang": {titel: "Schließt mit der Fahrstraße", plan: "uebergang", schritte: [
      d("A", "Du stellst eine Zugstraße über den Bahnübergang: Start …", {"B1.geschlossen": undefined}),
      d("Z1", "… und Ziel."),
      w(2000, "Der Bahnübergang schließt von selbst. Solange er blinkt, bleibt das Signal auf Halt.", {"B1.schliesst": true, "A.begriff": "Hp0"}),
      w(6500, "Er ist zu. Jetzt kommt das Signal.", {"B1.schliesst": false, "A.begriff": "Hp1"}),
      {zug: true, dauer: 6500, text: "Hinter dem Zug öffnet er wieder.", gilt: {"B1.geschlossen": false, strassen: 0}}]},

    // ------------------------------------------------ Signale
    "signal-halt": {titel: "Signal auf Halt", plan: "bahnhof", gt: ["gt_SGT-HaGT"], vorher: VORHER.strasse, schritte: [
      w(1200, "Signal A zeigt Fahrt.", {"A.begriff": "Hp1"}),
      d("HaGT", "Tippe HaGT …"),
      d("A", "… und die Starttaste. Das Signal fällt sofort auf Halt.", {"A.begriff": "Hp0"}),
      w(1600, "Das gelbe Band bleibt: Die Fahrstraße ist noch da.", {strassen: 1})]},
    "signal-wieder-fahrt": {titel: "Wieder auf Fahrt", plan: "bahnhof", gt: ["gt_SGT-HaGT"], vorher: [...VORHER.strasse, {druck: "HaGT"}, {druck: "A"}], schritte: [
      w(1200, "Signal A steht auf Halt, die Fahrstraße ist noch eingestellt.", {"A.begriff": "Hp0", strassen: 1}),
      d("A", "Wiederhole Start …"),
      d("N1", "… und Ziel. Das Signal geht wieder auf Fahrt.", {"A.begriff": "Hp1"})]},
    "ersatzsignal": {titel: "Ersatzsignal geben", plan: "bahnhof", gt: ["gt_ErsGT"], ersatzsignalDauer: 4, schritte: [
      {besetzt: ["2,0"], text: "Ein Melder ist gestört und meldet besetzt. Das Signal kann nicht auf Fahrt gehen."},
      d("ErsGT", "Du hast den Weg selbst geprüft. Tippe ErsGT …"),
      d("A", "… und die Starttaste. Das Ersatzsignal leuchtet, das Zählwerk zählt.", {"zaehler.ErsGT": 1, "A.begriff": "Hp0"}),
      w(4200, "Nach einiger Zeit erlischt es von selbst. In echt dauert das 90 Sekunden.")]},
    "ersatzsignal-loeschen": {titel: "Ersatzsignal löschen", plan: "bahnhof", gt: ["gt_ErsGT", "gt_SGT-HaGT"], vorher: [{druck: "ErsGT"}, {druck: "A"}], schritte: [
      w(1400, "Das Ersatzsignal leuchtet noch.", {ersatz: "A"}),
      d("HaGT", "Tippe HaGT …"),
      d("A", "… und die Starttaste: Es erlischt sofort.", {ersatz: null})]},
    "vorsignal": {titel: "Folgt dem Hauptsignal", plan: "vorsignal", schritte: [
      w(1500, "Das Vorsignal links zeigt gelb: Am Hauptsignal Halt erwarten.", {"a.vr": "Vr0"}),
      d("A", "Du stellst eine Zugstraße ab dem Hauptsignal: Start …"),
      d("Z1", "… und Ziel."),
      w(1600, "Das Hauptsignal zeigt Fahrt, das Vorsignal folgt von selbst.", {"A.begriff": "Hp1", "a.vr": "Vr1"})]},
    "selbstblock": {titel: "Arbeitet von selbst", plan: "block", schritte: [
      w(1500, "Das Selbstblocksignal steht auf Fahrt, ohne dass du etwas tust.", {"S1.begriff": "Hp1"}),
      {besetzt: ["2,0"], text: "Ein Zug fährt vorbei. Es fällt auf Halt.", gilt: {"S1.begriff": "Hp0"}},
      {besetzt: ["3,0"], frei: ["2,0"], text: "Solange der Abschnitt dahinter besetzt ist, bleibt es dabei.", gilt: {"S1.begriff": "Hp0"}},
      {frei: ["3,0"], text: "Der Abschnitt ist frei: Es kommt von selbst wieder.", gilt: {"S1.begriff": "Hp1"}}]},
    "selbstblock-festhalten": {titel: "Auf Halt festhalten", plan: "block", gt: ["gt_SGT-HaGT"], schritte: [
      d("HaGT", "Tippe HaGT …"),
      d("S1", "… und die Taste am Signal. Es bleibt jetzt auf Halt.", {"S1.begriff": "Hp0"}),
      d("HaGT", "Noch einmal HaGT …"),
      d("S1", "… und die Taste: Es arbeitet wieder von selbst.", {"S1.begriff": "Hp1"})]},
    "zugdeckung": {titel: "Auf Halt und zurück", plan: "zugdeckung", gt: ["gt_SGT-HaGT"], schritte: [
      w(1500, "Das Signal zeigt Kennlicht. Es gilt gerade nicht.", {"Zd1.begriff": "Kl"}),
      d("HaGT", "Tippe HaGT …"),
      d("Zd1", "… und die Taste am Signal: Halt.", {"Zd1.begriff": "Hp0"}),
      d("HaGT", "Noch einmal HaGT …"),
      d("Zd1", "… und die Taste: wieder Kennlicht.", {"Zd1.begriff": "Kl"})]},

    // ------------------------------------------------ Auflösen
    "frt": {titel: "Rangierstraße zurücknehmen", plan: "bahnhof", gt: ["gt_SGT-HaGT", "gt_ZGT-FRT"], vorher: [{druck: "A:rt"}, {druck: "N1:rt"}, {warte: 1500}], schritte: [
      w(1200, "Eine Rangierstraße ist eingestellt. Du brauchst sie nicht mehr.", {"A.begriff": "Sh1"}),
      d("HaGT", "Erst das Signal auf Halt: HaGT …"),
      d("A", "… und Starttaste.", {"A.begriff": "Hp0"}),
      d("FRT", "Dann FRT …"),
      d("A", "… und Starttaste. Das weiße Band erlischt, die Weiche ist frei.", {strassen: 0, "W1.verschlossen": false})]},
    "frt-abgelehnt": {titel: "FRT wird abgelehnt", plan: "bahnhof", gt: ["gt_SGT-HaGT", "gt_ZGT-FRT"], vorher: [...VORHER.strasse, {druck: "HaGT"}, {druck: "A"}], schritte: [
      w(1200, "Diese Zugstraße ist schon festgelegt.", {strassen: 1}),
      d("FRT", "FRT …"),
      d("A", "… und Starttaste: abgelehnt. Hier brauchst du FHT.", {strassen: 1, fehler: "festgelegt"})]},
    "fht": {titel: "Festgelegte Zugstraße auflösen", plan: "bahnhof", gt: ["gt_SGT-HaGT", "gt_FHT"], vorher: VORHER.strasse, schritte: [
      w(1200, "Die Zugstraße ist festgelegt, aber der Zug fährt doch nicht.", {fest: 1}),
      d("HaGT", "Erst das Signal auf Halt: HaGT …"),
      d("A", "… und Starttaste.", {"A.begriff": "Hp0"}),
      d("FHT", "Dann FHT …"),
      d("A", "… und Starttaste. Die Fahrstraße ist weg, das Zählwerk zählt eins weiter.", {strassen: 0, "zaehler.FHT": 1})]},
    "fht-zu-frueh": {titel: "HaGT vergessen", plan: "bahnhof", gt: ["gt_SGT-HaGT", "gt_FHT"], vorher: VORHER.strasse, schritte: [
      d("FHT", "Das Signal zeigt noch Fahrt. Du tippst gleich FHT …"),
      d("A", "… und Starttaste: abgelehnt, und nicht gezählt. Erst muss das Signal auf Halt.", {strassen: 1, "zaehler.FHT": 0, fehler: "erst HaGT"})]},
    "fht-weiche": {titel: "Nur eine Weiche freigeben", plan: "bahnhof", gt: ["gt_SGT-HaGT", "gt_FHT"], vorher: [...VORHER.strasse, {druck: "HaGT"}, {druck: "A"}], schritte: [
      w(1200, "Das Signal steht auf Halt, die Weiche W1 ist noch verschlossen.", {"W1.verschlossen": true}),
      d("FHT", "Tippe FHT …"),
      d("W1", "… und die Weichentaste. Nur diese Weiche wird frei.", {"W1.verschlossen": false, "zaehler.FHT": 1})]},
    "gleistaste": {titel: "Nur einen Gleisabschnitt freigeben", plan: "gleistaste", gt: ["gt_SGT-HaGT", "gt_FHT"], vorher: [...VORHER.strasse, {druck: "HaGT"}, {druck: "A"}], schritte: [
      w(1200, "Der Gleisverschlussmelder an der Taste leuchtet gelb: Der Abschnitt gehört zur Fahrstraße."),
      d("FHT", "Tippe FHT …"),
      d("G1:glt", "… und die Gleistaste. Der Abschnitt wird frei.", {"zaehler.FHT": 1})]},
    "durchrutschweg": {titel: "Was ist ein Durchrutschweg?", plan: "durchrutsch", durchrutschwegZeit: 4, schritte: [
      d("A", "Hinter dem Zielsignal soll ein Stück Gleis frei bleiben. Start …"),
      d("N1", "… und Ziel."),
      w(1500, "Auch das Gleis hinter dem Ziel wird gelb: Hier darf ein Zug durchrutschen, der zu spät bremst.", {dwege: 1, fest: 1}),
      {zug: true, dauer: 4000, text: "Der Zug kommt an. Der Durchrutschweg blinkt.", gilt: {dwege: 1, strassen: 0}},
      w(4400, "Steht der Zug sicher, löst er sich von selbst auf. In echt nach 60 Sekunden.", {dwege: 0})]},
    "drgt": {titel: "Durchrutschweg zurücknehmen", plan: "durchrutsch", gt: ["gt_DRGT-ZfLT", "gt_ZGT-FRT"], vorher: [...VORHER.strasse, {zug: true}, {warte: 6000}], schritte: [
      w(1400, "Der Zug ist da, der Durchrutschweg blinkt noch. Du willst nicht warten.", {dwege: 1, strassen: 0}),
      d("DRGT", "Tippe DRGT …"),
      d("FRT", "… dann FRT …"),
      d("N1", "… dann die Zieltaste. Der Durchrutschweg ist frei.", {dwege: 0})]},
    "dht": {titel: "Hilfsweise auflösen", plan: "durchrutsch", gt: ["gt_SGT-HaGT", "gt_DHT"], vorher: [...VORHER.strasse, {druck: "HaGT"}, {druck: "A"}], schritte: [
      w(1400, "Die Einfahrt steht noch, ihr Signal zeigt Halt. Du brauchst das Gleis hinter dem Ziel.", {dwege: 1, "A.begriff": "Hp0"}),
      d("DHT", "Tippe DHT …"),
      d("N1", "… und die Zieltaste. Der Durchrutschweg ist weg, das Zählwerk zählt.", {dwege: 0, "zaehler.DHT": 1})]},

    // ------------------------------------------------ Modellbahn, Streckenblock
    "lagemeldung": {titel: "Lagemeldung aus und ein", plan: "bahnhof", gt: ["gt_LM"], schritte: [
      w(1400, "Die Weiche zeigt ihre Lage dauernd an.", {lagemeldung: true}),
      d("LM", "Tippe LM. Die Weiche wird dunkel, wie im Vorbild.", {lagemeldung: false}),
      d("W1", "Jetzt zeigt sie ihre Lage nur noch auf Druck."),
      d("LM", "Noch einmal LM: Die Anzeige ist wieder dauernd an.", {lagemeldung: true})]},
    "stop-go": {titel: "Strom aus und wieder ein", plan: "bahnhof", gt: ["gt_STOP-GO", "gt_WGT"], schritte: [
      d("STOP", "Gefahr? Tippe STOP. Es wirkt sofort, ohne zweite Taste.", {gleisspannung: false}),
      d("WGT", "Der Tisch ist gesperrt: WGT …"),
      d("W1", "… und Weichentaste stellen nichts mehr.", {"W1.lage": "gerade", "W1.lauf": undefined}),
      d("GO", "Tippe GO. Der Strom ist wieder da.", {gleisspannung: true}),
      d("WGT", "Jetzt geht es wieder: WGT …"),
      d("W1", "… und Weichentaste.", {"W1.lauf": "abzweig"}),
      w(1600, "Die Weiche liegt in der neuen Lage.", {"W1.lage": "abzweig"})]},
    "erlaubnis": {titel: "Erlaubnis abgeben", plan: "erlaubnis", gt: ["gt_EaGT"], schritte: [
      w(1400, "Die Erlaubnis für das eingleisige Streckengleis liegt bei dir."),
      d("EaGT", "Tippe EaGT …"),
      d("E1:eat", "… und die Taste im Erlaubnisfeld. Der Nachbar hat sie jetzt.", {"E1.erlaubnis": "abgegeben"}),
      d("EaGT", "Im Simulator holst du sie genauso zurück: EaGT …"),
      d("E1:eat", "… und dieselbe Taste.", {"E1.erlaubnis": "hier"})]},
    "besetzt": {titel: "Rot heißt besetzt", plan: "bahnhof", schritte: [
      w(1200, "Ein freies Gleis ist dunkel."),
      {besetzt: ["2,0"], text: "Steht ein Fahrzeug im Abschnitt, leuchtet er rot."},
      {besetzt: ["3,0"], frei: ["2,0"], text: "Der Zug fährt weiter, das Rot wandert mit."},
      {frei: ["3,0"], text: "Alles ist wieder frei."}]},

    // ------------------------------------------------ Weitere Felder im Gleis
    "dreiweg": {titel: "Dreimal WGT", plan: "dreiweg", gt: ["gt_WGT"], schritte: [
      w(1400, "Diese Weiche hat drei Wege. Sie liegt geradeaus.", {"W1.lage": "gerade"}),
      d("WGT", "Tippe WGT …"),
      d("W1", "… und die Weichentaste. Sie läuft in die nächste Lage."),
      w(1600, "Erster Abzweig.", {"W1.lauf": null}),
      d("WGT", "Noch einmal WGT …"),
      d("W1", "… und Weichentaste."),
      w(1600, "Zweiter Abzweig. Mit dem dritten Mal liegt sie wieder geradeaus.", {"W1.lauf": null})]},
    "kreuzung": {titel: "Nur einer darf", plan: "kreuzung", schritte: [
      d("A", "Zwei Gleise kreuzen sich. Du stellst eine Zugstraße geradeaus: Start …"),
      d("Z1", "… und Ziel."),
      w(1500, "Das Signal A zeigt Fahrt.", {"A.begriff": "Hp1"}),
      d("C", "Jetzt noch eine über das andere Gleis: Start …"),
      d("Z2", "… und Ziel: abgelehnt. Die Züge würden sich auf der Kreuzung treffen.", {strassen: 1, fehler: "liegt schon in einer Fahrstraße"})]},
    "ueberfuehrung": {titel: "Beide dürfen", plan: "ueberfuehrung", schritte: [
      d("A", "Hier liegt ein Gleis über dem anderen. Du stellst eine Zugstraße geradeaus: Start …"),
      d("Z1", "… und Ziel."),
      w(1500, "Das Signal A zeigt Fahrt.", {"A.begriff": "Hp1"}),
      d("C", "Und eine über das andere Gleis: Start …"),
      d("Z2", "… und Ziel."),
      w(1500, "Beide Züge dürfen gleichzeitig fahren.", {strassen: 2, "C.begriff": "Hp1"})]},
    "ausfahrsperre": {titel: "Der nächste Zug wartet", plan: "ausfahrsperre", vorher: [{druck: "N1"}, {druck: "Z1"}, {warte: 1500}], schritte: [
      {zug: true, besetzt: ["3,0"], dauer: 5500, text: "Der Zug fährt auf die Strecke. Der Ausfahrsperrmelder leuchtet blau.", gilt: {strassen: 0, "Z1.sperre": "wirksam"}},
      d("N1", "Du stellst schon die nächste Ausfahrt: Start …"),
      d("Z1", "… und Ziel."),
      w(1500, "Die Fahrstraße wartet, das Signal bleibt Halt: Voraus fährt noch ein Zug.", {"N1.begriff": "Hp0", strassen: 1}),
      {frei: ["3,0"], text: "Die Strecke ist geräumt. Das Signal kommt von selbst.", gilt: {"N1.begriff": "Hp1"}}]},

    "gleiswechsel": {titel: "Regelgleis und Gegengleis", plan: "gleiswechsel", schritte: [
      d("A", "Rechts geht es auf eine zweigleisige Strecke. Unten liegt das Regelgleis: Start …"),
      d("Z1", "… und Ziel."),
      w(1800, "Das Signal zeigt Fahrt. Das Zs 6 bleibt dunkel, der Zug fährt ganz normal rechts.", {"A.begriff": "Hp1", "anzeiger 1,1": false}),
      {zug: true, dauer: 6500, text: "Der Zug fährt.", gilt: {strassen: 0}},
      {frei: ["4,1"], text: "Die Strecke ist frei."},
      d("A", "Der nächste Zug soll auf das obere Gleis: Start …"),
      d("Z2", "… und Ziel."),
      w(2200, "Jetzt leuchtet das Zs 6: Es geht auf das Gegengleis.", {"A.begriff": "Hp2", "anzeiger 1,1": true})]},

    // ------------------------------------------------ Signale: sperren, Block, Kennlicht
    "signal-sperren": {titel: "Signal sperren", plan: "rangieren", gt: ["gt_LsSpT-LsESpT"], schritte: [
      d("LsSpT", "Hier soll niemand losfahren. Tippe LsSpT …"),
      d("Ls1:rt", "… und die Signaltaste. Das Signal ist gesperrt.", {"Ls1.signalSperre": true}),
      d("Ls1:rt", "Zur Probe eine Rangierstraße: Start …"),
      d("Z1", "… und Ziel: abgelehnt.", {strassen: 0, fehler: "gesperrt"})]},
    "signal-entsperren": {titel: "Signal entsperren", plan: "rangieren", gt: ["gt_LsSpT-LsESpT"], vorher: [{druck: "LsSpT"}, {druck: "Ls1:rt"}], schritte: [
      w(1200, "Das Signal ist gesperrt.", {"Ls1.signalSperre": true}),
      d("LsESpT", "Tippe LsESpT …"),
      d("Ls1:rt", "… und die Signaltaste. Es ist wieder frei.", {"Ls1.signalSperre": false}),
      d("Ls1:rt", "Jetzt geht die Rangierstraße: Start …"),
      d("Z1", "… und Ziel."),
      w(1500, "Sh 1: Die Rangierfahrt darf los.", {"Ls1.begriff": "Sh1"})]},
    "sgt": {titel: "Wieder arbeiten lassen", plan: "block", gt: ["gt_SGT-HaGT"], vorher: [{druck: "HaGT"}, {druck: "S1"}], schritte: [
      w(1400, "Das Selbstblocksignal wird auf Halt festgehalten.", {"S1.begriff": "Hp0"}),
      d("SGT", "Tippe SGT …"),
      d("S1", "… und die Taste am Signal. Es arbeitet wieder von selbst.", {"S1.begriff": "Hp1"})]},
    "block-sperren": {titel: "Blocksignal sperren und entsperren", plan: "block", gt: ["gt_BlSpT-BlESpT"], schritte: [
      d("BlSpT", "Auf der Strecke wird gearbeitet. Tippe BlSpT …"),
      d("S1", "… und die Taste am Blocksignal. Es bleibt auf Halt.", {"S1.begriff": "Hp0"}),
      d("BlESpT", "Die Arbeit ist fertig: BlESpT …"),
      d("S1", "… und dieselbe Taste. Es arbeitet wieder von selbst.", {"S1.begriff": "Hp1"})]},
    "block-grundstellung": {titel: "Block hängt", plan: "blockhaengt", gt: ["gt_BlGrT"], vorher: [{druck: "A"}, {druck: "Z1"}, {warte: 1500}, {besetzt: ["2,0"]}, {frei: ["2,0"]}], schritte: [
      w(2400, "Der Abschnitt ist frei, trotzdem bleibt das Blocksignal auf Halt: Das nächste Signal zeigte noch Fahrt.", {"S1.begriff": "Hp0"}),
      d("BlGrT", "Die Strecke ist leer, du hast nachgesehen. Tippe BlGrT …"),
      d("S1", "… und die Taste am Blocksignal. Es kommt wieder.", {"S1.begriff": "Hp1"})]},
    "kennlicht": {titel: "Kennlicht einschalten", plan: "kennlicht", gt: ["gt_KeGT", "gt_SGT-HaGT"], schritte: [
      d("KeGT", "Dieses Signal wird gerade nicht gebraucht. Tippe KeGT …"),
      d("Ls1:rt", "… und die Signaltaste. Es zeigt Kennlicht und gilt nicht mehr.", {"Ls1.begriff": "Kl"}),
      d("HaGT", "Zurück geht es mit HaGT …"),
      d("Ls1:rt", "… und der Signaltaste: wieder Halt.", {"Ls1.begriff": "Hp0"})]},
    "gegengleis": {titel: "Zs 8 geben", plan: "bahnhof", gt: ["gt_FfGT"], ersatzsignalDauer: 4, schritte: [
      w(1500, "Ein Zug soll ausnahmsweise auf dem Gegengleis fahren. Den Weg hast du selbst geprüft."),
      d("FfGT", "Tippe FfGT …"),
      d("A", "… und die Starttaste. Der Melder leuchtet, das Zählwerk zählt.", {ersatz: "A", "zaehler.FfGT": 1, "A.begriff": "Hp0"}),
      w(4200, "Nach einiger Zeit erlischt es von selbst.", {ersatz: null})]},
    "hupe": {titel: "Signal fällt auf Halt", plan: "bahnhof", gt: ["gt_HUT"], vorher: VORHER.strasse, schritte: [
      {besetzt: ["2,0"], text: "Im Fahrweg wird plötzlich ein Gleis besetzt. Das Signal fällt auf Halt, der Melder S blinkt.", gilt: {"A.begriff": "Hp0", "stoerung.S": true, fehler: "fällt auf Halt"}},
      d("HUT", "Du hast es gesehen: Tippe HUT. Der Melder geht aus.", {"stoerung.S": false}),
      w(1500, "Das Signal bleibt auf Halt. Behebe die Ursache, dann wiederhole Start und Ziel.", {"A.begriff": "Hp0"})]},
    "wecker": {titel: "Weiche lässt sich nicht stellen", plan: "bahnhof", gt: ["gt_WSpT-WESpT", "gt_WUT"], vorher: [{druck: "WSpT"}, {druck: "W1"}], schritte: [
      d("A", "Die Weiche W1 ist gesperrt. Du stellst eine Zugstraße darüber: Start …"),
      d("N2", "… und Ziel. Der Melder W blinkt: Eine Weiche läuft nicht.", {"stoerung.W": true, fehler: "gesperrt"}),
      d("WUT", "Tippe WUT. Der Melder W geht aus …", {"stoerung.W": false}),
      w(1500, "… und der Verschlussmelder zeigt weiter, welche Weiche es ist.", {"W1.mahnt": true})]},

    // ------------------------------------------------ Fahrstraßen: Umfahrweg, Sperren, Selbststellbetrieb
    "umfahrweg": {titel: "Über den Umweg", plan: "umfahr", gt: ["gt_WGT", "gt_UFGT-MGT"], schritte: [
      w(1800, "Von A nach N1 gibt es zwei Wege. Normal nimmt das Stellwerk den geraden."),
      d("WGT", "Lege zuerst die Weiche in den Umweg: WGT …"),
      d("W1", "… und Weichentaste."),
      w(1600, "Sie liegt.", {"W1.lage": "abzweig"}),
      d("UFGT", "Tippe UFGT allein …", {auswahl: "UFGT"}),
      d("A", "… dann Start …"),
      d("N1", "… und Ziel."),
      w(1800, "Die Zugstraße läuft unten herum ein.", {"W2.lage": "abzweig", "A.begriff": "Hp2", fest: 1})]},
    "ohne-fahrleitung": {titel: "Gleis ohne Fahrleitung", plan: "fahrleitung", gt: ["gt_FfrT"], schritte: [
      d("A", "Gleis 2 hat keine Fahrleitung. Du stellst eine Zugstraße dorthin: Start …"),
      d("N2", "… und Ziel: abgelehnt. Eine E-Lok käme dort nicht weiter.", {strassen: 0, fehler: "keine Fahrleitung"}),
      d("FfrT", "Es ist eine Diesellok. Tippe FfrT allein …"),
      d("A", "… dann Start …"),
      d("N2", "… und Ziel."),
      w(1800, "Jetzt läuft die Zugstraße ein.", {fest: 1, "A.begriff": "Hp2"})]},
    "strassen-sperren": {titel: "Gleis für Fahrstraßen sperren", plan: "bahnhof", gt: ["gt_FSpT-SpUT-FESpT"], schritte: [
      d("FSpT", "In Gleis 1 soll nichts mehr fahren. Tippe FSpT …"),
      d("N1", "… und die Taste am Ende von Gleis 1. Sie bekommt einen roten Ring.", {"N1.strassenSperre": true}),
      d("A", "Zur Probe: Start …"),
      d("N1", "… und Ziel: abgelehnt.", {strassen: 0, fehler: "gesperrt"}),
      d("FESpT", "Wieder freigeben: FESpT …"),
      d("N1", "… und dieselbe Taste.", {"N1.strassenSperre": false})]},
    "selbststellbetrieb": {titel: "Der Zug stellt sich den Weg", plan: "strecke", gt: ["gt_SBET"], schritte: [
      d("SBET", "Tippe SBET …"),
      d("A", "… und die Starttaste. Ihr grüner Ring und der Melder A zeigen: Selbststellbetrieb.", {strassen: 0}),
      {besetzt: ["0,0"], dauer: 2600, text: "Ein Zug kommt. Die Zugstraße stellt sich von selbst ein.", gilt: {fest: 1, "A.begriff": "Hp1"}},
      {frei: ["0,0"], zug: true, dauer: 6500, text: "Er fährt durch, die Zugstraße löst sich auf. Der nächste Zug bekommt wieder eine.", gilt: {strassen: 0}}]},
    "selbststell-aus": {titel: "Selbststellbetrieb beenden", plan: "strecke", gt: ["gt_SBRT"], vorher: [{druck: "SBET"}, {druck: "A"}], schritte: [
      w(1400, "Das Signal A ist im Selbststellbetrieb."),
      d("SBRT", "Tippe SBRT …"),
      d("A", "… und die Starttaste. Der grüne Ring ist weg.", {"A.sb": null}),
      {besetzt: ["0,0"], dauer: 2400, text: "Ein Zug kommt. Er wartet, bis du die Zugstraße stellst.", gilt: {strassen: 0, "A.begriff": "Hp0"}}]},
    "selbststell-wartet": {titel: "Der Weg ist noch besetzt", plan: "strecke", gt: ["gt_SBRT"], vorher: [{druck: "SBET"}, {druck: "A"}, {besetzt: ["2,0"]}], schritte: [
      {besetzt: ["0,0"], dauer: 2600, text: "Ein Zug kommt, aber der vorige ist noch im Weg. Der Melder SB blinkt.", gilt: {strassen: 0}},
      {frei: ["2,0"], dauer: 2600, text: "Der Weg ist frei: Jetzt stellt sich die Zugstraße von selbst.", gilt: {fest: 1, "A.begriff": "Hp1"}}]},

    // ------------------------------------------------ Bahnübergang, Achszähler, Tisch
    "bue-schliessen": {titel: "Von Hand schließen und öffnen", plan: "uebergang", gt: ["gt_ET", "gt_HAT"], schritte: [
      d("ET", "Tippe ET …"),
      d("B1:buet", "… und die Taste am Bahnübergang. Er schließt.", {"B1.geschlossen": true}),
      d("HAT", "Zum Öffnen HAT …"),
      d("B1:buet", "… und dieselbe Taste. Er öffnet, das Zählwerk zählt.", {"B1.geschlossen": false, "zaehler.HAT": 1})]},
    "bue-abgelehnt": {titel: "Eine Fahrstraße führt darüber", plan: "uebergang", gt: ["gt_HAT"], vorher: [{druck: "A"}, {druck: "Z1"}, {warte: 1500}], schritte: [
      w(1400, "Eine Zugstraße führt über den geschlossenen Bahnübergang.", {"B1.geschlossen": true}),
      d("HAT", "Du versuchst zu öffnen: HAT …"),
      d("B1:buet", "… und die Taste: abgelehnt. Gleich kommt ein Zug.", {"B1.geschlossen": true, "zaehler.HAT": 0, fehler: "Fahrstraße"})]},
    "bue-dauernd": {titel: "Dauernd geschlossen", plan: "uebergang", gt: ["gt_DET-DELT"], schritte: [
      d("DET", "Der Bahnübergang soll zu bleiben. Tippe DET …"),
      d("B1:buet", "… und die Taste am Bahnübergang. Er schließt.", {"B1.geschlossen": true, "B1.dauerzu": true}),
      w(1500, "Auch hinter einem Zug geht er jetzt nicht auf.", {"B1.geschlossen": true}),
      d("DELT", "Wieder normal: DELT …"),
      d("B1:buet", "… und die Taste. Er öffnet.", {"B1.geschlossen": false, "B1.dauerzu": false})]},
    "achszaehler": {titel: "Gleis frei melden", plan: "achszaehler", gt: ["gt_AzGrT"], schritte: [
      {besetzt: ["1,0", "2,0"], text: "Das Gleis ist von Hand besetzt gesetzt, aber leer. Du hast nachgesehen."},
      d("AzGrT", "Tippe AzGrT …"),
      d("G1:glt", "… und die Gleistaste. Das Gleis ist frei, das Zählwerk zählt.", {"zaehler.AzGrT": 1})]},
    "tag-nacht": {titel: "Tag und Nacht", plan: "bahnhof", gt: ["gt_Tag-Nacht"], vorher: VORHER.strasse, schritte: [
      d("NaT", "Abends blendet der Tisch? Tippe Nacht.", {nacht: true}),
      d("TaT", "Tippe Tag, dann ist er wieder hell.", {nacht: false})]},
    "helligkeit": {titel: "Drei Stufen", plan: "bahnhof", gt: ["gt_Helligkeit"], vorher: VORHER.strasse, schritte: [
      d("Hs2", "Tippe die Taste bei II: etwas dunkler.", {helligkeit: 2}),
      d("Hs3", "Bei III ist der Tisch am dunkelsten.", {helligkeit: 3}),
      d("Hs1", "Bei I ist er wieder hell.", {helligkeit: 1})]},
    "stelltaste": {titel: "Tisch ein und aus", plan: "bahnhof", gt: ["gt_StT"], schritte: [
      w(1400, "Der Tisch ist eingeschaltet: Alle Weichen zeigen ihre Lage.", {lagemeldung: true}),
      d("StT", "Tippe StT. Die Weichen werden dunkel, bedienen geht weiter.", {lagemeldung: false}),
      d("StT", "Noch einmal StT: Der Tisch ist wieder ein.", {lagemeldung: true})]},
  };

  // ---------------------------------------------------------------- Themen: was die Erklärung zeigt
  const t = (titel, wozu, szenen, seite) => ({titel, wozu, szenen, seite});
  const HELL = t("Helligkeitsstufen", "Drei Stufen für den Stelltisch: I ist hell, III ist dunkel. Im Vorbild regeln sie die Signallampen draußen.", ["helligkeit"], "tasten-modellbahn#tag-nacht-und-helligkeit");
  const THEMEN = {
    WGT: t("WGT – Weiche umstellen", "Die Weichengruppentaste stellt zusammen mit einer Weichentaste genau diese Weiche um.",
      ["weiche-umstellen", "weiche-verschlossen"], "tasten-weichen#wgt-weiche-umstellen"),
    WHT: t("WHT – besetzte Weiche umstellen", "Die Weichenhilfstaste stellt eine Weiche um, die besetzt gemeldet ist. Sie hebt eine Sicherung auf und wird gezählt.",
      ["weiche-besetzt"], "tasten-weichen#wht-besetzte-weiche-umstellen"),
    WSpT: t("WSpT – Weiche sperren", "Eine gesperrte Weiche bleibt liegen, bis du sie wieder entsperrst.",
      ["weiche-sperren", "nicht-festgelegt"], "tasten-weichen#wspt-weiche-sperren"),
    WESpT: t("WESpT – Weiche entsperren", "Hebt die Sperre einer Weiche wieder auf.", ["weiche-entsperren"], "tasten-weichen#wespt-weiche-entsperren"),
    HaGT: t("HaGT – Signal auf Halt", "Die Signalhaltgruppentaste stellt ein Signal auf Halt. Sie löscht auch ein Ersatzsignal.",
      ["signal-halt", "signal-wieder-fahrt", "ersatzsignal-loeschen"], "tasten-signale#hagt-signal-auf-halt"),
    ErsGT: t("ErsGT – Ersatzsignal", "Erlaubt einem Zug die Fahrt an einem Signal vorbei, das nicht auf Fahrt geht. Den Weg prüfst du dann selbst. Die Taste wird gezählt.",
      ["ersatzsignal", "ersatzsignal-loeschen"], "tasten-signale#ersgt-ersatzsignal"),
    FRT: t("FRT – Fahrstraße zurücknehmen", "Nimmt eine Rangierstraße oder eine noch nicht festgelegte Zugstraße zurück. Wird nicht gezählt.",
      ["frt", "frt-abgelehnt"], "tasten-fahrstrassen#frt-fahrstrasse-zuruecknehmen"),
    FHT: t("FHT – Fahrstraße hilfsweise auflösen", "Löst eine festgelegte Fahrstraße auf, ganz oder nur ein Stück. Sie hebt eine Sicherung auf und wird gezählt.",
      ["fht", "fht-zu-frueh", "fht-weiche"], "tasten-fahrstrassen#fht-fahrstrasse-hilfsweise-aufloesen"),
    DRGT: t("DRGT – Durchrutschweg zurücknehmen", "Gibt den Durchrutschweg hinter dem Zielsignal frei, bevor er sich nach der Zeit selbst auflöst.",
      ["drgt", "durchrutschweg"], "tasten-fahrstrassen#drgt-durchrutschweg-zuruecknehmen"),
    DHT: t("DHT – Durchrutschweg hilfsweise auflösen", "Löst den Durchrutschweg auf, solange die Einfahrzugstraße noch steht. Wird gezählt.",
      ["dht", "durchrutschweg"], "tasten-fahrstrassen#dht-durchrutschweg-hilfsweise-aufloesen"),
    EaGT: t("EaGT – Erlaubnis abgeben", "Gibt die Erlaubnis für ein eingleisiges Streckengleis an den Nachbarn ab.", ["erlaubnis"], "tasten-modellbahn#eagt-erlaubnis-abgeben"),
    LM: t("LM – Lagemeldung", "Zeigt die Lage aller Weichen dauernd an oder nur auf Tastendruck. Wirkt allein, ohne zweite Taste.",
      ["lagemeldung"], "tasten-modellbahn#lm-lagemeldung"),
    STOP: t("STOP – Strom aus", "Schaltet die Gleisspannung sofort ab. Alle Züge bleiben stehen, der Tisch ist gesperrt.", ["stop-go"], "tasten-modellbahn#stop-und-go-gleisspannung"),
    GO: t("GO – Strom ein", "Schaltet die Gleisspannung wieder ein und gibt den Tisch frei.", ["stop-go"], "tasten-modellbahn#stop-und-go-gleisspannung"),

    WUT: t("WUT – Wecker abstellen", "Der Melder W blinkt, wenn eine Weiche beim Einstellen nicht laufen kann. Dazu läutet der Wecker. WUT stellt ihn ab und bestätigt, dass du es gesehen hast.",
      ["wecker"], "tasten-weichen#wut-wecker-abstellen"),
    SGT: t("SGT – Signal wieder arbeiten lassen", "Gibt ein Selbstblocksignal frei, das du auf Halt festgehalten hast. Ein Zugdeckungssignal schaltet sie zurück auf Kennlicht.",
      ["sgt"], "tasten-signale#sgt-signal-wieder-arbeiten-lassen"),
    LsSpT: t("LsSpT – Signal sperren", "An einem gesperrten Signal beginnt keine Fahrstraße, und keine führt daran vorbei.", ["signal-sperren"], "tasten-signale#lsspt-und-lsespt-signal-sperren"),
    LsESpT: t("LsESpT – Signal entsperren", "Hebt die Sperre eines Signals wieder auf.", ["signal-entsperren"], "tasten-signale#lsspt-und-lsespt-signal-sperren"),
    KeGT: t("KeGT – Kennlicht", "Schaltet ein Sperrsignal ab, das gerade nicht gebraucht wird. Es zeigt dann Kennlicht und gilt nicht.", ["kennlicht"], "tasten-signale#kegt-kennlicht"),
    FfGT: t("FfGT – Fahrt auf dem Gegengleis", "Gibt das Signal Zs 8: Der Zug darf ausnahmsweise auf dem Gegengleis fahren. Den Weg prüfst du selbst. Die Taste wird gezählt.",
      ["gegengleis"], "tasten-signale#ffgt-fahrt-auf-dem-gegengleis"),
    HUT: t("HUT – Hupe abstellen", "Der Melder S blinkt, wenn ein Signal unerwartet auf Halt fällt. Dazu tönt die Hupe. HUT stellt sie ab und bestätigt, dass du es gesehen hast.",
      ["hupe"], "tasten-signale#hut-hupe-abstellen"),
    BlSpT: t("BlSpT – Blocksignal sperren", "Hält ein Selbstblocksignal auf Halt, bis du es wieder entsperrst.", ["block-sperren"], "tasten-signale#blspt-blespt-und-blgrt-streckenblock"),
    BlESpT: t("BlESpT – Blocksignal entsperren", "Lässt ein gesperrtes Selbstblocksignal wieder von selbst arbeiten.", ["block-sperren"], "tasten-signale#blspt-blespt-und-blgrt-streckenblock"),
    BlGrT: t("BlGrT – Block in Grundstellung", "Hilft, wenn ein Selbstblocksignal auf Halt hängt, obwohl die Strecke leer ist.", ["block-grundstellung"], "tasten-signale#blspt-blespt-und-blgrt-streckenblock"),
    UFGT: t("UFGT – Umfahrweg", "Stellt eine Fahrstraße über einen anderen Weg ein: so, wie du die Weichen vorher gelegt hast.", ["umfahrweg"], "tasten-fahrstrassen#ufgt-umfahrweg"),
    FfrT: t("FfrT – Gleis ohne Fahrleitung", "Erlaubt eine Fahrstraße in ein Gleis ohne Fahrleitung. So landet keine E-Lok aus Versehen dort.", ["ohne-fahrleitung"], "tasten-fahrstrassen#ffrt-gleis-ohne-fahrleitung"),
    FSpT: t("FSpT – Fahrstraßen sperren", "Zu dieser Start- oder Zieltaste lässt sich keine Fahrstraße mehr einstellen. Wie die Taste im Vorbild genau wirkt, ist nicht belegt; so ist sie bei uns gebaut.",
      ["strassen-sperren"], "tasten-fahrstrassen#fspt-und-fespt-fahrstrassen-sperren"),
    FESpT: t("FESpT – Fahrstraßen entsperren", "Erlaubt an einer gesperrten Start- oder Zieltaste wieder Fahrstraßen.", ["strassen-sperren"], "tasten-fahrstrassen#fspt-und-fespt-fahrstrassen-sperren"),
    SBET: t("SBET – Selbststellbetrieb ein", "Ab jetzt stellt jeder Zug, der auf dieses Signal zufährt, seine Zugstraße selbst.",
      ["selbststellbetrieb", "selbststell-wartet"], "tasten-fahrstrassen#sbet-und-sbrt-selbststellbetrieb"),
    SBRT: t("SBRT – Selbststellbetrieb aus", "Danach stellst du die Zugstraßen an diesem Signal wieder selbst. Der Melder SB blinkt, wenn ein Zug warten muss.",
      ["selbststell-aus", "selbststell-wartet"], "tasten-fahrstrassen#sbet-und-sbrt-selbststellbetrieb"),
    ET: t("ET – Bahnübergang schließen", "Schließt einen Bahnübergang von Hand, ohne Fahrstraße.", ["bue-schliessen"], "tasten-weitere#et-und-hat-schliessen-und-oeffnen"),
    HAT: t("HAT – Bahnübergang öffnen", "Öffnet einen Bahnübergang hilfsweise. Führt eine Fahrstraße darüber, bleibt er zu. Die Taste wird gezählt.",
      ["bue-schliessen", "bue-abgelehnt"], "tasten-weitere#et-und-hat-schliessen-und-oeffnen"),
    DET: t("DET – Bahnübergang dauernd schließen", "Der Bahnübergang bleibt geschlossen, auch hinter einem Zug, bis du DELT drückst.", ["bue-dauernd"], "tasten-weitere#det-und-delt-dauernd-geschlossen"),
    DELT: t("DELT – Dauereinschaltung löschen", "Der Bahnübergang öffnet und arbeitet wieder mit den Fahrstraßen.", ["bue-dauernd"], "tasten-weitere#det-und-delt-dauernd-geschlossen"),
    AzGrT: t("AzGrT – Achszähler in Grundstellung", "Meldet ein Gleis wieder frei, das von Hand besetzt gesetzt wurde. Einen echten Gleismelder übergeht sie nicht. Sie wird gezählt.",
      ["achszaehler"], "tasten-weitere#azgrt-achszaehler"),
    StT: t("StT – Stelltisch ein und aus", "Schaltet die Lageanzeige aller Weichen ein und aus, genau wie LM.", ["stelltaste"], "tasten-modellbahn#stt-stelltisch-ein-und-aus"),
    TaT: t("Tag – heller Stelltisch", "Im Vorbild stellt die Taste die Signale draußen auf Tageshelligkeit. Bei uns macht sie den Tisch hell.", ["tag-nacht"], "tasten-modellbahn#tag-nacht-und-helligkeit"),
    NaT: t("Nacht – dunkler Stelltisch", "Im Vorbild stellt die Taste die Signale draußen auf Nachthelligkeit. Bei uns macht sie den Tisch dunkler.", ["tag-nacht"], "tasten-modellbahn#tag-nacht-und-helligkeit"),
    Hs1: HELL, Hs2: HELL, Hs3: HELL,

    dreiweg: t("Dreiwegweiche", "Eine Weiche mit drei Wegen. Jedes WGT stellt sie eine Lage weiter.", ["dreiweg", "weiche-sperren"], "tasten-gleisbild#dreiwegweiche"),
    ekw: t("Einfache Kreuzungsweiche", "Zwei Gleise kreuzen sich, und nur auf einer Seite kannst du wechseln. Mit WGT stellst du sie um.", ["dkw"], "tasten-gleisbild#kreuzungsweiche"),
    kreuzung: t("Kreuzung", "Zwei Gleise kreuzen sich ohne Weiche. Es kann immer nur eine Fahrstraße darüber führen.", ["kreuzung"], "tasten-gleisbild#kreuzung-und-ueberfuehrung"),
    ueberfuehrung: t("Überführung", "Ein Gleis führt über das andere. Beide Fahrstraßen gehen gleichzeitig.", ["ueberfuehrung"], "tasten-gleisbild#kreuzung-und-ueberfuehrung"),
    ausfahrsperre: t("Zieltaste mit Ausfahrsperrmelder", "Leuchtet er blau, fährt voraus noch ein Zug. Die nächste Ausfahrt wartet, bis er die Strecke geräumt hat.",
      ["ausfahrsperre", "zugstrasse"], "tasten-gleisbild#zieltaste-mit-ausfahrsperrmelder"),
    zweiZiele: t("Gleis mit zwei Zieltasten", "Ein Ziel für Zugstraßen aus beiden Richtungen: Jede Taste gilt als Ziel dieses Gleises.", ["zugstrasse"], "tasten-gleisbild#zieltaste"),
    uebergang: t("Übergangstasten", "Hier endet dein Stellbereich, das Gleis geht in einen anderen Bereich über. Die Tasten sind das Ziel deiner Fahrstraße.",
      ["rangierstrasse", "zugstrasse"], "tasten-gleisbild#uebergangstasten"),
    kennlichtSignal: t("Sperrsignal mit Kennlicht", "Die graue Taste ist Start und Ziel für Rangierfahrten. Mit KeGT schaltest du das Signal ab, wenn es nicht gebraucht wird.",
      ["sperrsignal", "kennlicht", "signal-sperren"], "tasten-signale#kegt-kennlicht"),

    weiche: t("Weichentaste", "Allein zeigt sie die Lage der Weiche. Mit einer blauen Gruppentaste stellt oder sperrt sie die Weiche.",
      ["weiche-umstellen", "weiche-lage", "weiche-sperren", "weiche-besetzt"], "tasten-gleisbild#weichentaste"),
    schluesselweiche: t("Schlüsselweiche", "Eine Handweiche. Am Tisch gibst du nur den Schlüssel frei, gestellt wird sie vor Ort.",
      ["schluesselweiche"], "tasten-gleisbild#schluesselweiche"),
    dkw: t("Kreuzungsweiche", "Zwei Gleise kreuzen sich, und du kannst zwischen ihnen wechseln. Mit WGT stellst du sie um.", ["dkw"], "tasten-gleisbild#kreuzungsweiche"),
    gleissperre: t("Gleissperre", "Hält Wagen auf, die wegrollen, bevor sie eine Fahrstraße erreichen. Du bedienst sie wie eine Weiche.",
      ["gleissperre"], "tasten-gleisbild#gleissperre"),
    ortsbedient: t("Weiche ohne Taste", "Diese Weiche hat am Tisch keine Taste. Eine Fahrstraße darüber stellt sie mit.", [], "weichen#weitere-formen"),
    starttaste: t("Hauptsignal mit Starttaste", "Hier beginnt eine Zugstraße: erst diese Taste, dann das Ziel. Am Ende einer Fahrstraße ist dieselbe Taste das Ziel.",
      ["zugstrasse", "zugfahrt", "signal-halt", "nicht-festgelegt", "flankenschutz", "selbststellbetrieb", "zeitfenster"], "tasten-gleisbild#starttaste-am-hauptsignal"),
    rangiertaste: t("Rangierstraßentaste", "Die graue Taste ist Start und Ziel für Rangierfahrten.", ["rangierstrasse", "sperrsignal", "besetztes-ziel", "frt"], "tasten-gleisbild#rangierstrassentaste"),
    zieltaste: t("Zieltaste", "Hier endet eine Zugstraße. Tippe sie als zweite Taste, nach dem Start.", ["zugstrasse", "zeitfenster"], "tasten-gleisbild#zieltaste"),
    vorsignal: t("Vorsignal", "Kündigt an, was das nächste Hauptsignal zeigt. Es hat keine Taste.", ["vorsignal"], "tasten-signale#vorsignal"),
    selbstblock: t("Selbstblocksignal", "Dieses Signal arbeitet von selbst. Mit HaGT hältst du es auf Halt fest.", ["selbstblock", "selbstblock-festhalten"], "tasten-signale#selbstblocksignal"),
    zugdeckung: t("Zugdeckungssignal", "Teilt ein langes Bahnsteiggleis für zwei Züge. Zeigt es Kennlicht, gilt es nicht.", ["zugdeckung"], "tasten-signale#zugdeckungssignal"),
    gleistaste: t("Gleistaste", "Steht für einen Gleisabschnitt. Mit FHT oder FRT gibst du nur diesen Abschnitt frei, mit AzGrT meldest du ihn frei.", ["gleistaste", "achszaehler"], "tasten-gleisbild#gleistaste"),
    erlaubnis: t("Erlaubnisfeld", "Zeigt, wer auf dem eingleisigen Streckengleis fahren darf.", ["erlaubnis"], "tasten-modellbahn#eagt-erlaubnis-abgeben"),
    bahnuebergang: t("Bahnübergang", "Schließt mit jeder Fahrstraße, die darüber führt, und öffnet hinter dem Zug. Mit den gelben Tasten bedienst du ihn von Hand.", ["bahnuebergang", "bue-schliessen", "bue-dauernd"], "tasten-gleisbild#bahnuebergang"),
    gleis: t("Gleis", "Der Leuchtstreifen zeigt den Zustand: dunkel frei, gelb Zugstraße, weiß Rangierstraße, rot besetzt.",
      ["besetzt", "zugfahrt"], "tasten-gleisbild#gleis-und-farben"),
    gleisende: t("Gleisende", "Hier endet das Gleis auf dem Tisch. Ohne Taste ist es kein Ziel für eine Fahrstraße.", [], "tasten-gleisbild#zieltaste"),
    anzeiger: t("Zusatzanzeiger", "Gehört zum Hauptsignal daneben und leuchtet, wenn er dem Lokführer etwas zu sagen hat. Du bedienst ihn nicht.", ["gleiswechsel"], "signale#die-melder-am-tisch"),
    blind: t("Blindsymbol", "Ein Signal, das am Tisch nur aufgedruckt ist. Es hat keine Melder und keine Taste.", [], "signale#die-signalarten"),
    zaehlwerk: t("Zählwerk", "Zählt jede Hilfshandlung mit, zum Beispiel FHT. So ist später zu sehen, wie oft eine Sicherung aufgehoben wurde.",
      ["fht"], "tasten-fahrstrassen#fht-fahrstrasse-hilfsweise-aufloesen"),
    schild: t("Schild", "Ein Text zur Orientierung. Es hat keine Funktion.", [], "tasten-gleisbild"),
    leer: t("Leeres Feld", "Hier liegt kein Gleis und keine Taste.", [], "tasten-gleisbild"),
    nurAnzeige: t("Feld ohne Funktion", "Dieses Feld gibt es im Vorbild. Bei uns ist es nur zur Ansicht da.", [], "gruppentasten"),
  };

  /** Wo die Quellen (Buch, Tastenliste) den Zweck nicht nennen. */
  const UNBELEGT = "Der genaue Zweck steht nicht in unseren Quellen.";
  /**
   * Gruppentasten und Gruppenfelder ohne Funktion bei uns: [Name, Aufgabe im Vorbild, Kapitel der Seite „Felder nur zur Ansicht“, warum nicht bei uns].
   * Felder ohne Taste stehen mit ihrem Kachelnamen.
   */
  const OHNE_MELDUNG = "Unsere Weichen melden nicht zurück, ob sie wirklich umgelaufen sind.", KEIN_NACHBAR = "Bei uns gibt es kein zweites Stellwerk.",
        KEINE_TECHNIK = "Diese Technik gibt es auf der Anlage nicht.", FREI = "Das Feld ist frei für eigene Zwecke.";
  const NUR_ANZEIGE = {
    WAT: ["Weichenauffahrtaste", "Stellt eine Weiche zurück, die ein Zug aufgefahren hat.", "weichen", OHNE_MELDUNG],
    "KWT-bcd": ["Kreuzungsweichenwahltaste", "Wählt, welche Seite einer Kreuzungsweiche die Weichentaste stellt.", "weichen", "Unsere Kreuzungsweichen haben nur einen Antrieb."],
    "KWT-aab": ["Kreuzungsweichenwahltaste", "Wählt, welche Seite einer Kreuzungsweiche die Weichentaste stellt.", "weichen", "Unsere Kreuzungsweichen haben nur einen Antrieb."],
    WhzET: ["Weichenheizung ein", "Hält die Weichen im Winter frei von Eis und Schnee.", "weichen", KEINE_TECHNIK],
    WhzAT: ["Weichenheizung aus", "Schaltet die Weichenheizung wieder ab.", "weichen", KEINE_TECHNIK],
    WT1: ["Freie Taste", UNBELEGT, "weichen", FREI], WT2: ["Freie Taste", UNBELEGT, "weichen", FREI],
    "gt_WGZ": ["Zählwerk WGZ", "Zählt Bedienungen im Weichenblock. " + UNBELEGT, "weichen", "Bei uns zählt das Zählwerk neben WHT."],
    ST1: ["Freie Taste", UNBELEGT, "signale", FREI], ST2: ["Freie Taste", UNBELEGT, "signale", FREI], ST3: ["Freie Taste", UNBELEGT, "signale", FREI],
    "Zp9-1": ["Abfahrauftrag Zp 9", "Schaltet am Bahnsteig das grüne Licht ein: Der Zug darf abfahren.", "signale", "Für dieses Licht kennt der Editor noch keine Adresse."],
    "Zp9-2": ["Abfahrauftrag Zp 9", "Schaltet am Bahnsteig das grüne Licht ein: Der Zug darf abfahren.", "signale", "Für dieses Licht kennt der Editor noch keine Adresse."],
    "Zp9-3": ["Abfahrauftrag Zp 9", "Schaltet am Bahnsteig das grüne Licht ein: Der Zug darf abfahren.", "signale", "Für dieses Licht kennt der Editor noch keine Adresse."],
    "gt_SFGZ": ["Zählwerk SFGZ", "Zählt Bedienungen im Signalblock. " + UNBELEGT, "signale", "Bei uns zählen die Zählwerke neben ErsGT und FfGT."],
    ZGT: ["Zustimmungsgruppentaste", "Gibt dem Nachbarn die Zustimmung für eine Fahrt über die Grenze zweier Stellbereiche.", "fahrstrassen", KEIN_NACHBAR],
    MGT: ["Mittelweichengruppentaste", "Stellt Fahrstraßen über Mittelweichen ein.", "fahrstrassen", "Bei uns stellt die Fahrstraße alle Weichen im Weg selbst."],
    ZfLT: ["Zugfertigmeldelöschtaste", "Löscht die Meldung, dass ein Zug abfahrbereit ist.", "fahrstrassen", "Bei uns meldet niemand einen Zug fertig."],
    SpUT: ["Taste SpUT", "Sitzt zwischen den Tasten zum Sperren und Entsperren von Fahrstraßen. " + UNBELEGT, "fahrstrassen", "FSpT und FESpT daneben funktionieren."],
    MT1: ["Mitwirktaste", "Ein zweiter Mitarbeiter muss mitdrücken, bevor etwas gestellt wird.", "fahrstrassen", "Du bedienst allein."],
    MT2: ["Mitwirktaste", "Ein zweiter Mitarbeiter muss mitdrücken, bevor etwas gestellt wird.", "fahrstrassen", "Du bedienst allein."],
    NbET: ["Nahstellbetrieb ein", "Gibt einen Bereich ab: Der Rangierer stellt die Weichen dort selbst.", "fahrstrassen", "Bei uns gibt es keine Bedienung vor Ort."],
    NbAT: ["Nahstellbetrieb aus", "Holt den abgegebenen Bereich zurück ins Stellwerk.", "fahrstrassen", "Bei uns gibt es keine Bedienung vor Ort."],
    "gt_SB-Erweiterung": ["Melder für den Selbststellbetrieb", "Weitere Melder: Jeder steht für ein Signal im Selbststellbetrieb.", "fahrstrassen", "Bei uns zeigt es auch der grüne Ring an der Starttaste."],
    "gt_beschriftung-gruen": ["Beschriftungsfeld", "Trägt eine Überschrift für den Block.", "fahrstrassen", "Es hat keine Funktion."],
    ASpT: ["Automatiksperrtaste", "Sperrt das selbsttätige Schließen eines Bahnübergangs.", "bahnuebergang", "Bei uns schließt er immer mit der Fahrstraße, damit kein Zug über offene Schranken fährt."],
    LT: ["Löschtaste", "Hebt die Sperre von ASpT wieder auf.", "bahnuebergang", "Bei uns gibt es diese Sperre nicht."],
    "BÜFT": ["Freimeldetaste", "Der Fahrdienstleiter sieht nach und meldet: Der geschlossene Bahnübergang ist frei. Erst dann geht das Signal auf Fahrt.", "bahnuebergang", "Bei uns wartet das Signal nicht darauf."],
    "BÜHFT": ["Hilfsfreimeldetaste", "Meldet einen Bahnübergang hilfsweise frei, wenn die normale Freimeldung gestört ist. Sie wird gezählt.", "bahnuebergang", "Bei uns gibt es keine Freimeldung."],
    "gt_BUeHFZ": ["Zählwerk BÜHFZ", "Zählt die Hilfsfreimeldungen am Bahnübergang.", "bahnuebergang", "Bei uns gibt es keine Freimeldung."],
    SiRT: ["Sicherungsrückstelltaste", "Stellt eine ausgelöste Sicherung zurück.", "strom", KEINE_TECHNIK],
    SUT: ["Summerunterbrechertaste", "Stellt den Summer ab, der eine Störung der Stromversorgung meldet.", "strom", KEINE_TECHNIK],
    DiET: ["Diesel ein", "Startet das Notstromaggregat.", "strom", KEINE_TECHNIK], DiAT: ["Diesel aus", "Stellt das Notstromaggregat ab.", "strom", KEINE_TECHNIK],
    "gt_Blinklicht": ["Störmelder Blinklicht", "Meldet, dass die Anlage für das Blinklicht der Melder gestört ist.", "strom", KEINE_TECHNIK],
    "gt_Schluesselschalter": ["Schlüsselschalter", "Schaltet mit einem Schlüssel um, damit es niemand aus Versehen tut. " + UNBELEGT, "strom", KEINE_TECHNIK],
    "gt_SpZ": ["Zählwerk SpZ", "Ein Zählwerk im Block Stromversorgung. " + UNBELEGT, "strom", KEINE_TECHNIK],
    ZbHT: ["Zentralblockhilfstaste", "Hilft bei einer Störung im Zentralblock. Sie wird gezählt.", "strecke", "Bei uns gibt es nur den Selbstblock. Dort hilft BlGrT."],
    "gt_AzGrZ": ["Zählwerk AzGrZ", "Zählt, wie oft ein Achszähler in Grundstellung gebracht wurde.", "strecke", "Bei uns zählt das Zählwerk direkt neben AzGrT."],
    THT: ["Tastenhilfsfreigabetaste", "Gibt die Bedienung hilfsweise frei, wenn die Überwachung der Tasten eine Störung meldet.", "tasten", "Tasten am Bildschirm klemmen nicht."],
    THRT: ["Tastenhilfsfreigaberücknahmetaste", "Nimmt die Hilfsfreigabe von THT wieder zurück.", "tasten", "Tasten am Bildschirm klemmen nicht."],
    "gt_THZ": ["Zählwerk THZ", "Zählt, wie oft THT benutzt wurde.", "tasten", "Tasten am Bildschirm klemmen nicht."],
    ZwT: ["Taste ZwT", "Sitzt im Block Tastenhilfsfreigabe. " + UNBELEGT, "tasten", "Wir haben ihr nichts angedichtet."],
    StdET: ["Störungsdrucker ein", "Schaltet den Drucker ein, der Störungen aufschreibt.", "tasten", "Bei uns steht alles im Protokoll."],
    StdAT: ["Störungsdrucker aus", "Schaltet den Drucker wieder ab.", "tasten", "Bei uns steht alles im Protokoll."],
    "gt_Stoed-TSpd": ["Melder des Störungsdruckers", "Zeigt, dass der Drucker gestört oder seine Tasten gesperrt sind.", "tasten", "Bei uns steht alles im Protokoll."],
    OBT: ["Ortsbeobachtungstaste", "Gehört zu ferngesteuerten Stellwerken: Sie schaltet die Beobachtung vor Ort.", "tasten", "Bei uns gibt es keine Fernsteuerung."],
    FgT: ["Fertigtaste", "Meldet, dass die Arbeit vor Ort beendet ist, zum Beispiel nach dem Rangieren im Nahstellbereich.", "tasten", "Bei uns gibt es keine Bedienung vor Ort."],
    Bft: ["Bahnhofstaste", "Wählt den Bahnhof, wenn ein Tisch mehrere fernsteuert.", "tasten", "Bei uns gehört zu jedem Tisch ein Plan."],
    "gt_Hilfssperren": ["Hilfssperren", "Kappen, die man über eine Taste steckt. Sie erinnern daran: hier nicht bedienen.", "tasten", "Bei uns sperrst du mit WSpT, LsSpT oder FSpT."],
    "gt_Melder": ["Großer Melder", "Ein leerer Melder für eigene Anzeigen.", "tasten", FREI],
    "gt_Fahrspannungsregler": ["Fahrspannungsregler", "Ein Drehregler für die Fahrspannung, nur für die Modellbahn gezeichnet.", "tasten", "Bei uns regelst du die Züge an der MS2."],
  };
  const LEERES_GT = ["Leeres Gruppentastenfeld", "Füllt eine Lücke im Block. Es hat keine Taste."];

  /** Gleis- und Melderfelder mit einer Besonderheit: Muster des Kachelnamens → [Titel, Text, Szenen, Kapitel]. */
  const BESONDERE = [
    [/^pfeil-ab/, "Richtungspfeil: Ausfahrt", "Auf diesem Streckengleis fahren die Züge von dir weg. Der Pfeil ist aufgedruckt, das Gleis meldet normal besetzt und frei.", ["besetzt"], "richtungspfeile"],
    [/^pfeil-zu/, "Richtungspfeil: Einfahrt", "Auf diesem Streckengleis kommen die Züge zu dir. Der Pfeil ist aufgedruckt, das Gleis meldet normal besetzt und frei.", ["besetzt"], "richtungspfeile"],
    [/^pfeil-eingleisig/, "Richtungspfeil: eingleisig", "Dieses Streckengleis wird in beiden Richtungen befahren. Wer fahren darf, regelt die Erlaubnis.", ["besetzt", "erlaubnis"], "richtungspfeile"],
    [/^bruecke/, "Brücke", "Das Gleis führt über eine Brücke. Das Zeichen dient der Orientierung, bedient wird hier nichts.", ["besetzt"], "bruecke-und-tunnel"],
    [/^tunnelmund/, "Tunnelmund", "Hier beginnt oder endet ein Tunnel. Danach siehst du den Zug auf der Anlage nicht mehr, nur noch am Melder.", ["besetzt"], "bruecke-und-tunnel"],
    [/^tunnel/, "Tunnel", "Das Gleis liegt im Tunnel. Gerade hier ist der Gleismelder wichtig: Rot heißt, es steht ein Zug darin.", ["besetzt"], "bruecke-und-tunnel"],
    [/^schutzgleissperre/, "Schutzgleissperre", "Gehört zu einer Schlüsselweiche und wird vor Ort bedient. Am Tisch ist sie nur ein Zeichen.", ["besetzt"], "schutzgleissperre"],
    [/^gleisbezeichnung/, "Gleisbezeichnung mit Sperrmelder", "Nennt den Namen des Gleises. Im Vorbild leuchtet der Sperrmelder, wenn das Gleis gesperrt ist. Bei uns sperrst du mit FSpT.", ["strassen-sperren", "besetzt"], "gleisbezeichnung-und-zugnummer"],
    [/^zugnummer/, "Zugnummernfeld", "Zeigt im Vorbild, welcher Zug hier steht. Bei uns bleibt es leer: Die Gleismelder erkennen einen Zug, aber nicht welchen.", [], "gleisbezeichnung-und-zugnummer"],
    [/^relaisblock-beschriftung/, "Beschriftung zum Relaisblock", "Nennt die Strecke, zu der die Blockfelder daneben gehören.", [], "relaisblock"],
    [/^relaisblock-eingleisig/, "Relaisblock, eingleisig", "Sichert im Vorbild ein eingleisiges Streckengleis zwischen zwei Bahnhöfen. Bei uns ist es ein normales Gleis, denn es gibt keinen Nachbarn.", ["besetzt"], "relaisblock"],
    [/^relaisblock-zu/, "Relaisblock, Einfahrt", "Zeigt im Vorbild, dass der Nachbar einen Zug zu dir geschickt hat. Bei uns nur zur Ansicht.", [], "relaisblock"],
    [/^relaisblock-ab/, "Relaisblock, Ausfahrt", "Zeigt im Vorbild, dass dein Zug noch auf dem Weg zum Nachbarn ist. Bei uns nur zur Ansicht.", [], "relaisblock"],
    [/^bue-strasse/, "Straße", "Verlängert das Straßenzeichen eines Bahnübergangs über mehrere Felder. Hier wird nichts bedient.", [], "bahnuebergang"],
    [/^bue-gruppe/, "Gruppenfeld für Bahnübergänge", "Sammelt im Vorbild Melder und Tasten für ferne Bahnübergänge. Bei uns bedienst du jeden Bahnübergang an seinem eigenen Feld.", [], "bahnuebergang"],
    [/^anzeiger-zs45/, "Fahrtregelungsanzeiger Zs 4/5", "Sagt dem Lokführer, dass er langsamer oder schneller fahren soll. Bei uns leuchtet er mit der Zugstraße, die Taste daneben ist ohne Funktion.", ["zugstrasse"], "zusatzanzeiger"],
    [/^anzeiger-zs6/, "Gleiswechselanzeiger Zs 6", "Kündigt an: Der Zug fährt auf das Gegengleis, also gegen die übliche Richtung. Leuchtet nur, wenn die Zugstraße dorthin führt.", ["gleiswechsel"], "zusatzanzeiger"],
    [/^anzeiger-zs2/, "Richtungsanzeiger Zs 2", "Ein Buchstabe zeigt, in welche Richtung die Zugstraße führt. Zs 2v kündigt ihn an. Leuchtet mit der Zugstraße.", ["zugstrasse"], "zusatzanzeiger"],
    [/^anzeiger-zs3v/, "Geschwindigkeitsvoranzeiger Zs 3v", "Kündigt an, wie schnell der Zug ab dem nächsten Signal fahren darf. Leuchtet, wenn das nächste Signal Langsamfahrt zeigt.", ["zugstrasse"], "zusatzanzeiger"],
    [/^anzeiger-zs3/, "Geschwindigkeitsanzeiger Zs 3", "Eine Zahl zeigt, wie schnell der Zug ab hier fahren darf: 4 heißt 40 km/h. Leuchtet, wenn die Zugstraße über den Bogen einer Weiche führt.", ["zugstrasse"], "zusatzanzeiger"],
  ];

  /**
   * Das Thema zu einem Tischfeld. feld: {meta, el}; taste: angetippte Taste {gt} oder {rolle}, sonst zählt das ganze Feld.
   * Ergebnis: {id, titel, wozu, szenen, seite}.
   */
  function thema(feld, taste = null) {
    const m = feld.meta, k = feld.k || "", mit = (id, mehr) => ({id, ...THEMEN[id], ...mehr});
    if (m.art === "gruppentaste") return gruppentaste(m, k, taste);
    const besonders = BESONDERE.find(([muster]) => muster.test(k));
    if (besonders) {
      const [, titel, wozu, szenen, kapitel] = besonders;
      return {id: k, titel, wozu, szenen, seite: `tasten-gleisbild#${kapitel}`};
    }
    if (m.art === "signal") {
      const e = feld.el || {cfg: {}, feld: {meta: m}};
      if (G.nurVorsignal(m)) return mit("vorsignal");
      if (G.istSelbstblock(e)) return mit("selbstblock");
      if (G.istZugdeckung(e)) return mit("zugdeckung");
      if (G.istSperrsignal(m)) return mit(/data-rolle="kl"/.test(m.svg || "") ? "kennlichtSignal" : "rangiertaste");
      return mit(taste?.rolle === "rt" ? "rangiertaste" : "starttaste");
    }
    if (m.lagen && m.art !== "bue") {
      if (!/data-rolle="wt"/.test(m.svg || "")) return mit("ortsbedient");
      if (G.istSchluesselweiche(feld.el || {cfg: {}, feld: {meta: m}})) return mit("schluesselweiche");
      return mit(["gleissperre", "dreiweg", "dkw", "ekw"].includes(m.art) ? m.art : "weiche");
    }
    if (m.gleistaste) return mit("gleistaste");
    if (["ziel", "prellbock", "anschluss"].includes(m.art)) {
      if (/^uebergang/.test(k)) return mit("uebergang", /^uebergang-r_/.test(k) ? {szenen: ["rangierstrasse"]} : {});
      if (taste?.rolle === "rt" || m.nurRangier) return mit("rangiertaste");
      if (/data-rolle="aspm"/.test(m.svg || "")) return mit("ausfahrsperre");
      if (/^zieltaste2/.test(k)) return mit("zweiZiele");
      return mit(/data-rolle="zt"/.test(m.svg || "") ? "zieltaste" : "gleisende");
    }
    const ART = {bue: "bahnuebergang", erlaubnis: "erlaubnis", anzeiger: "anzeiger", blind: "blind", beschriftung: "schild", leer: "leer",
                 gleis: "gleis", kreuzung: "kreuzung", ueberfuehrung: "ueberfuehrung"};
    return mit(ART[m.art] || "nurAnzeige");
  }

  /** Gruppentastenfeld: die angetippte Taste; neben den Tasten die erste mit Funktion. */
  function gruppentaste(m, k, taste) {
    const tasten = m.tasten || [], gt = taste?.gt || tasten.find(x => THEMEN[x]) || tasten[0];
    if (THEMEN[gt]) return {id: gt, ...THEMEN[gt]};
    if (["EAZ", "GAZ"].includes(m.zaehler)) return {id: "zaehlwerk", ...THEMEN.zaehlwerk};
    const [name, tut, kapitel, grund] = NUR_ANZEIGE[gt || k] || LEERES_GT;
    const kurz = gt && !name.includes(gt) ? `${gt.replace(/-.*|[123]$/, "")} – ` : "";
    return {id: gt || k, titel: kurz + name, wozu: tut + (grund ? ` Bei uns nur zur Ansicht: ${grund}` : ""), szenen: [],
            seite: "tasten-ansicht" + (kapitel ? `#${kapitel}` : "")};
  }

  // ---------------------------------------------------------------- Drehbuch ausführen (Browser und Test)
  /** Spurplan einer Szene: der Plan mit den Gruppentasten der Szene darunter, immer mittig. */
  function planZu(id) {
    const s = SZENEN[id], p = PLAENE[s.plan];
    const zeilen = Math.max(...p.felder.map(x => x.y)) + 1, gt = s.gt || [];
    const spalten = Math.max(p.spalten, gt.length), links = Math.floor((spalten - gt.length) / 2);
    const elemente = Object.fromEntries(p.felder.filter(x => x.id).map(x => [x.id, {name: x.id, ...p.elemente?.[x.id]}]));
    return {format: 1, name: s.titel, raster: {spalten, zeilen: zeilen + (gt.length ? 1 : 0)}, elemente,
            felder: [...p.felder, ...gt.map((k, i) => f(links + i, zeilen, k, null, {imPlan: true}))]};
  }

  /** Einstellungen des Stellwerks in einer Szene: mehr Zeit zum Lesen als im Betrieb, wenn die Szene nichts anderes sagt. */
  function einstellungenZu(id) {
    const s = SZENEN[id];
    return {zeitfenster: s.zeitfenster || 60, ersatzsignalDauer: s.ersatzsignalDauer || 90, durchrutschwegZeit: s.durchrutschwegZeit || 0, gruppentastenFest: false};
  }

  /** Feld und Taste zu `druck`: "WGT" oder "A" bzw. "A:rt" → {gt} oder {feld, rolle}, wie Stellwerk.taste() sie nimmt. */
  function tasteZu(felder, druck) {
    const [name, rolle] = druck.split(":");
    for (const x of felder.values()) if (x.id === name) return {feld: K.sl(x.x, x.y), rolle: rolle || (x.meta.lagen ? "wt" : "zt")};
    return {gt: name};
  }

  /** Einen Schritt am Stellwerk `werk` ausführen. */
  function fuehreAus(werk, schritt) {
    if (schritt.druck) werk.taste(tasteZu(werk.felder, schritt.druck));
    const setze = (keys, an) => { for (const k of keys || []) if (werk.Z.besetzt.has(k) !== an) werk.besetztUmschalten(werk.felder.get(k)); };
    setze(schritt.frei, false);
    setze(schritt.besetzt, true);
    if (schritt.zug) werk.zugfahrt();
  }

  /** So lange (ms) steht ein Schritt, bevor der nächste kommt: mindestens so lange, wie man zum Lesen braucht. */
  const dauer = s => Math.max(s.warte || s.dauer || 0, 900 + (s.text || "").length * 38);

  /** Eine Szene als HTML ohne Bühnenbild; szenenspieler.js füllt sie. Ohne Skript und im Druck bleiben die Schritte lesbar. */
  function html(id, titel = SZENEN[id].titel) {
    return `<figure class="szene" data-szene="${esc(id)}"><figcaption class="szene-titel">${esc(titel)}</figcaption><div class="szene-buehne"></div>` +
      `<ol class="szene-schritte">${SZENEN[id].schritte.map(s => `<li>${esc(s.text)}</li>`).join("")}</ol></figure>`;
  }

  return {SZENEN, PLAENE, THEMEN, NUR_ANZEIGE, thema, planZu, einstellungenZu, tasteZu, fuehreAus, dauer, html};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Szenen;
