#!/usr/bin/env node
/* Schreibt das Regelwerk ins Wiki oder gibt es als JSON aus.
 *
 *   node app/regelwerk-wiki.js "../Wiki/Abläufe und Zustände.md"   Regelwerk zwischen den Marken erneuern
 *   node app/regelwerk-wiki.js "../Wiki/Entscheidungen im Code.md"   Ablaufdiagramme des Codes erneuern
 *   node app/regelwerk-wiki.js --json                              Regelwerk als JSON, z. B. für andere Programme */
"use strict";
const fs = require("node:fs");
const Regelwerk = require("./regelwerk.js");
const Entscheidungen = require("./entscheidungen.js");
const {ABWEICHUNGEN, fehltWeil} = require("./regelwerk-stand.js");

const ZEICHEN = {fehler: "❌", vereinfacht: "◐", strenger: "◐", bauform: "✅"};
/** Was zwischen welchen Marken steht. */
const TEILE = {REGELWERK: () => wikiText(), ENTSCHEIDUNGEN: () => entscheidungsText()};
const marken = teil => [`<!-- ${teil}:ANFANG – erzeugt mit app/regelwerk-wiki.js, nicht von Hand ändern -->`, `<!-- ${teil}:ENDE -->`];

function beiUns(x) {
  const fehlt = fehltWeil(x), a = ABWEICHUNGEN[x.id];
  return fehlt ? `– (${fehlt})` : a ? `${ZEICHEN[a.art]} ${a.text}` : "✅";
}

function wikiText() {
  const alle = Regelwerk.alle(), geprueft = alle.filter(x => !fehltWeil(x));
  const nach = art => geprueft.filter(x => ABWEICHUNGEN[x.id]?.art === art);
  const stand = `**Stand:** ${alle.length} Übergänge, ${geprueft.length} davon bei uns nachgebildet und automatisch geprüft. ` +
    `${geprueft.filter(x => !ABWEICHUNGEN[x.id] || ABWEICHUNGEN[x.id].art === "bauform").length} verhalten sich wie im Vorbild, ` +
    `${nach("vereinfacht").length + nach("strenger").length} bewusst einfacher oder strenger, **${nach("fehler").length} sind Fehler**.`;
  const fehler = ["## Was noch falsch ist", "", "| Nr. | Vorbild | Bei uns |", "|---|---|---|",
    ...nach("fehler").map(x => `| ${x.id} | ${x.ereignis} (S. ${x.seite}) | ${ABWEICHUNGEN[x.id].text} |`)].join("\n");
  return [stand, ...(nach("fehler").length ? [fehler] : []), ...Regelwerk.MASCHINEN.map(m => Regelwerk.abschnitt(m, beiUns))].join("\n\n");
}

/** Eine Regel des Vorbilds in einer Zeile, mit Buchseite. */
function regel(id) {
  const x = Regelwerk.alle().find(r => r.id === id), zustand = Regelwerk.maschine(x.maschine).zustaende[x.nach];
  return `**${id}** ${x.ereignis} → ${zustand} (S. ${x.seite})`;
}
const entscheidungsText = () => Entscheidungen.ABLAEUFE.map(a => Entscheidungen.abschnitt(a, regel)).join("\n\n");

/** Ersetzt in `text` jeden Teil, dessen Marken vorkommen; null, wenn keine da sind. */
function erneuere(text) {
  let gefunden = false;
  for (const [teil, inhalt] of Object.entries(TEILE)) {
    const [von, bis] = marken(teil), a = text.indexOf(von), b = text.indexOf(bis);
    if (a < 0 || b < a) continue;
    text = `${text.slice(0, a)}${von}\n\n${inhalt()}\n\n${text.slice(b)}`;
    gefunden = true;
  }
  return gefunden ? text : null;
}

if (require.main === module) {
  const ziel = process.argv[2];
  if (ziel === "--json") {
    console.log(JSON.stringify({bedingungen: Regelwerk.BEDINGUNGEN, maschinen: Regelwerk.MASCHINEN, ablaeufe: Entscheidungen.ABLAEUFE}, null, 2));
  } else if (ziel) {
    const neu = erneuere(fs.readFileSync(ziel, "utf8"));
    if (neu === null) { console.error(`Marken fehlen in ${ziel}:\n${marken("REGELWERK").join("\n")}`); process.exit(1); }
    fs.writeFileSync(ziel, neu);
    console.log(`${ziel} aktualisiert`);
  } else { console.error("Aufruf: regelwerk-wiki.js <Datei.md> | --json"); process.exit(1); }
}
module.exports = {wikiText, entscheidungsText, erneuere, marken};
