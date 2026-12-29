/* Wo stellwerk.js vom Regelwerk des Vorbilds (regelwerk.js) abweicht – je Übergang.
 *
 *  Jeder Übergang ist entweder nachgebildet (dann prüft ihn test/regelwerk.test.js), nachgebildet mit bekannter
 *  Abweichung (ABWEICHUNGEN, `ist` = der Zustand, den unser Stellwerk stattdessen erreicht) oder gar nicht
 *  (NICHT_NACHGEBILDET, je Übergang oder je Maschine). Wer eine Abweichung behebt, löscht hier ihren Eintrag –
 *  der Test schlägt sonst fehl.
 *
 *  art: fehler     gegen die Sicherungslogik, sollte behoben werden
 *       vereinfacht  bewusst oder noch einfacher als das Vorbild
 *       strenger   unser Stellwerk verlangt mehr als das Vorbild
 *       bauform    entspricht einer anderen Bauform des Vorbilds */
"use strict";

const ABWEICHUNGEN = {
  A4: {art: "bauform", ist: "aufgeloest", text: "Wie in neueren Stellwerken genügen Besetzen und Räumen (S. 145)."},
};

const NICHT_NACHGEBILDET = {
  W13: "Märklin-Decoder melden keine Endlage",
  W14: "Märklin-Weichen melden kein Auffahren",
  H3: "Signale melden ihren Begriff nicht zurück",
};

/** Grund, warum es diesen Übergang bei uns nicht gibt, sonst null. */
const fehltWeil = x => NICHT_NACHGEBILDET[x.id] || NICHT_NACHGEBILDET[x.maschine] || null;

module.exports = {ABWEICHUNGEN, NICHT_NACHGEBILDET, fehltWeil};
