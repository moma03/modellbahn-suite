/* Stellwerk – Hilfe: ein kleines Wiki aus Markdown-Dateien (hilfe/*.md) mit lebenden Kacheln.
 * Der Kern (Markdown → HTML, Kacheln, Suche, Prüfung) braucht keinen DOM und läuft auch in Node (Tests).
 * Der Seitenteil (starte) hängt ihn an Hilfe.html: Seitenleiste, Suche, Schublade, Blättern, Katalog. */
"use strict";

const Hilfe = (() => {
  const K = typeof Kern !== "undefined" ? Kern : require("./kern.js");
  const esc = K.esc;
  const S = typeof Szenen !== "undefined" ? Szenen : require("./szenen.js");

  // ---------------------------------------------------------------- Hilfen
  /** Ankername aus einer Überschrift: kleingeschrieben, Umlaute ausgeschrieben, nur a–z, 0–9 und „-“. */
  const slug = t => String(t).toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

  /** Kopfzeilen `titel: …` vor dem Text. */
  function frontMatter(text) {
    text = String(text).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text), meta = {};
    if (m) {
      for (const z of m[1].split("\n")) {
        const k = /^([\wäöüÄÖÜ-]+)\s*:\s*(.*)$/.exec(z);
        if (k) meta[k[1]] = k[2].trim().replace(/^(["'])(.*)\1$/, "$2");
      }
      text = text.slice(m[0].length);
    }
    return {meta, body: text};
  }

  // ---------------------------------------------------------------- Kacheln
  const ZUSTAENDE = [["ruhe", "Ruhe"], ["lage", "Lagemeldung"], ["zug", "Zugstraße"], ["rangier", "Rangierstraße"],
                     ["besetzt", "Besetzt"], ["umlauf", "Weiche läuft"], ["halt", "Signal Halt"], ["ersatz", "Ersatzsignal"],
                     ["taste", "Taste gewählt"]];
  const ZUSTAND_NAMEN = {ruhe: "ruhe", frei: "ruhe", lage: "lage", lagemeldung: "lage", zug: "zug", fahrt: "zug", zugstrasse: "zug",
                         rangier: "rangier", rangierstrasse: "rangier", besetzt: "besetzt", umlauf: "umlauf", laeuft: "umlauf",
                         halt: "halt", ersatz: "ersatz", ersatzsignal: "ersatz", taste: "taste", gewaehlt: "taste"};
  const FAHRSTRASSE = {gelb: "zug", zug: "zug", zugstrasse: "zug", weiss: "rangier", rangier: "rangier", rangierstrasse: "rangier"};
  const BAHNSTEIG = ["oben", "unten", "beide", "links", "rechts"];
  const PFEIL_LAGE = ["oben", "mitte", "unten"];

  function optionen(abfrage) {
    const o = {};
    for (const teil of String(abfrage || "").split("&")) {
      if (!teil) continue;
      const i = teil.indexOf("=");
      let k = i < 0 ? teil : teil.slice(0, i), w = i < 0 ? "" : teil.slice(i + 1);
      try { k = decodeURIComponent(k); w = decodeURIComponent(w.replace(/\+/g, " ")); } catch { /* bleibt, wie getippt */ }
      o[k] = w;
    }
    return o;
  }

  /** Optionen eines Kachelbildes prüfen und in ein Einstellungsobjekt umsetzen: {zustaende, lage, bahnsteig, pfeil, pfeilLage, text, fehler}. */
  function bildOptionen(abfrage) {
    const o = optionen(abfrage), r = {zustaende: [], lage: null, bahnsteig: null, pfeil: null, pfeilLage: null, text: null, fehler: []};
    for (const [k, w] of Object.entries(o)) {
      const v = w.toLowerCase().replace(/ß/g, "ss");
      if (k === "zustand") {
        for (const n of v.split(/[,+ ]+/).filter(Boolean)) {
          if (ZUSTAND_NAMEN[n]) r.zustaende.push(ZUSTAND_NAMEN[n]); else r.fehler.push(`Zustand „${n}“ gibt es nicht`);
        }
      } else if (k === "fahrstrasse") {
        if (FAHRSTRASSE[v]) r.zustaende.push(FAHRSTRASSE[v]); else r.fehler.push(`Fahrstraße „${w}“ gibt es nicht (gelb oder weiss)`);
      } else if (k === "besetzt") { if (!/^(0|nein|aus|false)$/.test(v)) r.zustaende.push("besetzt"); }
      else if (k === "lage") r.lage = v;
      else if (k === "bahnsteig") { if (BAHNSTEIG.includes(v)) r.bahnsteig = v; else r.fehler.push(`Bahnsteig „${w}“ gibt es nicht`); }
      else if (k === "pfeil") { if (/^(W|O|WO)$/i.test(w)) r.pfeil = w.toUpperCase(); else r.fehler.push(`Pfeil „${w}“ gibt es nicht (W, O oder WO)`); }
      else if (k === "pfeillage") { if (PFEIL_LAGE.includes(v)) r.pfeilLage = v; else r.fehler.push(`Pfeillage „${w}“ gibt es nicht`); }
      else if (k === "text") r.text = w;
      else r.fehler.push(`Option „${k}“ gibt es nicht`);
    }
    if (r.lage && !r.zustaende.length) r.zustaende.push("lage");
    return r;
  }

  const attr = (t, n) => { const m = new RegExp(`\\b${n}="([^"]*)"`).exec(t); return m ? m[1] : null; };

  /** Zustand auf den SVG-Text einer Kachel anwenden (dieselbe Regel wie der Stelltisch: Klassen an den Meldern). */
  function zustandAnwenden(svg, meta, zustaende, lageWahl) {
    if (!zustaende.length) return svg;
    const lagen = meta.lagen || [];
    const lage0 = lageWahl || meta.verbindungen?.[0]?.lage;
    let vi = (meta.verbindungen || []).findIndex(v => v.lage && v.lage === lage0);
    if (vi < 0) vi = 0;
    const Z = new Set(zustaende);
    return svg.replace(/<([a-zA-Z]+)\b([^>]*?)(\/?)>/g, (alles, tag, a, zu) => {
      const rolle = attr(a, "data-rolle"), v = attr(a, "data-v"), dlage = attr(a, "data-lage");
      const klasse = attr(a, "class") || "", taste = klasse.split(/\s+/).includes("taste");
      const plus = [], hatV = v !== null && (" " + v + " ").includes(" " + vi + " ");
      const v0 = hatV && (rolle !== "stuem" || dlage === lage0);
      if (Z.has("lage") && rolle === "stuem" && dlage === (lageWahl || lagen[0])) plus.push("gelb");
      for (const z of ["zug", "rangier", "besetzt"]) {
        if (!Z.has(z)) continue;
        if (v0) plus.push({zug: "gelb", rangier: "weiss", besetzt: "rot"}[z]);
        if (z !== "besetzt") {
          if (rolle === "vm") plus.push("gelb");
          if (rolle === "buem" || (rolle === "ffm" && z === "zug")) plus.push("weiss");
        }
        if (z === "zug" && (rolle === "fm" || rolle === "vrf")) plus.push("gruen");
        if (z === "rangier") {
          if (rolle === "sh1m") plus.push("weiss");
          if (rolle === "hm" && meta.signal !== "ls") plus.push("rot");
        }
      }
      if (Z.has("umlauf")) {
        if (rolle === "stuem" && dlage === (lageWahl || lagen[1])) plus.push("gelb", "blink");
        if (rolle === "gsm") plus.push("gelb", "blink");
      }
      if (Z.has("halt")) { if (rolle === "hm") plus.push("rot"); if (rolle === "vrg") plus.push("gelb"); }
      if (Z.has("ersatz")) { if (rolle === "hm") plus.push("rot"); if (rolle === "ersm") plus.push("gelb"); }
      if (Z.has("taste")) {
        if (taste) plus.push("gewaehlt");
        if (rolle === "gtm") plus.push("gelb");
        if (rolle === "gtl") plus.push("weiss");
      }
      if (!plus.length) return alles;
      const neu = (klasse + " " + [...new Set(plus)].join(" ")).trim();
      return klasse || /\bclass="/.test(a)
        ? `<${tag}${a.replace(/\bclass="[^"]*"/, `class="${neu}"`)}${zu}>`
        : `<${tag} class="${neu}"${a}${zu}>`;
    });
  }

  /** SVG-Inhalt einer Kachel an Feldposition i (Hintergrund wie am Stelltisch, dann die Kachel). */
  function kachelInnen(kacheln, name, i, o) {
    const m = kacheln[name];
    const bahnsteig = m.feld === "feld" ? o.bahnsteig : null;
    const pfeil = o.pfeil && m.feld === "feld" ? {richtung: o.pfeil, lage: o.pfeilLage || "oben"} : null;
    const svg = name === "beschriftung" && o.text ? K.beschriftungSvg(o.text) : m.svg;
    return K.hintergrund(i, 0, m.feld, bahnsteig, pfeil) +
      `<g transform="translate(${i * K.FB} 0)">${zustandAnwenden(svg, m, o.zustaende, o.lage)}</g>`;
  }

  const kachelSvg = (kacheln, namen, o, titel) =>
    `<svg class="kachel" viewBox="0 0 ${namen.length * K.FB} ${K.FH}" role="img" aria-label="${esc(titel)}" ` +
    `style="width:${namen.length * 150}px;max-width:100%">${namen.map((n, i) => kachelInnen(kacheln, n, i, o)).join("")}</svg>`;

  /** Gruppen, die zu einem Suchwort passen: genauer Name zuerst, sonst alles, was das Wort enthält. */
  function gruppenFuer(kacheln, wort) {
    const w = wort.trim().toLowerCase();
    const alle = [...new Set(Object.values(kacheln).map(m => m.gruppe))];
    if (!w || w === "alle" || w === "*") return alle;
    const genau = alle.filter(g => g.toLowerCase() === w);
    return genau.length ? genau : alle.filter(g => g.toLowerCase().includes(w));
  }

  const kachelName = m => m.titel || "";

  function katalogBedienung(kacheln) {
    const gruppen = gruppenFuer(kacheln, "alle");
    return `<div class="katalog-bedienung">
<div class="katalog-zeile"><input type="search" class="k-suche" placeholder="Kachel suchen, z. B. weiche oder Hp" aria-label="Kachel suchen" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false">
<select class="k-gruppe" aria-label="Gruppe"><option value="">Alle Gruppen</option>${gruppen.map((g, i) => `<option value="${i}">${esc(g)}</option>`).join("")}</select></div>
<div class="wahl k-zustaende" role="group" aria-label="Zustand">${ZUSTAENDE.map(([w, t], i) => `<button type="button" data-w="${w}"${i ? "" : ' class="aktiv"'}>${t}</button>`).join("")}</div>
<div class="wahl k-bahnsteig" role="group" aria-label="Bahnsteig">${[["", "Kein Bahnsteig"], ["oben", "oben"], ["unten", "unten"], ["beide", "beide"]].map(([w, t], i) => `<button type="button" data-w="${w}"${i ? "" : ' class="aktiv"'}>${t}</button>`).join("")}</div>
<p class="sub k-zaehler" aria-live="polite"></p></div>`;
  }

  function katalogHtml(kacheln, wort, o, interaktiv) {
    const gruppen = gruppenFuer(kacheln, wort), alle = gruppenFuer(kacheln, "alle");
    if (!gruppen.length) return null;
    let h = interaktiv ? `<div class="katalog-box" data-katalog="alle">${katalogBedienung(kacheln)}` : `<div class="katalog-box">`;
    for (const g of gruppen) {
      const gi = alle.indexOf(g);
      h += `<section class="katalog-gruppe" data-g="${gi}"><p class="katalog-gruppenname">${esc(g)}</p><div class="katalog">`;
      for (const [name, m] of Object.entries(kacheln)) {
        if (m.gruppe !== g) continue;
        h += `<figure data-k="${esc(name)}"><svg class="kachel" viewBox="0 0 ${K.FB} ${K.FH}" role="img" aria-label="${esc(m.titel || name)}">${kachelInnen(kacheln, name, 0, o)}</svg>` +
             `<figcaption><code>${esc(name)}</code>${m.vorbild === false ? " · Modellbahn" : ""}</figcaption></figure>`;
      }
      h += `</div></section>`;
    }
    return h + `</div>`;
  }

  /** Alle Probleme eines Bildes (url hinter `![…](`) – leer, wenn es stimmt. */
  function bildProbleme(url, kacheln) {
    if (/^szene:/.test(url)) return Object.hasOwn(S.SZENEN, url.slice(6)) ? [] : [`Szene „${url.slice(6)}“ gibt es nicht`];
    const m = /^(kachel|kacheln|katalog):([^?]*)(?:\?(.*))?$/.exec(url);
    if (!m) return [`Bild „${url}“ wird nicht unterstützt (kachel:, kacheln:, katalog:, szene:)`];
    const probleme = [], o = bildOptionen(m[3]);
    probleme.push(...o.fehler);
    if (m[1] === "katalog") {
      if (!gruppenFuer(kacheln, safe(m[2])).length) probleme.push(`Katalog „${safe(m[2])}“: keine passende Gruppe`);
    } else {
      const namen = safe(m[2]).split(",").map(s => s.trim()).filter(Boolean);
      if (!namen.length) probleme.push("Keine Kachel genannt");
      if (m[1] === "kachel" && namen.length > 1) probleme.push("kachel: nimmt nur eine Kachel – für mehrere kacheln: nehmen");
      for (const n of namen) if (!Object.hasOwn(kacheln, n)) probleme.push(`Kachel „${n}“ gibt es nicht`);
      if (o.lage && namen.length === 1 && Object.hasOwn(kacheln, namen[0]) && !(kacheln[namen[0]].lagen || []).includes(o.lage))
        probleme.push(`Kachel „${namen[0]}“ hat keine Lage „${o.lage}“`);
    }
    return probleme;
  }
  const safe = s => { try { return decodeURIComponent(s); } catch { return s; } };

  // ---------------------------------------------------------------- Markdown: Inline
  const MARKE_AUF = "\uE000", MARKE_ZU = "\uE001";
  const HINWEISE = {TIPP: ["tipp", "Tipp", "haken"], HINWEIS: ["hinweis", "Hinweis", "hilfe"], ACHTUNG: ["achtung", "Achtung", "warnung"],
                    VORBILD: ["vorbild", "Im Vorbild", null], "BEI UNS": ["bei-uns", "Bei uns", null]};

  /** ctx: {kacheln, seiten: {id: seite}, seite: id der aktuellen Seite, probleme: []} */
  function melde(ctx, text) { ctx.probleme?.push(text); }

  function bild(alt, url, ctx) {
    const kacheln = ctx.kacheln || {};
    const probleme = bildProbleme(url, kacheln);
    if (/^szene:/.test(url)) {
      if (!probleme.length) return S.html(url.slice(6), alt || undefined);
      melde(ctx, probleme[0]);
      return `<span class="kachel-fehlt">${esc(probleme[0])}</span>`;
    }
    const m = /^(kachel|kacheln|katalog):([^?]*)(?:\?(.*))?$/.exec(url);
    if (!m) { melde(ctx, probleme[0]); return `<span class="kachel-fehlt">Bild „${esc(alt || url)}“ wird nicht unterstützt</span>`; }
    const o = bildOptionen(m[3]);
    let note = "";
    for (const p of probleme) { melde(ctx, p); note += `<span class="kachel-fehlt">${esc(p)}</span>`; }
    if (m[1] === "katalog") {
      const wort = safe(m[2]), h = katalogHtml(kacheln, wort, o, /^(|alle|\*)$/i.test(wort.trim()));
      return h ? note + h : note;
    }
    const namen = safe(m[2]).split(",").map(s => s.trim()).filter(Boolean);
    if (!namen.length || namen.some(n => !Object.hasOwn(kacheln, n))) return note || `<span class="kachel-fehlt">Kachel fehlt</span>`;
    const titel = alt || namen.map(n => kachelName(kacheln[n]) || n).join(", ");
    return `<span class="kachelbild">${kachelSvg(kacheln, namen, o, titel)}${alt ? `<span class="unter">${esc(alt)}</span>` : ""}</span>${note}`;
  }

  function seitenLink(inhalt, id, anker, ctx, urspruenglich) {
    if (!ctx.seiten || !Object.hasOwn(ctx.seiten, id)) { melde(ctx, `Link „${urspruenglich}“: Seite „${id}“ gibt es nicht`); return `<span class="tot" title="Seite fehlt: ${esc(id)}">${inhalt}</span>`; }
    let ziel = "#" + id;
    if (anker) {
      const a = slug(safe(anker.replace(/^#/, "")));
      if (ctx.abschnitte && !ctx.abschnitte[id]?.has(a)) melde(ctx, `Link „${urspruenglich}“: Abschnitt „${a}“ gibt es auf „${id}“ nicht`);
      ziel += "/" + a;
    }
    return `<a href="${esc(ziel)}" data-wiki="${esc(id)}">${inhalt}</a>`;
  }

  function link(inhalt, url, ctx) {
    const u = url.trim();
    if (!u) return inhalt;
    if (/^https?:\/\/[^\s]+$/i.test(u)) return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${inhalt}</a>`;
    if (/^[a-z][a-z0-9+.-]*:/i.test(u) || /^[\\/]/.test(u) || /[\u0000-\u001f]/.test(u)) {
      melde(ctx, `Link „${u}“ ist nicht erlaubt (nur http, https und relative Links)`);
      return `<span class="ungueltig" title="Link nicht erlaubt">${inhalt}</span>`;
    }
    const i = u.indexOf("#"), pfad = i < 0 ? u : u.slice(0, i), anker = i < 0 ? "" : u.slice(i);
    if (!pfad && anker) return seitenLink(inhalt, ctx.seite, anker, ctx, u);
    if (/\.md$/i.test(pfad)) return seitenLink(inhalt, safe(pfad.replace(/^\.\//, "")).replace(/\.md$/i, ""), anker, ctx, u);
    return `<a href="${esc(u)}">${inhalt}</a>`;
  }

  /** Zeilenweiser Text → HTML. Alles, was nicht erkannt wird, wird maskiert; HTML aus der Quelle kommt nie durch (außer <kbd>). */
  function inline(s, ctx) {
    const reste = [];
    const halte = html => MARKE_AUF + (reste.push(html) - 1) + MARKE_ZU;
    s = String(s).replace(/[\uE000\uE001]/g, "");
    s = s.replace(/`([^`\n]+)`/g, (_, c) => halte(`<code>${esc(c)}</code>`));
    s = s.replace(/<kbd>([^<>\n]{1,24})<\/kbd>/gi, (_, t) => halte(`<kbd>${esc(t)}</kbd>`));
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g, (_, alt, url) => halte(bild(alt, url, ctx)));
    s = s.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, ziel, text) => {
      const [id, anker] = ziel.trim().split("#"), seite = ctx.seiten && Object.hasOwn(ctx.seiten, id.trim()) ? ctx.seiten[id.trim()] : null;
      const titel = text ? inline(text, ctx) : esc(seite?.titel || id.trim());
      return halte(seitenLink(titel, id.trim(), anker ? "#" + anker : "", ctx, `[[${ziel}]]`));
    });
    s = s.replace(/\[([^\]\n]+)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/g, (_, text, url) => halte(link(inline(text, ctx), url, ctx)));
    s = esc(s);
    s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>").replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, "$1<strong>$2</strong>");
    s = s.replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)/g, "$1<em>$2</em>").replace(/(^|[^\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?!\w)/g, "$1<em>$2</em>");
    return s.replace(/\uE000(\d+)\uE001/g, (_, i) => reste[i]);
  }

  // ---------------------------------------------------------------- Markdown: Blöcke
  const RE_LISTE = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
  const RE_TABELLENZEILE = /^\s*\|?.*\|.*$/;
  const RE_TRENNER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  const zellen = z => z.trim().replace(/\\\|/g, "\uE002").replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim().replace(/\uE002/g, "|"));
  const beginntBlock = z => /^(#{1,4}\s|```|>|\s*(-{3,}|\*{3,}|_{3,})\s*$)/.test(z) || RE_LISTE.test(z);

  /** Zeilen → Blockliste. */
  function bloecke(zeilen) {
    const aus = [];
    for (let i = 0; i < zeilen.length;) {
      const z = zeilen[i];
      if (!z.trim()) { i++; continue; }
      let m;
      if ((m = /^```\s*([\w-]*)\s*$/.exec(z))) {
        const code = [];
        for (i++; i < zeilen.length && !/^```\s*$/.test(zeilen[i]); i++) code.push(zeilen[i]);
        i++;
        aus.push({t: "code", text: code.join("\n")});
      } else if ((m = /^(#{1,4})\s+(.*?)\s*#*\s*$/.exec(z))) {
        aus.push({t: "h", ebene: m[1].length, text: m[2]});
        i++;
      } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(z)) {
        aus.push({t: "hr"});
        i++;
      } else if (/^>/.test(z)) {
        const q = [];
        for (; i < zeilen.length && /^>/.test(zeilen[i]); i++) q.push(zeilen[i].replace(/^>\s?/, ""));
        aus.push({t: "zitat", zeilen: q});
      } else if (RE_TABELLENZEILE.test(z) && i + 1 < zeilen.length && RE_TRENNER.test(zeilen[i + 1]) && zeilen[i + 1].includes("-")) {
        const kopf = zellen(z), ausr = zellen(zeilen[i + 1]).map(c => /^:-*:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : "");
        const reihen = [];
        for (i += 2; i < zeilen.length && zeilen[i].trim() && zeilen[i].includes("|"); i++) reihen.push(zellen(zeilen[i]));
        aus.push({t: "tabelle", kopf, ausr, reihen});
      } else if ((m = RE_LISTE.exec(z))) {
        const einzug = m[1].length, geordnet = /\d/.test(m[2]), start = geordnet ? parseInt(m[2], 10) : 1, punkte = [];
        while (i < zeilen.length) {
          let j = i;                                            // Leerzeilen zwischen Punkten derselben Liste überspringen
          while (j < zeilen.length && !zeilen[j].trim()) j++;
          const folge = j > i && j < zeilen.length && RE_LISTE.exec(zeilen[j]);
          if (folge && folge[1].length === einzug && /\d/.test(folge[2]) === geordnet) i = j;
          const l = RE_LISTE.exec(zeilen[i]);
          if (!l || l[1].length !== einzug || /\d/.test(l[2]) !== geordnet) break;
          const rumpf = [l[3]], versatz = l[1].length + l[2].length + 1;
          i++;
          for (; i < zeilen.length; i++) {
            const n = zeilen[i];
            if (!n.trim()) {                                    // Leerzeile: gehört dazu, wenn danach Eingerücktes folgt
              let j = i;
              while (j < zeilen.length && !zeilen[j].trim()) j++;
              if (j < zeilen.length && /^\s+\S/.test(zeilen[j]) && zeilen[j].match(/^\s*/)[0].length > einzug) { rumpf.push(""); continue; }
              break;
            }
            const eingerueckt = n.match(/^\s*/)[0].length;
            if (eingerueckt > einzug) { rumpf.push(n.slice(Math.min(eingerueckt, versatz))); continue; }
            if (RE_LISTE.test(n) || beginntBlock(n)) break;
            rumpf.push(n);                                      // Fortsetzung des Absatzes
          }
          punkte.push(rumpf);
        }
        aus.push({t: "liste", geordnet, start, punkte: punkte.map(r => bloecke(r))});
      } else {
        const p = [z];
        for (i++; i < zeilen.length && zeilen[i].trim() && !beginntBlock(zeilen[i]); i++) p.push(zeilen[i]);
        aus.push({t: "p", text: p.map(s => s.trim()).join("\n")});
      }
    }
    return aus;
  }

  /** Überschriften mit eindeutigen Ankern in die Blockliste eintragen; gibt die Abschnitte zurück. */
  function ueberschriften(liste, benutzt = new Set()) {
    const ab = [];
    for (const b of liste) {
      if (b.t === "h") {
        const klar = klartextZeile(b.text);
        let id = slug(klar) || "abschnitt", n = 2;
        const basis = id;
        while (benutzt.has(id)) id = basis + "-" + n++;
        benutzt.add(id);
        b.id = id;
        ab.push({id, titel: klar, ebene: b.ebene});
      }
    }
    return ab;
  }

  function renderBloecke(liste, ctx) {
    let h = "";
    for (const b of liste) {
      switch (b.t) {
        case "h": h += `<h${b.ebene} id="h-${b.id}">${inline(b.text, ctx)}</h${b.ebene}>`; break;
        case "hr": h += "<hr>"; break;
        case "code": h += `<pre><code>${esc(b.text)}</code></pre>`; break;
        case "p": {
          const nurBilder = /^(?:!\[[^\]]*\]\([^)\s]*\)\s*)+$/.test(b.text);
          if (nurBilder && /\]\((katalog|szene):/.test(b.text)) h += b.text.split("\n").map(z => inline(z, ctx)).join("");   // Kataloge und Szenen sind Blöcke, kein Absatz
          else h += `<p${nurBilder ? ' class="kacheln"' : ""}>${inline(b.text, ctx).replace(/\n/g, " ")}</p>`;
          break;
        }
        case "zitat": h += zitat(b.zeilen, ctx); break;
        case "tabelle": {
          const zelle = (t, c, a) => `<${t}${a ? ` style="text-align:${a}"` : ""}>${inline(c, ctx)}</${t}>`;
          h += `<div class="tabelle" tabindex="0"><table><thead><tr>${b.kopf.map((c, i) => zelle("th", c, b.ausr[i])).join("")}</tr></thead><tbody>` +
               b.reihen.map(r => `<tr>${b.kopf.map((_, i) => zelle("td", r[i] ?? "", b.ausr[i])).join("")}</tr>`).join("") + `</tbody></table></div>`;
          break;
        }
        case "liste": {
          const tag = b.geordnet ? "ol" : "ul";
          h += `<${tag}${b.geordnet && b.start !== 1 ? ` start="${b.start}"` : ""}>` + b.punkte.map(p => {
            const absaetze = p.filter(x => x.t === "p").length;
            return "<li>" + p.map(x => x.t === "p" && absaetze === 1 ? inline(x.text, ctx).replace(/\n/g, " ") : renderBloecke([x], ctx)).join("") + "</li>";
          }).join("") + `</${tag}>`;
          break;
        }
      }
    }
    return h;
  }

  function zitat(zeilen, ctx) {
    const m = /^\[!([A-Za-zÄÖÜäöü -]+)\][ \t]*(.*)$/.exec(zeilen[0] || "");
    const art = m && HINWEISE[m[1].toUpperCase().replace(/-/g, " ").trim()];
    if (!art) return `<blockquote>${renderBloecke(bloecke(zeilen), ctx)}</blockquote>`;
    const rest = zeilen.slice(1);
    const innen = bloecke(rest);
    ueberschriften(innen, new Set());
    const icon = art[2] ? `<svg class="icon" aria-hidden="true"><use href="#i-${art[2]}"/></svg>` : "";
    return `<aside class="hinweis hinweis-${art[0]}"><p class="hinweis-titel">${icon}${esc(m[2] || art[1])}</p>${renderBloecke(innen, ctx)}</aside>`;
  }

  /** Markdown ohne Kopfzeilen → HTML. modell ist optional (Kacheln und Seiten für Links). */
  function md(text, modell, seite) {
    const ctx = kontext(modell, seite);
    const liste = bloecke(frontMatter(text).body.split("\n"));
    ueberschriften(liste);
    return renderBloecke(liste, ctx);
  }

  function kontext(modell, seite, probleme) {
    return {kacheln: modell?.kacheln || {}, seiten: modell?.nach || {}, abschnitte: modell?.abschnitte, seite: seite || null, probleme};
  }

  /** Text einer Zeile ohne Auszeichnung (für Anker und Suche). */
  function klartextZeile(s) {
    return String(s).replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a)
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/<\/?kbd>/gi, "").replace(/[`*_]/g, "").trim();
  }

  function klartext(body) {
    return body.replace(/^```.*$/gm, " ").split("\n").map(z => klartextZeile(z.replace(/^\s*>\s?(\[![^\]]+\]\s*)?/, "").replace(/^\s*(#{1,4}|[-*+]|\d+[.)])\s+/, "")
      .replace(/^\s*\|?\s*:?-{2,}[-:| ]*$/, " ").replace(/\|/g, " "))).join(" ").replace(/\s+/g, " ").trim();
  }

  // ---------------------------------------------------------------- Modell
  /** dateien: [{datei, text}] → Seiten, Gruppen, Abschnitte. kacheln: der Kachelsatz (KACHELN). */
  function modell(dateien, kacheln) {
    const seiten = [], nach = Object.create(null), abschnitte = Object.create(null);
    for (const d of dateien || []) {
      if (!/\.md$/i.test(d.datei || "")) continue;
      const {meta, body} = frontMatter(d.text);
      const id = d.datei.replace(/\.md$/i, "");
      const liste = bloecke(body.split("\n")), ab = ueberschriften(liste);
      const s = {id, datei: d.datei, titel: meta.titel || id, gruppe: meta.gruppe || "Weiteres", reihenfolge: parseFloat(meta.reihenfolge),
                 kurz: meta.kurz || "", meta, body, liste, abschnitte: ab, klar: klartext(body.replace(/^\s*#\s+.*\n/, ""))};
      if (!Number.isFinite(s.reihenfolge)) s.reihenfolge = 9999;
      seiten.push(s);
      nach[id] = s;
      abschnitte[id] = new Set(ab.map(a => a.id));
    }
    seiten.sort((a, b) => a.reihenfolge - b.reihenfolge || a.titel.localeCompare(b.titel, "de"));
    // Unterseiten: Kopfzeile `oben: <seite>` hängt eine Seite unter eine andere (eine Ebene tief)
    for (const s of seiten) {
      s.kinder = [];
      const o = nach[s.meta.oben];
      s.oben = o && o !== s && !o.meta.oben ? o : null;
    }
    const gruppen = [];
    for (const s of seiten) {
      if (s.oben) { s.oben.kinder.push(s); continue; }
      let g = gruppen.find(x => x.name === s.gruppe);
      if (!g) gruppen.push(g = {name: s.gruppe, seiten: []});
      g.seiten.push(s);
    }
    return {seiten, nach, abschnitte, gruppen, kacheln: kacheln || {}};
  }

  /** Eine Seite als HTML-Text (ohne Rahmen). probleme sammelt alles, was nicht aufgeht. */
  function seiteHtml(mod, id, probleme = []) {
    const s = mod.nach[id];
    if (!s) return "";
    const liste = s.liste[0]?.t === "h" && s.liste[0].ebene === 1 ? s.liste.slice(1) : s.liste;   // die Überschrift zeigt die Seite selbst
    return renderBloecke(liste, kontext(mod, id, probleme));
  }

  /** Alle Seiten rendern und jedes Problem sammeln (Front matter, Kacheln, Links, Anker). */
  function pruefe(mod) {
    const alle = [];
    for (const s of mod.seiten) {
      const p = [];
      if (!s.meta.titel) p.push("Kopfzeile `titel` fehlt");
      if (!s.meta.gruppe) p.push("Kopfzeile `gruppe` fehlt");
      if (!Number.isFinite(parseFloat(s.meta.reihenfolge))) p.push("Kopfzeile `reihenfolge` fehlt");
      if (s.meta.oben && !s.oben) p.push(`Kopfzeile \`oben\`: „${s.meta.oben}“ gibt es nicht oder ist selbst eine Unterseite`);
      seiteHtml(mod, s.id, p);
      for (const x of p) alle.push(`${s.datei}: ${x}`);
    }
    return alle;
  }

  /** Alle Seiten in Lesefolge: jede Seite, gleich danach ihre Unterseiten. */
  const lesefolge = mod => mod.gruppen.flatMap(g => g.seiten.flatMap(s => [s, ...(s.kinder || [])]));

  /** Vorherige und nächste Seite in der Reihenfolge der Seitenleiste. */
  function nachbarn(mod, id) {
    const liste = lesefolge(mod), i = liste.findIndex(s => s.id === id);
    return {zurueck: i > 0 ? liste[i - 1] : null, weiter: i >= 0 && i < liste.length - 1 ? liste[i + 1] : null};
  }

  // ---------------------------------------------------------------- Suche
  /** Kleinbuchstaben ohne Akzente, ß = ss; karte[i] = Stelle im Original für Zeichen i des Ergebnisses. */
  function norm(text) {
    let s = "";
    const karte = [];
    for (let i = 0; i < text.length; i++) {
      const n = text[i].normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ß/g, "ss");
      for (const c of n) { s += c; karte.push(i); }
    }
    return {s, karte};
  }

  function markiere(original, bereiche) {
    bereiche.sort((a, b) => a[0] - b[0]);
    const m = [];
    for (const b of bereiche) {
      const l = m[m.length - 1];
      if (l && b[0] <= l[1]) l[1] = Math.max(l[1], b[1]); else m.push([...b]);
    }
    let h = "", p = 0;
    for (const [a, e] of m) { h += esc(original.slice(p, a)) + "<mark>" + esc(original.slice(a, e)) + "</mark>"; p = e; }
    return h + esc(original.slice(p));
  }

  function treffer(text, begriffe) {
    const n = norm(text), r = [];
    for (const b of begriffe) {
      for (let i = n.s.indexOf(b); i >= 0; i = n.s.indexOf(b, i + b.length)) r.push([n.karte[i], n.karte[i + b.length - 1] + 1]);
    }
    return r;
  }

  /** Volltextsuche: alle Wörter müssen auf der Seite vorkommen; Titeltreffer zuerst. → [{seite, titelHtml, snippetHtml, abschnitt}] */
  function suche(mod, anfrage) {
    const begriffe = [...new Set(norm(anfrage.trim()).s.split(/\s+/).filter(Boolean))];
    if (!begriffe.length) return [];
    const aus = [];
    for (const s of mod.seiten) {
      const titel = norm(s.titel).s, ueber = norm(s.abschnitte.map(a => a.titel).join(" \n ")).s, klar = norm(s.klar).s;
      const alles = titel + " \n " + ueber + " \n " + klar;
      if (!begriffe.every(b => alles.includes(b))) continue;
      let punkte = 0;
      for (const b of begriffe) {
        if (titel.includes(b)) punkte += 100;
        if (ueber.includes(b)) punkte += 30;
        punkte += Math.min(5, klar.split(b).length - 1) * 2;
      }
      if (begriffe.every(b => titel.includes(b))) punkte += 50;
      const stelle = treffer(s.klar, begriffe);
      let snippet;
      if (stelle.length) {
        // Fenster um die Stelle mit den meisten verschiedenen Begriffen in der Nähe
        stelle.sort((a, b) => a[0] - b[0]);
        const von = Math.max(0, stelle[0][0] - 50), bis = Math.min(s.klar.length, stelle[0][0] + 130);
        let a = von > 0 ? s.klar.lastIndexOf(" ", von) + 1 : 0, e = bis < s.klar.length ? s.klar.indexOf(" ", bis) : s.klar.length;
        if (e < 0) e = s.klar.length;
        const teil = s.klar.slice(a, e), b = treffer(teil, begriffe);
        snippet = (a > 0 ? "… " : "") + markiere(teil, b) + (e < s.klar.length ? " …" : "");
      } else snippet = esc(s.kurz || s.klar.slice(0, 140));
      const ab = s.abschnitte.find(x => begriffe.every(b => norm(x.titel).s.includes(b)));
      aus.push({seite: s, punkte, titelHtml: markiere(s.titel, treffer(s.titel, begriffe)), snippetHtml: snippet, abschnitt: ab?.id || null});
    }
    return aus.sort((a, b) => b.punkte - a.punkte || a.seite.reihenfolge - b.seite.reihenfolge);
  }

  // ---------------------------------------------------------------- Seite (nur im Browser)
  function starte(eingebettet) {
    const $ = id => document.getElementById(id);
    const kacheln = typeof KACHELN !== "undefined" ? KACHELN : {};
    let mod = modell(eingebettet, kacheln);
    let aktuell = {id: null, abschnitt: null}, vorwaerts = false;
    const lagen = new Map();                       // gemerkte Bildlaufposition je Seite
    try { Object.entries(JSON.parse(sessionStorage.getItem("stellwerk-hilfe-lauf") || "{}")).forEach(([k, v]) => lagen.set(k, v)); } catch { /* ohne */ }
    const speichereLagen = () => { try { sessionStorage.setItem("stellwerk-hilfe-lauf", JSON.stringify(Object.fromEntries(lagen))); } catch { /* ohne */ } };
    history.scrollRestoration = "manual";

    const aufgeklappt = new Set();
    const link = s => `<a href="#${esc(s.id)}" data-wiki="${esc(s.id)}"${s.id === aktuell.id ? ' aria-current="page"' : ""}>${esc(s.titel)}</a>`;
    const navHtml = () => mod.gruppen.map(g => `<div class="wiki-gruppe"><p class="wiki-gruppenname">${esc(g.name)}</p><ul>` +
      g.seiten.map(s => {
        if (!s.kinder.length) return `<li>${link(s)}</li>`;
        const offen = aufgeklappt.has(s.id) || s.id === aktuell.id || s.kinder.some(k => k.id === aktuell.id);
        return `<li class="hat-kinder${offen ? " offen" : ""}"><div class="nav-eintrag">${link(s)}` +
          `<button type="button" class="aufklappen" data-klappe="${esc(s.id)}" aria-expanded="${offen}" aria-label="${esc(s.titel)}: Unterseiten ${offen ? "zuklappen" : "aufklappen"}">` +
          `<svg class="icon" aria-hidden="true"><use href="#i-chevron"/></svg></button></div>` +
          `<ul class="unter"${offen ? "" : " hidden"}>${s.kinder.map(k => `<li>${link(k)}</li>`).join("")}</ul></li>`;
      }).join("") + `</ul></div>`).join("");
    const zeichneNav = () => { $("inhalt-nav").innerHTML = navHtml(); $("schublade-nav").innerHTML = navHtml(); };
    for (const nav of ["inhalt-nav", "schublade-nav"]) $(nav).addEventListener("click", ev => {
      const b = ev.target.closest("[data-klappe]");
      if (!b) return;
      const id = b.dataset.klappe, offen = b.getAttribute("aria-expanded") === "true";
      if (offen) aufgeklappt.delete(id); else aufgeklappt.add(id);
      const li = b.closest("li");
      li.classList.toggle("offen", !offen);
      li.querySelector(".unter").hidden = offen;
      b.setAttribute("aria-expanded", String(!offen));
      b.setAttribute("aria-label", b.getAttribute("aria-label").replace(/(auf|zu)klappen$/, offen ? "aufklappen" : "zuklappen"));
    });

    function leseHash() {
      let roh = location.hash.replace(/^#/, "");
      try { roh = decodeURIComponent(roh); } catch { /* bleibt */ }
      const [id, abschnitt] = roh.split("/");
      return {id: mod.nach[id] ? id : (mod.nach.einrichten ? "einrichten" : mod.seiten[0]?.id), abschnitt: abschnitt || null};
    }

    function seiteZeichnen(id, abschnitt) {
      const s = mod.nach[id];
      if (!s) { $("wiki-text").innerHTML = `<p class="meldung">Diese Hilfe ist leer.</p>`; return; }
      const sprung = s.abschnitte.filter(a => a.ebene === 2), n = nachbarn(mod, id);
      const toc = sprung.length >= 4 ? `<nav class="seite-toc" aria-label="Auf dieser Seite"><p class="wiki-gruppenname">Auf dieser Seite</p><ul>` +
        sprung.map(a => `<li><a href="#${esc(id)}/${esc(a.id)}" data-wiki="${esc(id)}">${esc(a.titel)}</a></li>`).join("") + `</ul></nav>` : "";
      const blatt = (x, richtung) => x ? `<a class="blatt blatt-${richtung}" href="#${esc(x.id)}" data-wiki="${esc(x.id)}"><svg class="icon" aria-hidden="true"><use href="#i-${richtung === "zurueck" ? "zurueck" : "weiter"}"/></svg><span><span class="sub">${richtung === "zurueck" ? "Zurück" : "Weiter"}</span><br>${esc(x.titel)}</span></a>` : "<span></span>";
      const pfad = s.oben ? `<nav class="pfad" aria-label="Pfad"><span>${esc(s.oben.gruppe)}</span><span aria-hidden="true"> › </span>` +
        `<a href="#${esc(s.oben.id)}" data-wiki="${esc(s.oben.id)}">${esc(s.oben.titel)}</a></nav>` : "";
      const kapitel = s.kinder.length ? `<section class="kapitel" aria-labelledby="kapitel-titel"><h2 id="kapitel-titel">In diesem Kapitel</h2><ul>` +
        s.kinder.map(k => `<li><a href="#${esc(k.id)}" data-wiki="${esc(k.id)}"><b>${esc(k.titel)}</b>${k.kurz ? `<span class="sub">${esc(k.kurz)}</span>` : ""}</a></li>`).join("") +
        `</ul></section>` : "";
      $("wiki-text").innerHTML = `<div class="seite-raster"><article class="seite">${pfad}<h1>${esc(s.titel)}</h1>${s.kurz ? `<p class="sub kurz">${esc(s.kurz)}</p>` : ""}` +
        seiteHtml(mod, id) + kapitel + `<nav class="blaettern" aria-label="Weiter in der Hilfe">${blatt(n.zurueck, "zurueck")}${blatt(n.weiter, "weiter")}</nav></article>${toc}</div>`;
      document.title = `${s.titel} – Hilfe – Stellwerk`;
      katalogVerdrahten();
      szenenEnde();
      szenenEnde = Szenenspieler.einhaengen($("wiki-text"), kacheln);
    }
    let szenenEnde = () => {};               // hält die Szenen der vorigen Seite an

    function springe(abschnitt) {
      const el = abschnitt && $("wiki-text").querySelector(`[id="h-${CSS.escape(abschnitt)}"]`);
      if (el) el.scrollIntoView({block: "start"}); else scrollTo(0, 0);
    }

    function zeige(neu = false) {
      const ziel = leseHash();
      const wechsel = ziel.id !== aktuell.id;
      if (aktuell.id && wechsel) { lagen.set(aktuell.id, scrollY); speichereLagen(); }
      aktuell = ziel;
      if ($("suche").value.trim().length >= 2 && !neu) { $("suche").value = ""; $("suche-klein").value = ""; }
      if (wechsel || neu || $("wiki-text").dataset.ansicht !== "seite") {
        seiteZeichnen(ziel.id, ziel.abschnitt);
        $("wiki-text").dataset.ansicht = "seite";
        zeichneNav();
      }
      if (ziel.abschnitt) springe(ziel.abschnitt);
      else if (!wechsel && !neu) scrollTo(0, 0);
      else if (!vorwaerts && lagen.has(ziel.id)) scrollTo(0, lagen.get(ziel.id));
      else scrollTo(0, 0);
      vorwaerts = false;
      $("inhalt-schublade").open && $("inhalt-schublade").close();
    }

    // Suche
    function suchen(wert) {
      $("suche").value = wert; $("suche-klein").value = wert;
      const q = wert.trim();
      if (q.length < 2) { if ($("wiki-text").dataset.ansicht === "suche") { aktuell.id = null; zeige(true); } return; }
      const t = suche(mod, q);
      $("wiki-text").dataset.ansicht = "suche";
      $("wiki-text").innerHTML = `<div class="seite-raster"><article class="seite suchergebnis"><h1>Suche</h1>` +
        (t.length ? `<p class="sub">${t.length === 1 ? "1 Seite" : t.length + " Seiten"} für „${esc(q)}“</p><ul class="treffer">` +
          t.map(x => `<li><a href="#${esc(x.seite.id)}${x.abschnitt ? "/" + esc(x.abschnitt) : ""}" data-wiki="${esc(x.seite.id)}"><span class="treffer-titel">${x.titelHtml}</span>` +
            `<span class="treffer-gruppe sub">${esc(x.seite.gruppe)}</span><span class="treffer-text">${x.snippetHtml}</span></a></li>`).join("") + "</ul>"
          : `<p>Nichts gefunden für „${esc(q)}“. Versuche ein kürzeres Wort, zum Beispiel den Anfang: <em>fahrstr</em>.</p>`) + `</article></div>`;
      scrollTo(0, 0);
    }
    for (const id of ["suche", "suche-klein"]) $(id).addEventListener("input", ev => suchen(ev.target.value));

    // Klicks auf Wiki-Links: Schublade schließen, Bildlauf am Ziel beginnen
    document.addEventListener("click", ev => {
      const a = ev.target.closest("a[data-wiki]");
      if (!a) return;
      vorwaerts = true;
      if ($("suche").value) { $("suche").value = ""; $("suche-klein").value = ""; $("wiki-text").dataset.ansicht = ""; }
      if (a.getAttribute("href") === location.hash || (!location.hash && a.getAttribute("href") === "#" + aktuell.id)) { ev.preventDefault(); aktuell.id = null; zeige(true); }
    });
    addEventListener("hashchange", () => zeige());
    $("inhalt-knopf").addEventListener("click", () => $("inhalt-schublade").showModal());
    let uhr = 0;
    addEventListener("scroll", () => {
      if (uhr) return;
      uhr = requestAnimationFrame(() => { uhr = 0; if (aktuell.id && $("wiki-text").dataset.ansicht === "seite") lagen.set(aktuell.id, scrollY); });
    }, {passive: true});
    addEventListener("pagehide", () => { if (aktuell.id) lagen.set(aktuell.id, scrollY); speichereLagen(); });

    // Katalog mit Suche, Gruppenfilter, Zustand und Bahnsteig
    function katalogVerdrahten() {
      const box = $("wiki-text").querySelector("[data-katalog]");
      if (!box) return;
      const o = {zustaende: [], lage: null, bahnsteig: null, pfeil: null, pfeilLage: null, text: null};
      const figuren = [...box.querySelectorAll("figure")];
      const filtern = () => {
        const q = norm(box.querySelector(".k-suche").value.trim()).s, g = box.querySelector(".k-gruppe").value;
        let n = 0;
        for (const f of figuren) {
          const name = f.dataset.k, m = kacheln[name];
          const passt = (!g || f.closest("[data-g]").dataset.g === g) &&
            (!q || q.split(/\s+/).every(w => norm(name + " " + (m.titel || "") + " " + m.gruppe).s.includes(w)));
          f.hidden = !passt;
          if (passt) n++;
        }
        for (const s of box.querySelectorAll("[data-g]")) s.hidden = !s.querySelector("figure:not([hidden])");
        box.querySelector(".k-zaehler").textContent = n === figuren.length ? `${n} Kacheln` : `${n} von ${figuren.length} Kacheln`;
      };
      const neuZeichnen = () => { for (const f of figuren) f.querySelector("svg").innerHTML = kachelInnen(kacheln, f.dataset.k, 0, o); };
      const schalter = (sel, tun) => box.querySelector(sel).addEventListener("click", ev => {
        const b = ev.target.closest("button");
        if (!b) return;
        box.querySelectorAll(sel + " button").forEach(x => { x.classList.toggle("aktiv", x === b); x.setAttribute("aria-pressed", x === b); });
        tun(b.dataset.w);
      });
      schalter(".k-zustaende", w => { o.zustaende = w === "ruhe" ? [] : [w]; neuZeichnen(); });
      schalter(".k-bahnsteig", w => { o.bahnsteig = w || null; neuZeichnen(); });
      box.querySelector(".k-suche").addEventListener("input", filtern);
      box.querySelector(".k-gruppe").addEventListener("change", filtern);
      filtern();
    }

    // Auf dem Pi: bearbeitete Dateien ohne neues Bauen anzeigen
    async function vomPi() {
      if (typeof Rahmen === "undefined" || !Rahmen.amPi) return;
      try {
        const r = await fetch("api/hilfe", {cache: "no-store"});
        if (!r.ok) return;
        const j = await r.json();
        if (!Array.isArray(j.seiten) || !j.seiten.length) return;
        if (JSON.stringify(j.seiten) === JSON.stringify(eingebettet)) return;
        mod = modell(j.seiten, kacheln);
        const y = scrollY, anfrage = $("suche").value;
        aktuell.id = null;
        zeige(true);
        if (anfrage) suchen(anfrage); else scrollTo(0, y);
      } catch { /* dann bleiben die eingebauten Seiten */ }
    }

    zeichneNav();
    zeige(true);
    vomPi();
  }

  return {slug, frontMatter, md, inline, modell, seiteHtml, pruefe, nachbarn, suche, klartext, bildOptionen, bildProbleme, gruppenFuer,
          zustandAnwenden, kachelInnen, norm, starte, ZUSTAENDE};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Hilfe;
