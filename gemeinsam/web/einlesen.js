/* Loks ein- und ausgeben: der eine Dialog für Fahrpult und Betriebswerk. Die Routen gehören dem Hub.
 * Einlesen.zeigen(ziel, {fertig}) füllt ein Element, Einlesen.oeffnen({beimSchliessen}) macht selbst einen Dialog. */
"use strict";
const Einlesen = (() => {
  const {el, symbol, api, meldung} = Suite;
  const fehler = e => meldung(e.message, "fehler");
  const PROTOKOLL = {mm: "MM", dcc: "DCC", mfx: "mfx"};
  const kennung = k => !k.protokoll ? "ohne Decoder" : `${PROTOKOLL[k.protokoll]} ${k.adresse ?? "?"}`;
  const knopf = (text, tun, klasse, zeichen) =>
    el("button", {type: "button", class: klasse, onclick: tun}, zeichen && symbol(zeichen), text);
  const laden = (adresse, text) => el("a", {class: "knopf", href: adresse, download: ""}, text);
  const hinweise = liste => liste.map(h => el("span", {class: "sub"}, h));

  const HILFE = [
    ["Märklin CS2 / CS3", "lokomotive.cs2 (im Gerät unter config; per USB-Stick oder Sicherung holen)."],
    ["Z21 App", "Layout exportieren: die Datei mit der Endung .z21."],
    ["JMRI", "roster.xml, eine Datei aus dem Ordner roster oder der Export als .roster."],
    ["Rocrail", "plan.xml aus dem Arbeitsordner."],
    ["Excel und Co.", "Als CSV speichern. Die Vorlage unten zeigt die Spalten."],
    ["MS2", "Die ZIP-Sicherung der MS2 Helper Suite."],
  ];

  async function senden(datei, name) {
    const a = await fetch("/api/einlesen/vorschau?name=" + encodeURIComponent(name),
      {method: "POST", headers: {"X-Suite": "1", "Content-Type": "application/octet-stream"}, body: datei})
      .catch(() => { throw new Error("Keine Verbindung zum Server."); });
    const j = await a.json().catch(() => null);
    if (!a.ok || !j) throw new Error(j?.fehler || `Fehler ${a.status}`);
    return j;
  }

  /* die Sicherungen des MS2-Moduls liegen auf derselben Adresse */
  const vomMs2 = async pfad => {
    const a = await fetch("/ms2/api/" + pfad, {cache: "no-store"});
    if (!a.ok) throw new Error("Das MS2-Modul antwortet nicht.");
    return a;
  };

  function zeigen(ziel, {fertig} = {}) {
    const ergebnis = el("div", {"aria-live": "polite"});
    let lauf = 0;                                       // nur die zuletzt gewählte Datei zählt
    const vorschauen = async (datei, name) => {
      const meiner = ++lauf;
      ergebnis.replaceChildren(el("p", {class: "sub"}, "Lese …"));
      try {
        const v = await senden(await datei, name);
        if (meiner === lauf) vorschau(v);
      } catch (e) {
        if (meiner === lauf) ergebnis.replaceChildren(el("p", {class: "hinweis fehler"}, symbol("warnung"), e.message));
      }
    };

    function vorschau({kennung: vorschauKennung, titel, eintraege, hinweise: zurDatei}) {
      const zeilen = eintraege.map(e => {
        const kasten = el("input", {type: "checkbox", checked: e.auswaehlen, onchange: () => zaehlen()});
        const wahl = e.treffer.length ? el("select", {"aria-label": "Was mit " + e.konfig.name + " geschehen soll"},
          el("option", {value: ""}, "neu anlegen"),
          e.treffer.map((t, i) => el("option", {value: i},
            `Funktionen und Namen übernehmen für „${t.name}“ (dort ${t.funktionen}, hier ${e.konfig.funktionen.length} Funktionen)`))) : null;
        const zeile = el("li", {class: "einlesen-lok"},
          el("label", {class: "eintrag"}, kasten, el("span", {class: "eintrag-text"}, el("b", {}, e.konfig.name),
            el("span", {class: "sub"}, [kennung(e.konfig), `${e.konfig.funktionen.length} Funktionen`,
              e.konfig.vmax && e.konfig.vmax + " km/h", e.bild && "mit Bild"].filter(Boolean).join(" · ")),
            e.dublette && el("span", {}, el("span", {class: "chip warn"},
              {id: "Schon vorhanden", adresse: "Adresse schon da", name: "Name schon da"}[e.dublette])),
            hinweise(e.hinweise))), wahl);
        return {e, kasten, wahl, zeile};
      });
      const los = knopf("", uebernehmen, "haupt");
      const alle = an => () => { zeilen.forEach(z => { z.kasten.checked = an; }); zaehlen(); };
      function zaehlen() {
        const n = zeilen.filter(z => z.kasten.checked).length;
        los.textContent = n === 1 ? "1 Lok übernehmen" : `${n} Loks übernehmen`;
        los.disabled = !n;
      }
      async function uebernehmen() {
        const auswahl = zeilen.map((z, nr) => {
          const t = z.wahl?.value ? z.e.treffer[+z.wahl.value] : null;
          return z.kasten.checked && {nr, ziel: t?.id ?? null, stand: t?.stand ?? null};
        }).filter(Boolean);
        los.disabled = true;
        try {
          const a = await api("POST", "api/einlesen", {kennung: vorschauKennung, auswahl}, {hub: true, zeit: 120000});
          ergebnis.replaceChildren(
            el("p", {class: "hinweis " + (a.fehler.length ? "warn" : "ok"), role: "status"},
              symbol(a.fehler.length ? "warnung" : "haken"),
              `${a.angelegt} neu angelegt, ${a.geaendert} geändert` + (a.fehler.length ? `, ${a.fehler.length} nicht.` : ".")),
            ...a.fehler.map(f => el("p", {class: "sub"}, `${f.name}: ${f.fehler}`)),
            fertig ? el("div", {class: "knoepfe ende"}, knopf("Fertig", fertig, "haupt")) : "");
        } catch (f) { fehler(f); zaehlen(); }
      }
      zaehlen();
      ergebnis.replaceChildren(
        el("h3", {}, `${eintraege.length} ${eintraege.length === 1 ? "Fahrzeug" : "Fahrzeuge"} · ${titel}`),
        ...zurDatei.map(h => el("p", {class: "sub"}, h)),
        el("div", {class: "leiste"}, knopf("Alle", alle(true)), knopf("Keine", alle(false))),
        el("ul", {class: "liste"}, zeilen.map(z => z.zeile)),
        el("div", {class: "einlesen-fuss"}, los));
    }

    // ohne accept: iOS sperrt sonst Endungen wie .z21 oder .cs2
    const datei = el("input", {type: "file", onchange: () => {
      const d = datei.files[0];
      if (d) vorschauen(d, d.name);
      datei.value = "";                                 // dieselbe Datei darf noch einmal gewählt werden
    }});

    const ms2 = el("div", {class: "leiste", hidden: true});
    const hub = fetch("/api/stand", {cache: "no-store"}).then(a => a.json()).catch(() => ({}));
    hub.then(async s => {
      const z = Suite.zentrale(s.zentrale);
      if (!z.ms2) {                                     // nur sagen, wenn es das MS2-Modul überhaupt gibt
        if (s.module?.some(m => m.id === "ms2" && m.eingeschaltet)) {
          ms2.hidden = false;
          ms2.append(el("p", {class: "sub"}, `„Vom MS2-Modul holen“ gibt es nur mit einer Märklin-Anlage, angeschlossen ist ${z.name}.`));
        }
        return;
      }
      const {sicherungen} = await (await vomMs2("stand")).json();
      if (!sicherungen?.length) return;
      ms2.hidden = false;
      ms2.append(knopf("Vom MS2-Modul holen", () => ergebnis.replaceChildren(el("ul", {class: "liste"},
        sicherungen.map(s => el("li", {}, el("button", {type: "button", class: "eintrag",
          onclick: () => vorschauen(vomMs2("sicherungen/" + encodeURIComponent(s.kennung)).then(a => a.blob()), "ms2.json")},
          el("span", {class: "eintrag-text"}, el("b", {}, s.zeit || s.kennung), el("span", {class: "sub"}, `${s.anzahl} Loks`))))))),
      ));
    }).catch(() => { /* ohne MS2-Modul gibt es den Knopf nicht */ });

    const auswahl = el("div");
    const ausgeben = (format, ids) => "/api/loks/export?format=" + format + (ids ? "&ids=" + ids.join(",") : "");
    async function waehlen() {
      let loks;
      try { ({loks} = await api("GET", ausgeben("json").slice(1), undefined, {hub: true})); }
      catch (e) { return fehler(e); }
      if (!loks.length) return auswahl.replaceChildren(el("p", {class: "sub"}, "Noch keine Loks."));
      const kaesten = loks.map(() => el("input", {type: "checkbox", onchange: () => knoepfe()}));
      const links = el("div", {class: "leiste"});
      function knoepfe() {
        const ids = loks.filter((_, i) => kaesten[i].checked).map(k => k.id);
        links.replaceChildren(...ids.length
          ? [laden(ausgeben("json", ids), `${ids.length} als JSON`), laden(ausgeben("csv", ids), `${ids.length} als CSV`)]
          : [el("span", {class: "sub"}, "Nichts ausgewählt.")]);
      }
      const alle = an => () => { kaesten.forEach(k => { k.checked = an; }); knoepfe(); };
      knoepfe();
      auswahl.replaceChildren(el("div", {class: "leiste"}, knopf("Alle", alle(true)), knopf("Keine", alle(false))),
        el("ul", {class: "liste einlesen-wahl"}, loks.map((k, i) => el("li", {}, el("label", {class: "eintrag"}, kaesten[i],
          el("span", {class: "eintrag-text"}, el("b", {}, k.name), el("span", {class: "sub"}, kennung(k))))))), links);
    }

    ziel.classList.add("einlesen");
    ziel.replaceChildren(
      el("h3", {}, "Einlesen"),
      el("label", {class: "feld"}, el("span", {}, "Datei aus einem anderen Programm"), datei),
      ms2,
      el("details", {}, el("summary", {}, "Welche Datei?"),
        el("dl", {}, HILFE.map(([was, wie]) => [el("dt", {}, was), el("dd", {}, wie)])),
        el("p", {class: "sub"}, "Beim Übernehmen in eine vorhandene Lok bleiben Adresse und Höchstgeschwindigkeit; " +
          "ein bloßes „F3“ ersetzt keinen eingetragenen Namen."),
        laden("/api/einlesen/vorlage.csv", "CSV-Vorlage")),
      ergebnis,
      el("h3", {}, "Ausgeben"),
      el("div", {class: "leiste"}, laden(ausgeben("json"), "Alle als JSON"), laden(ausgeben("csv"), "Alle als CSV"),
        knopf("Auswählen …", waehlen)),
      auswahl);
  }

  function oeffnen({beimSchliessen} = {}) {
    const inhalt = el("div");
    const d = el("dialog", {class: "blatt", onclose: () => { d.remove(); beimSchliessen?.(); }},
      el("div", {class: "dialog-kopf"}, el("h2", {}, "Loks ein- und ausgeben"),
        el("button", {type: "button", class: "nur-icon still", "aria-label": "Schließen", onclick: () => d.close()}, symbol("schliessen"))),
      inhalt);
    document.body.append(d);
    d.showModal();
    zeigen(inhalt, {fertig: () => d.close()});
  }

  return {zeigen, oeffnen};
})();
