/* Entscheidungen – die Abläufe von stellwerk.js als Ablaufdiagramme in Datenform.
 *
 *  Das Regelwerk (regelwerk.js) sagt, was das Vorbild tut. Hier steht, wie unser Code entscheidet: jede Raute ist eine Abfrage
 *  im Code, in derselben Reihenfolge. Das Stellwerk meldet seine Entscheidungen (Option `spur`), und
 *  test/regelwerk.test.js vergleicht sie mit diesen Daten – Diagramm und Code können nicht auseinanderlaufen.
 *
 *  Ablauf {id, titel, code, start, knoten, enden}
 *  Knoten {frage, ja, nein, regeln?, vorbild?, eigen?, tut?}   ja/nein: nächster Knoten oder Ende; regeln: Übergänge im Regelwerk;
 *         eigen: warum es diese Abfrage nur bei uns gibt; tut: {ja|nein: "was dabei geschieht"} */
"use strict";

const Entscheidungen = (() => {
  const ABLAEUFE = [
    {
      id: "weiche", titel: "Weiche umstellen", code: "stellwerk.js, umstellen()", start: "U1",
      knoten: {
        U1: {frage: "Liegt oder läuft sie schon richtig?", ja: "nichts", nein: "U2"},
        U2: {frage: "Anlage bereit und Gleisspannung an?", ja: "U3", nein: "abgelehnt", eigen: "Ohne Strom hört kein Märklin-Decoder den Befehl."},
        U3: {frage: "Einzelbedienung, aber verschlossen oder Flankenschutz?", ja: "abgelehnt", nein: "U4", regeln: ["W3", "W6"]},
        U4: {frage: "Einzeln gesperrt oder Schlüssel freigegeben?", ja: "abgelehnt", nein: "U5", regeln: ["W4", "W7", "W10"]},
        U5: {frage: "Läuft sie gerade?", ja: "gegenlauf", nein: "U6", regeln: ["W11"]},
        U6: {frage: "Besetzt oder unbekannt, und nicht mit WHT?", ja: "abgelehnt", nein: "laeuft", regeln: ["W2", "W5", "W9"]},
      },
      enden: {nichts: "bleibt liegen", abgelehnt: "bleibt liegen, Grund im Protokoll", gegenlauf: "läuft zurück", laeuft: "läuft um"},
    },
    {
      id: "einstellen", titel: "Fahrstraße einstellen", code: "stellwerk.js, fahrstrasseEinstellen()", start: "E1",
      knoten: {
        E1: {frage: "Anlage bereit und Gleisspannung an?", ja: "E2", nein: "abgelehnt", eigen: "wie U2"},
        E2: {frage: "Passen Start- und Zieltaste zusammen, und ist keine davon gesperrt?", ja: "E3", nein: "abgelehnt"},
        E3: {frage: "Liegt hier schon eine Fahrstraße von Start bis Ziel?", ja: "E4", nein: "E5"},
        E4: {frage: "Gleiche Art, eingelaufen, Zug noch nicht darin?", ja: "wiederholt", nein: "abgelehnt", regeln: ["R12"]},
        E5: {frage: "Führt ein Fahrweg dorthin, ohne ein Hauptsignal zu überfahren?", ja: "E6", nein: "abgelehnt", regeln: ["R11"]},
        E6: {frage: "Kein fremder Fahrweg, Durchrutschweg, Flankenschutz oder gesperrtes Signal im Weg, und die Erlaubnis ist hier?", ja: "laeuftEin", nein: "abgelehnt", regeln: ["Z1", "Z2", "Z3", "R1", "R2", "R3"]},
      },
      enden: {abgelehnt: "keine Wirkung, Grund im Protokoll", wiederholt: "fehlende Weichen stellen, dann festlegen", laeuftEin: "Weichen und Flankenschutz laufen, dann festlegen"},
    },
    {
      id: "flanke", titel: "Flankenschutzelement stellen", code: "stellwerk.js, flankeStellen()", start: "Q1",
      knoten: {
        Q1: {frage: "Weiche oder Gleissperre (sonst: Signal)?", ja: "Q2", nein: "lichtschutz"},
        Q2: {frage: "Liegt es schon in Schutzlage?", ja: "verschlossen", nein: "Q3"},
        Q3: {frage: "Sichert es schon eine andere Flanke?", ja: "zwieschutz", nein: "Q4"},
        Q4: {frage: "Verschlossen, gesperrt oder besetzt?", ja: "fehlt", nein: "laeuft", regeln: ["Z6", "V6"]},
      },
      enden: {lichtschutz: "Signal muss Halt zeigen", verschlossen: "bleibt liegen, verschlossen", zwieschutz: "folgt, sobald die andere Flanke frei ist (S. 139)",
              fehlt: "Flankenschutz fehlt, Verschlussmelder blinkt", laeuft: "läuft in die Schutzlage, verschlossen"},
    },
    {
      id: "festlegen", titel: "Fahrstraße festlegen, Signal stellen", code: "stellwerk.js, abschliessen() mit BEDINGUNGEN", start: "F1",
      knoten: {
        F1: {frage: "Liegt eine Weiche in Fahr- oder Durchrutschweg falsch?", ja: "unvollstaendig", nein: "F2", regeln: ["Z8", "R4", "R5"]},
        F2: {frage: "Zugstraße?", ja: "F3", nein: "F7", regeln: ["L1"]},
        F3: {frage: "Fahr- oder Durchrutschweg besetzt oder unbekannt?", ja: "unvollstaendig", nein: "F4", regeln: ["Z5"]},
        F4: {frage: "Fehlt Flankenschutz?", ja: "unvollstaendig", nein: "F5", regeln: ["Z6"]},
        F5: {frage: "Einmündender Schutzabschnitt besetzt?", ja: "unvollstaendig", nein: "F6", regeln: ["Z7"]},
        F6: {frage: "Ausfahrsperre wirksam?", ja: "wartet", nein: "F7", regeln: ["B5", "Z4", "H1"]},
        F7: {frage: "Schließt im Fahrweg noch ein Bahnübergang?", ja: "wartetBue", nein: "gestellt", vorbild: "Das Signal bleibt auf Halt, bis der Bahnübergang gesichert ist (S. 223)."},
      },
      enden: {unvollstaendig: "eingelaufen, Signal bleibt Halt", wartet: "Signal kommt nach dem Räumen von selbst", wartetBue: "festgelegt, Signal kommt nach dem Schließen von selbst", gestellt: "Zugstraße: FfM leuchtet, Hp 1 oder Hp 2. Rangierstraße: Sh 1"},
    },
    {
      id: "ueberwachen", titel: "Signal auf Fahrt überwachen", code: "stellwerk.js, ueberwacheFahrstrasse()", start: "M1",
      knoten: {
        M1: {frage: "Zugstraße festgelegt, Signal auf Fahrt, Zug noch davor?", ja: "M2", nein: "nichts"},
        M2: {frage: "Zeigt ein Signal am Fahrweg wieder Halt?", ja: "halt", nein: "M3", regeln: ["H8"]},
        M3: {frage: "Fehlt eine der Bedingungen F1 bis F5?", ja: "halt", nein: "bleibt", regeln: ["H6", "H7", "H9"]},
      },
      enden: {nichts: "nichts zu überwachen", halt: "Signal fällt auf Halt, Fahrstraße bleibt festgelegt", bleibt: "Signal bleibt auf Fahrt"},
    },
    {
      id: "abschnitt", titel: "Ein Gleismelder in der Fahrstraße ändert sich", code: "stellwerk.js, abschnittInFahrstrasse()", start: "T1",
      knoten: {
        T1: {frage: "Besetzt oder unbekannt geworden?", ja: "T2", nein: "T5"},
        T2: {frage: "Zugstraße mit Signal auf Fahrt?", ja: "T3", nein: "T3", tut: {ja: "Signalhaltfall"}, regeln: ["H4", "L2"]},
        T3: {frage: "Sicher besetzt und Fahrstraße festgelegt?", ja: "T4", nein: "nichts", eigen: "Ein ausgefallener Melder ist kein Zug: Er löst nichts auf."},
        T4: {frage: "Kommt der Zug der Reihe nach?", ja: "befahren", nein: "gestoert", regeln: ["A1", "A2"]},
        T5: {frage: "Befahren, frei, und alles davor aufgelöst?", ja: "aufgeloest", nein: "bleibt", regeln: ["A3", "A4", "L3"]},
      },
      enden: {nichts: "keine Änderung", befahren: "gilt als befahren", gestoert: "löst nicht von selbst auf", aufgeloest: "Verschlüsse frei", bleibt: "bleibt verschlossen"},
    },
    {
      id: "aufloesen", titel: "Fahrstraße von Hand auflösen", code: "stellwerk.js, aufloesen()", start: "X1",
      knoten: {
        X1: {frage: "Beginnt oder endet hier eine Fahrstraße?", ja: "X2", nein: "abgelehnt"},
        X2: {frage: "Mit FRT (sonst: FHT)?", ja: "X3", nein: "X4", regeln: ["Z12"]},
        X3: {frage: "Zugstraße schon festgelegt?", ja: "abgelehnt", nein: "X4", regeln: ["Z11", "Z9", "Z10"]},
        X4: {frage: "Zeigt das Startsignal Halt?", ja: "aufgeloest", nein: "abgelehnt", eigen: "Einstellbar: ohne die Regel fällt das Signal dabei auf Halt."},
      },
      enden: {abgelehnt: "keine Wirkung, zählt nicht", aufgeloest: "aufgelöst, FHT zählt; der Durchrutschweg bleibt"},
    },
    {
      id: "selbstblock", titel: "Selbstblocksignal", code: "selbsttaetig.js, pruefeSelbstblock()", start: "O1",
      knoten: {
        O1: {frage: "Abschnitt bis zum nächsten Hauptsignal besetzt?", ja: "halt", nein: "O2", regeln: ["K1"]},
        O2: {frage: "Mit HaGT festgehalten?", ja: "halt", nein: "O3", eigen: "Im Vorbild nicht vom Stelltisch bedient."},
        O3: {frage: "War besetzt, und das nächste Signal zeigt noch nicht Halt?", ja: "halt", nein: "fahrt", regeln: ["K2", "K3"]},
      },
      enden: {halt: "Hp 0", fahrt: "Hp 1"},
    },
  ];

  const ablauf = id => ABLAEUFE.find(a => a.id === id);

  /** Folgt eine gemeldete Spur [[Knoten, true|false], …, ["ende", id]] dem Diagramm? Gibt den ersten Widerspruch zurück, sonst null. */
  function widerspruch(id, spur) {
    const a = ablauf(id);
    if (!a) return `Ablauf ${id} fehlt`;
    let hier = a.start;
    for (const [knoten, wert] of spur) {
      if (knoten === "ende") return hier === wert && wert in a.enden ? null : `${id}: Ende ${wert}, im Diagramm ${hier}`;
      if (knoten !== hier) return `${id}: Code fragt ${knoten}, im Diagramm kommt ${hier}`;
      hier = a.knoten[knoten][wert ? "ja" : "nein"];
    }
    return `${id}: endet ohne Ausgang bei ${hier}`;
  }

  // ---------------------------------------------------------------- Wiki
  const text = t => `"${t.replace(/"/g, "'")}"`;
  function diagramm(a) {
    const z = ["flowchart TD"];
    for (const [id, k] of Object.entries(a.knoten)) z.push(`  ${id}{${text(`${id}: ${k.frage}`)}}`);
    for (const [id, t] of Object.entries(a.enden)) z.push(`  e_${id}([${text(t)}])`);
    const ziel = x => x in a.enden ? `e_${x}` : x;
    for (const [id, k] of Object.entries(a.knoten)) for (const w of ["ja", "nein"]) z.push(`  ${id} -- ${text(w + (k.tut?.[w] ? `: ${k.tut[w]}` : ""))} --> ${ziel(k[w])}`);
    const eigen = Object.keys(a.knoten).filter(id => a.knoten[id].eigen);
    if (eigen.length) z.push("  classDef eigen stroke-dasharray:5 4", `  class ${eigen.join(",")} eigen`);
    return z.join("\n");
  }

  /** Ein Abschnitt fürs Wiki: Diagramm und dazu, welche Regel des Vorbilds hinter jeder Abfrage steht. `vorbild(id)` beschreibt eine Regel. */
  function abschnitt(a, vorbild) {
    const z = [`### ${a.titel}`, "", `Im Code: \`${a.code}\``, "", "```mermaid", diagramm(a), "```", "", "| Abfrage | Vorbild |", "|---|---|"];
    for (const [id, k] of Object.entries(a.knoten)) {
      z.push(`| ${id} ${k.frage} | ${k.regeln ? k.regeln.map(vorbild).join("<br/>") : k.vorbild ? k.vorbild : k.eigen ? `nur bei uns: ${k.eigen}` : "ergibt sich aus der Bedienung"} |`);
    }
    return z.join("\n");
  }

  return {ABLAEUFE, ablauf, widerspruch, diagramm, abschnitt};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Entscheidungen;
