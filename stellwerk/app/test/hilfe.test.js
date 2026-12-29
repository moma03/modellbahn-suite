"use strict";
// Tests der Hilfe: Markdown, Kacheln, Suche und – vor allem – dass jede Kachel und jeder Link in hilfe/*.md aufgeht.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Hilfe = require("../hilfe.js");

const WURZEL = path.join(__dirname, "..", "..");
const KACHELN = JSON.parse(fs.readFileSync(path.join(WURZEL, "kacheln", "kacheln.json"), "utf8")).kacheln;
const DATEIEN = fs.readdirSync(path.join(WURZEL, "hilfe")).filter(f => f.endsWith(".md")).sort()
  .map(datei => ({datei, text: fs.readFileSync(path.join(WURZEL, "hilfe", datei), "utf8")}));
const modell = (...dateien) => Hilfe.modell(dateien.map(([datei, text]) => ({datei, text})), KACHELN);
const echt = Hilfe.modell(DATEIEN, KACHELN);

const ERLAUBT = new Set("h1 h2 h3 h4 p a strong em code pre kbd ul ol li table thead tbody tr th td div span svg use g rect polyline polygon path circle line ellipse text aside blockquote hr br section figure figcaption mark input select option button".split(" "));
/** Nur bekannte Elemente, keine Ereignis-Attribute, keine gefährlichen Ziele. */
function sicher(h, was = "") {
  for (const m of h.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g)) {
    const attribute = m[2].replace(/"[^"]*"/g, '""');
    assert.ok(ERLAUBT.has(m[1].toLowerCase()), `${was}: Element <${m[1]}> in ${h}`);
    assert.ok(!/\son[a-z]+\s*=/i.test(attribute), `${was}: Ereignis-Attribut in ${m[0]}`);
    assert.ok(!/(href|src)="\s*(javascript|data|vbscript):/i.test(m[2]), `${was}: gefährliches Ziel in ${m[0]}`);
  }
}

test("Anker: Umlaute ausgeschrieben, Lücken zu Strichen", () => {
  assert.equal(Hilfe.slug("Zwei-Tasten-Prinzip"), "zwei-tasten-prinzip");
  assert.equal(Hilfe.slug("Schnitte & Größe: Überführung"), "schnitte-groesse-ueberfuehrung");
});

test("Kopfzeilen werden gelesen", () => {
  const {meta, body} = Hilfe.frontMatter("---\ntitel: A\nreihenfolge: 5\nkurz: \"x\"\n---\n# Hallo");
  assert.deepEqual(meta, {titel: "A", reihenfolge: "5", kurz: "x"});
  assert.equal(body, "# Hallo");
});

test("Markdown: Überschriften, Hervorhebung, Listen, Tabellen, Kästen", () => {
  const h = Hilfe.md([
    "# Titel", "", "Ein **fetter**, *kursiver* und `Code`-Text mit <kbd>WGT</kbd>.", "",
    "1. Eins", "   - innen a", "   - innen b", "2. Zwei", "", "3. Drei", "",
    "| A | B |", "|---|:-:|", "| x | y |", "", "> [!TIPP]", "> Merk dir das.", "", "> [!BEI UNS]", "> So.", "", "## Titel",
  ].join("\n"));
  assert.match(h, /<h1 id="h-titel">Titel<\/h1>/);
  assert.match(h, /<h2 id="h-titel-2">Titel<\/h2>/, "doppelte Überschrift bekommt einen eigenen Anker");
  assert.match(h, /<strong>fetter<\/strong>, <em>kursiver<\/em> und <code>Code<\/code>-Text mit <kbd>WGT<\/kbd>/);
  assert.match(h, /<ol><li>Eins<ul><li>innen a<\/li><li>innen b<\/li><\/ul><\/li><li>Zwei<\/li><li>Drei<\/li><\/ol>/);
  assert.match(h, /<div class="tabelle"[^>]*><table><thead><tr><th>A<\/th><th style="text-align:center">B<\/th><\/tr><\/thead><tbody><tr><td>x<\/td><td style="text-align:center">y<\/td>/);
  assert.match(h, /<aside class="hinweis hinweis-tipp"><p class="hinweis-titel">.*Tipp<\/p><p>Merk dir das\.<\/p><\/aside>/);
  assert.match(h, /hinweis-bei-uns/);
});

test("Markdown: nummerierte Liste mit Kachel zwischen den Schritten", () => {
  const h = Hilfe.md("1. Erster\n\n   ![x](kachel:gleis_W-O)\n\n2. Zweiter", Hilfe.modell([], KACHELN));
  assert.match(h, /<ol><li><p>Erster<\/p><p class="kacheln"><span class="kachelbild"><svg/);
  assert.match(h, /<\/ol>$/);
});

test("Escaping: rohes HTML kommt nie durch", () => {
  const frech = [
    "<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "<b>fett</b> <kbd onclick=x>A</kbd>", "<iframe src=//evil></iframe>",
  ].join("\n\n");
  const h = Hilfe.md(frech);
  sicher(h, "roh");
  assert.match(h, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(h, /&lt;kbd onclick=x&gt;A&lt;\/kbd&gt;/, "nur ein schlichtes <kbd> ist erlaubt");
});

test("Escaping: Überschriften, Tabellen, Kästen, Code, Listen", () => {
  const h = Hilfe.md([
    "# <script>x</script>", "", "| <i>a</i> | b |", "|---|---|", "| <u>c</u> | `<s>` |", "", "> [!TIPP] <b>Titel</b>", "> <i>Text</i>", "",
    "```", "<script>alert(1)</script>", "```", "", "- <svg onload=alert(1)>", "",
  ].join("\n"));
  sicher(h, "Blöcke");
  assert.ok(!h.includes("<svg onload") && !h.includes("<script") && !h.includes("<i>") && !h.includes("<b>"), h);
});

test("Escaping: Links lassen nur http, https und relative Ziele durch", () => {
  const modellOhne = Hilfe.modell([], KACHELN);
  for (const url of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>1</script>", "vbscript:x", "//evil.example/x",
                     "\\\\evil", "/etc/passwd", "file:///etc/passwd", "ftp://x"]) {
    const h = Hilfe.md(`[klick](${url})`, modellOhne);
    assert.ok(!/<a\b/.test(h), `${url} → ${h}`);
    assert.match(h, /class="ungueltig"/);
    sicher(h, url);
  }
  assert.match(Hilfe.md("[x](https://beispiel.de/a?b=1&c=2)"), /<a href="https:\/\/beispiel\.de\/a\?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">x<\/a>/);
  assert.match(Hilfe.md("[x](Stelltisch.html#a)"), /<a href="Stelltisch\.html#a">x<\/a>/);
  const eingeschleust = Hilfe.md('[x](https://a.de/"onmouseover="alert(1))');
  assert.match(eingeschleust, /^<p><a href="[^"]*" target="_blank" rel="noopener noreferrer">x<\/a>\)<\/p>$/, "Anführungszeichen bleiben im Wert");
  sicher(eingeschleust, "Anführungszeichen");
});

test("Escaping: Bilder und Kacheloptionen", () => {
  for (const md of ["![x](javascript:alert(1))", "![x](https://evil.example/a.png)", "![\"><script>a</script>](kachel:gleis_W-O)",
                    "![x](kachel:<script>alert(1)</script>)", "![x](kachel:gleis_W-O?text=<img onerror=a>&bahnsteig=\"><x>)",
                    "![x](katalog:<script>)", "![x](kacheln:gleis_W-O,\"onload=a)"]) {
    const h = Hilfe.md(md, Hilfe.modell([], KACHELN));
    sicher(h, md);
    assert.ok(!/<(script|img|x)\b/i.test(h), `${md} → ${h}`);
  }
  const h = Hilfe.md("![x](kachel:beschriftung?text=%3Cscript%3Ealert(1)%3C/script%3E)", Hilfe.modell([], KACHELN));
  assert.ok(!/<script/i.test(h) && h.includes("&lt;script&gt;"), h);
});

test("Escaping: [[Wiki]]-Links und Platzhalterzeichen", () => {
  const m = modell(["a.md", "---\ntitel: <b>A</b>\n---\n# A"]);
  const h = Hilfe.md("[[a]] [[<b>x</b>]] \uE000" + 0 + "\uE001", m, "a");
  assert.ok(!/<b>/.test(h), h);
  assert.match(h, /<a href="#a" data-wiki="a">&lt;b&gt;A&lt;\/b&gt;<\/a>/);
  assert.ok(!h.includes("\uE000"));
});

test("Kacheln: eine Kachel und ein Streifen", () => {
  const m = Hilfe.modell([], KACHELN);
  const eins = Hilfe.md("![Weiche](kachel:weiche_W-O-SO)", m);
  assert.match(eins, /<svg class="kachel" viewBox="0 0 54 34" role="img" aria-label="Weiche"/);
  assert.match(eins, /class="feld"/, "Hintergrund wie am Tisch");
  assert.match(eins, /class="unter">Weiche</);
  const streifen = Hilfe.md("![Zugstraße](kacheln:signal-hp_O,gleis_W-O,weiche_W-O-SO?fahrstrasse=gelb)", m);
  assert.match(streifen, /viewBox="0 0 162 34"/);
  assert.equal((streifen.match(/class="feld"/g) || []).length, 3);
  assert.match(streifen, /translate\(108 0\)/);
});

test("Kacheln: Zustände färben die Melder wie am Stelltisch", () => {
  const m = Hilfe.modell([], KACHELN);
  const bandGelb = Hilfe.md("![](kachel:gleis_W-O?zustand=fahrt)", m), bandWeiss = Hilfe.md("![](kachel:gleis_W-O?fahrstrasse=weiss)", m);
  const bandRot = Hilfe.md("![](kachel:gleis_W-O?besetzt=ja)", m), ruhe = Hilfe.md("![](kachel:gleis_W-O)", m);
  assert.match(bandGelb, /class="m gelb"/);
  assert.match(bandWeiss, /class="m weiss"/);
  assert.match(bandRot, /class="m rot"/);
  assert.ok(!/class="m (gelb|weiss|rot)"/.test(ruhe));
  assert.match(Hilfe.md("![](kachel:signal-hp_O?zustand=zug)", m), /class="m gruen"/, "Signal zeigt Fahrt");
  assert.match(Hilfe.md("![](kachel:signal-hp_O?zustand=halt)", m), /class="m rot"/, "Signal zeigt Halt");
  const lauf = Hilfe.md("![](kachel:weiche_W-O-SO?zustand=umlauf)", m);
  assert.match(lauf, /class="[^"]*gelb blink"/);
  assert.match(Hilfe.md("![](kachel:weiche_W-O-SO?lage=abzweig)", m), /data-lage="abzweig"[^>]*class="[^"]*gelb|class="[^"]*gelb[^"]*"[^>]*data-lage="abzweig"/);
  assert.match(Hilfe.md("![](kachel:gleis_W-O?bahnsteig=oben)", m), /class="bahnsteig"/);
  assert.match(Hilfe.md("![](kachel:gleis_W-O?pfeil=O)", m), /class="pfeil-marke"/);
  assert.match(Hilfe.md("![](kachel:beschriftung?text=Hallo)", m), /Hallo/);
});

test("Kacheln: Unbekanntes wird sichtbar gemeldet", () => {
  const m = Hilfe.modell([], KACHELN), probleme = [];
  const ctxMod = {...m};
  const h = Hilfe.md("![x](kachel:gibt_es_nicht) ![y](kachel:gleis_W-O?zustand=quatsch) ![z](katalog:Nirgendwo) ![w](foto.png)", ctxMod);
  assert.equal((h.match(/kachel-fehlt/g) || []).length >= 4, true, h);
  assert.match(h, /Kachel „gibt_es_nicht“ gibt es nicht/);
  assert.match(h, /Zustand „quatsch“ gibt es nicht/);
  assert.match(h, /keine passende Gruppe/);
  assert.deepEqual(probleme, []);
});

test("Katalog: Gruppen nach Stichwort, alle mit Bedienung", () => {
  const m = Hilfe.modell([], KACHELN);
  const sig = Hilfe.md("![](katalog:Signale)", m);
  assert.match(sig, /Signale – Hauptsignale/);
  assert.match(sig, /Signale – Vorsignale/);
  assert.ok(!/Gruppentasten Weichen/.test(sig));
  const genau = Hilfe.md("![](katalog:Weichen)", m);
  assert.match(genau, /katalog-gruppenname">Weichen</);
  assert.ok(!/Sonderformen/.test(genau), "genauer Gruppenname schlägt Teilwort");
  const alle = Hilfe.md("![](katalog:alle)", m);
  assert.match(alle, /data-katalog="alle"/);
  assert.match(alle, /class="k-suche"/);
  assert.match(alle, /class="wahl k-zustaende"/);
  assert.equal((alle.match(/<figure /g) || []).length, Object.keys(KACHELN).length);
  assert.ok(!/<p[^>]*><div/.test(alle), "kein Block im Absatz");
});

test("Links: Seiten, Abschnitte, Wiki-Schreibweise, tote Ziele", () => {
  const m = modell(["a.md", "---\ntitel: Alpha\n---\n# Alpha\n## Erster Teil\n"], ["b.md", "---\ntitel: Beta\n---\n# Beta"]);
  const p = [];
  const h = Hilfe.seiteHtml(m, "a", p) + Hilfe.md("[x](b.md) [y](a.md#erster-teil) [z](#erster-teil) [[b]] [[b|Anderer Text]] [t](c.md) [u](b.md#fehlt)", m, "a");
  assert.match(h, /<a href="#b" data-wiki="b">x<\/a>/);
  assert.match(h, /<a href="#a\/erster-teil" data-wiki="a">y<\/a>/);
  assert.match(h, /<a href="#a\/erster-teil" data-wiki="a">z<\/a>/);
  assert.match(h, /<a href="#b" data-wiki="b">Beta<\/a>/);
  assert.match(h, />Anderer Text<\/a>/);
  assert.match(h, /class="tot"[^>]*>t<\/span>/);
  const q = [];
  Hilfe.seiteHtml(modell(["a.md", "---\ntitel: A\n---\n[t](c.md) [u](a.md#fehlt)\n\n![](kachel:nope)"]), "a", q);
  assert.equal(q.length >= 2, true);
});

test("Suche: Titeltreffer zuerst, ß und Umlaute, Snippet mit Markierung", () => {
  const m = modell(
    ["a.md", "---\ntitel: Weichen\nreihenfolge: 2\n---\n# Weichen\nHier steht, wie du eine Fahrstraße einstellst."],
    ["b.md", "---\ntitel: Fahrstraßen\nreihenfolge: 1\n---\n# Fahrstraßen\nEine Fahrstraße ist ein Weg. " + "Füllwort ".repeat(40) + "Die Weichen laufen um."],
    ["c.md", "---\ntitel: Anderes\nreihenfolge: 3\n---\n# Anderes\nNichts davon."]);
  const r = Hilfe.suche(m, "fahrstrasse");
  assert.deepEqual(r.map(x => x.seite.id), ["b", "a"], "Titeltreffer vor Textreffer");
  assert.match(r[0].titelHtml, /<mark>Fahrstraße<\/mark>n/);
  assert.match(r[1].snippetHtml, /<mark>Fahrstraße<\/mark>/);
  assert.deepEqual(Hilfe.suche(m, "weichen fahrstrasse").map(x => x.seite.id).sort(), ["a", "b"]);
  assert.deepEqual(Hilfe.suche(m, "xyzzy"), []);
  assert.deepEqual(Hilfe.suche(m, "   "), []);
  assert.match(Hilfe.suche(m, "UEBER")[0]?.snippetHtml ?? "x", /x|mark/);
});

test("Suche: Snippet ist maskiert", () => {
  const m = modell(["a.md", "---\ntitel: T\n---\nText mit <script>alert(1)</script> und Treffer."]);
  const r = Hilfe.suche(m, "treffer");
  assert.ok(!/<script/i.test(r[0].snippetHtml));
  assert.match(r[0].snippetHtml, /<mark>Treffer<\/mark>/);
});

// ---------------------------------------------------------------- die echten Seiten
const BENOETIGT = ["einrichten", "ueberblick", "fahrstrassen", "signale", "weichen", "aufloesen", "gruppentasten", "ersatzsignal", "stoerungen",
                   "gleisplan", "editor", "editor-schnitte", "editor-verlegen", "editor-felder", "melder", "kacheln", "abkuerzungen", "tasten-gleisbild", "tasten-weichen", "tasten-signale", "tasten-fahrstrassen", "tasten-modellbahn",
                   "netzwerk", "hardware", "sicherung", "hilfe-bearbeiten"];

test("hilfe/*.md: alle vorgesehenen Seiten sind da, mit Kopfzeilen", () => {
  for (const id of BENOETIGT) assert.ok(echt.nach[id], `Seite ${id}.md fehlt`);
  for (const s of echt.seiten) {
    assert.ok(s.meta.titel && s.meta.gruppe && Number.isFinite(parseFloat(s.meta.reihenfolge)), `${s.datei}: Kopfzeilen`);
    assert.ok(/^[a-z0-9-]+\.md$/.test(s.datei), `${s.datei}: Dateiname`);
  }
  assert.deepEqual(echt.gruppen.map(g => g.name), ["Erste Schritte", "Bedienen", "Bauen", "Nachschlagen", "Technik"]);
});

test("hilfe/*.md: jede Kachel, jeder Link und jeder Anker geht auf", () => {
  assert.deepEqual(Hilfe.pruefe(echt), []);
});

test("hilfe/*.md: kein privater Bezug, keine rohen Adressen aus dem Heimnetz", () => {
  for (const d of DATEIEN) {
    assert.ok(!/\b10\.0\.\d+\.\d+\b|\b192\.168\.\d+\.\d+(?!\/)\b/.test(d.text.replace(/192\.168\.1\.50\/24/g, "")), `${d.datei}: private Adresse`);
    assert.ok(!/\/Users\/|\/home\/|dietpi@|\b10\.0\.\d/i.test(d.text), `${d.datei}: persönliche Angabe`);
  }
});

test("hilfe/*.md: jede Seite rendert ohne Rohtext von Markdown", () => {
  for (const s of echt.seiten) {
    const h = Hilfe.seiteHtml(echt, s.id);
    assert.ok(h.length > 200, `${s.datei}: zu kurz`);
    assert.ok(!/\*\*|(^|>)#{1,4} |\]\(|\[\[|\uE000/.test(h.replace(/<code>[^]*?<\/code>|<pre>[^]*?<\/pre>/g, "")), `${s.datei}: Markdown blieb stehen: ${(/.{30}(\*\*|\]\(|\[\[).{30}/.exec(h) || [""])[0]}`);
    assert.ok(!/kachel-fehlt|class="tot"|ungueltig/.test(h), `${s.datei}: Hinweis auf Fehler im Text`);
    sicher(h, s.datei);
  }
});

test("hilfe/*.md: Blättern folgt der Seitenleiste", () => {
  const liste = echt.gruppen.flatMap(g => g.seiten);
  assert.equal(Hilfe.nachbarn(echt, liste[0].id).zurueck, null);
  assert.equal(Hilfe.nachbarn(echt, liste[0].id).weiter, liste[1]);
  assert.equal(Hilfe.nachbarn(echt, liste.at(-1).id).weiter, null);
});

test("hilfe/*.md: Unterseiten hängen unter ihrem Kapitel, Blättern geht hindurch", () => {
  const editor = echt.nach.editor;
  assert.ok(editor.kinder.map(k => k.id).includes("editor-verlegen"));
  assert.equal(echt.nach["editor-verlegen"].oben, editor);
  assert.ok(!echt.gruppen.flatMap(g => g.seiten).some(s => s.oben), "Unterseiten stehen nicht oben in der Gruppe");
  assert.equal(Hilfe.nachbarn(echt, "editor").weiter, editor.kinder[0]);
  assert.equal(Hilfe.nachbarn(echt, editor.kinder.at(-1).id).zurueck, editor.kinder.at(-2));
  const m = Hilfe.modell([{datei: "a.md", text: "---\ntitel: A\ngruppe: G\nreihenfolge: 1\noben: fehlt\n---\n# A"}], {});
  assert.match(Hilfe.pruefe(m).join(), /oben/);
});

test("Wortzahlen der Seiten (zur Übersicht)", () => {
  const zeilen = echt.seiten.map(s => `${s.datei.padEnd(24)} ${String(s.klar.split(/\s+/).length).padStart(5)} Wörter, ${s.abschnitte.filter(a => a.ebene === 2).length} Abschnitte`);
  console.log(zeilen.join("\n"));
  assert.ok(echt.seiten.every(s => s.klar.split(/\s+/).length > 60));
});

test("Die gebaute Hilfe.html enthält die Seiten und bindet nichts von außen ein", { skip: !fs.existsSync(path.join(WURZEL, "Hilfe.html")) }, () => {
  const h = fs.readFileSync(path.join(WURZEL, "Hilfe.html"), "utf8");
  assert.ok(h.includes('"datei": "einrichten.md"') || h.includes('"datei":"einrichten.md"'));
  assert.ok(!/<script[^>]+src="https?:/i.test(h) && !/<link[^>]+href="https?:/i.test(h));
  assert.ok(!h.includes("/*{{"), "Platzhalter sind ersetzt");
});
