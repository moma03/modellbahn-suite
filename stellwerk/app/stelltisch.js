/* Stellwerk – Darstellung des Stelltischs: zeichnet die Tischfelder als SVG und die Melder nach dem Zustand
 * des Stellwerks (stellwerk.js), gibt Tastendrücke dorthin weiter. Auf Wunsch liegen die Gruppentasten
 * zusätzlich in einer eigenen Leiste (Vollbild), die beim Verschieben des Spurplans stehen bleibt.
 * Am Pi gehen die Stellbefehle über `ausgabe` an den Stelltisch-Server; was dort von außen geschaltet wird
 * (MS2, andere Tablets), kommt über `extern` zurück. Braucht kern.js und stellwerk.js.
 * Wird vom Stelltisch und vom Probebetrieb im Editor benutzt. */
"use strict";

const Stelltisch = (() => {
  const {FB, FH, LICHT, sl, hatV} = Kern;
  const FARBE = {zug: "gelb", rangier: "weiss"};

  /**
   * svg: Spurplan; leiste: optional zweites SVG für die Gruppentasten; einstellungen: siehe Stellwerk.EINSTELLUNGEN.
   * aenderung(status) meldet Gleisspannung, Lagemeldung, Auswahl und ob der Tisch gesperrt ist.
   * folger: Server-Modus (die Logik läuft auf dem Pi). Dann ist diese Instanz nur Darstellung: Tasten gehen an
   * folger.taste({gt} | {feld, rolle}), folger.besetzt(feld), .komfort(an), .zugfahrt(), .grundstellung(); den Zustand
   * liefert uebernehme(snap). folger.gesperrt() → true: Verbindung weg, keine Eingabe.
   */
  function erzeuge(svg, plan, kacheln, {log = () => {}, aenderung = () => {}, ausgabe = null, leiste = null, einstellungen = {},
                                       gleismelder = !!ausgabe, folger = null, stopp = null} = {}) {
    let besetztModus = false, alleGeplant = false;
    let erklaere = null;                 // Hilfe: der nächste Tipp erklärt das Feld, statt etwas zu bedienen
    // Als Folger braucht die Instanz die Melderkanäle, um besetzte Abschnitte zu zeigen; ausgabe bleibt leer
    const w = Stellwerk.erzeuge(plan, kacheln, {log, ausgabe: folger ? null : ausgabe, einstellungen, gleismelder: folger ? true : gleismelder,
      geaendert(f) {
        if (!f) return zeichneAlles();
        zeichne(f);
        if (f.meta.art === "signal") anzeiger.forEach(zeichne);          // Zusatzanzeiger zeigen, was ihr Signal ankündigt
      }, status: () => meldeStatus()});
    const {felder, Z} = w;
    const anzeiger = [...felder.values()].filter(f => f.meta.art === "anzeiger");
    const wurzeln = () => [svg, leiste].filter(Boolean);
    const alleIn = sel => wurzeln().flatMap(r => [...r.querySelectorAll(sel)]);

    // ---------------------------------------------------------- Aufbau
    const {spalten, zeilen} = plan.raster;
    const bahnsteige = plan.bahnsteige || {};
    const hintergrund = (x, y) => {
      const f = felder.get(sl(x, y));
      return Kern.hintergrund(x, y, Kern.feldKlasse(f?.farbe, f?.meta), f?.bahnsteig || bahnsteige[sl(x, y)] || null, f?.pfeil || null);
    };
    /** Gruppentastenfeld, das in die Leiste wandert; mit „nur im Spurplan“ (imPlan) bleibt es, wo es liegt. */
    const inLeiste = f => f?.meta.art === "gruppentaste" && !f.imPlan;
    let hg = "", inhalt = "";
    // Gruppentastenfelder doppelt: farbig (normal) und als leeres Feld (wenn die Tasten oben in der Leiste stehen)
    for (let y = 0; y < zeilen; y++) for (let x = 0; x < spalten; x++) {
      hg += inLeiste(felder.get(sl(x, y)))
        ? `<g class="taste-hg">${hintergrund(x, y)}</g><g class="taste-ersatz">${Kern.hintergrund(x, y, "feld", bahnsteige[sl(x, y)] || null, null)}</g>`
        : hintergrund(x, y);
    }
    for (const f of felder.values()) inhalt += Kern.feldInhalt(f.x, f.y, f.meta);
    svg.innerHTML = `<g>${hg}</g><g>${inhalt}</g>`;

    // Gruppentasten auch in der Leiste: Zeile für Zeile dicht gepackt, zwischen den Blöcken eine schmale Lücke
    const tasten = [...felder.values()].filter(inLeiste).sort((a, b) => a.y - b.y || a.x - b.x);
    /** Ab dieser Zeile stehen nur noch Gruppentasten – im Vollbild fällt dieser Teil im Spurplan weg. */
    let nurTastenAb = zeilen;
    while (tasten.length && nurTastenAb > 0 &&
           [...felder.values()].every(f => f.y !== nurTastenAb - 1 || inLeiste(f) || (f.meta.art === "leer" && !f.farbe))) nurTastenAb--;
    /** Bis zu dieser Zeile (oben) stehen nur Gruppentasten. */
    let nurTastenBis = 0;
    while (tasten.length && nurTastenBis < nurTastenAb - 1 &&
           [...felder.values()].every(f => f.y !== nurTastenBis || inLeiste(f) || (f.meta.art === "leer" && !f.farbe))) nurTastenBis++;
    let leistenBreite = 0;
    if (leiste) {
      let lhg = "", linhalt = "", reihe = -1, x = 0, letzt = null;
      for (const f of tasten) {
        if (f.y !== letzt?.y) { reihe++; x = 0; }
        else x += f.x - letzt.x > 1 ? 1.3 : 1;
        lhg += Kern.hintergrund(x, reihe, Kern.feldKlasse(f.farbe, f.meta), null, null);
        linhalt += `<g class="k" data-sl="${sl(f.x, f.y)}" transform="translate(${x * FB} ${reihe * FH})">${f.meta.svg}</g>`;
        leistenBreite = Math.max(leistenBreite, x + 1);
        letzt = f;
      }
      leiste.setAttribute("viewBox", `0 0 ${Math.max(1, leistenBreite) * FB} ${(reihe + 1 || 1) * FH}`);
      leiste.innerHTML = `<g>${lhg}</g><g>${linhalt}</g>`;
      leiste.onclick = klick;
    }
    for (const r of wurzeln()) {
      for (const g of r.querySelectorAll("g.k")) {
        const f = felder.get(g.dataset.sl);
        (f.gs ??= []).push(g);
        const name = f.k === "beschriftung" ? null : f.text || f.el?.cfg.name;
        if (name) g.querySelectorAll('[data-rolle="name"]').forEach(t => t.textContent = name);
      }
    }
    for (const g of svg.querySelectorAll("g.k")) if (inLeiste(felder.get(g.dataset.sl))) g.classList.add("taste-feld");
    svg.onclick = klick;
    setzeAnsicht(false);

    /** Ansicht des Spurplans: mit fester Leiste ohne die Gruppentasten und ohne Zeilen, die nur sie tragen. */
    function setzeAnsicht(ohneTasten) {
      const ohne = !!(ohneTasten && leiste && tasten.length);
      const y0 = ohne ? nurTastenBis : 0, y1 = ohne ? Math.max(y0 + 1, nurTastenAb) : zeilen;
      svg.classList.toggle("ohne-tasten", ohne);
      svg.setAttribute("viewBox", `0 ${y0 * FH} ${spalten * FB} ${(y1 - y0) * FH}`);
      return {spalten, zeilen: y1 - y0};
    }

    // ---------------------------------------------------------- Darstellung
    function zeichneAlles() {
      if (alleGeplant) return;             // viele Änderungen hintereinander: einmal zeichnen
      alleGeplant = true;
      queueMicrotask(() => { alleGeplant = false; for (const f of felder.values()) zeichne(f); meldeStatus(); });
    }

    function zeichne(f) {
      for (const g of f.gs || []) zeichneIn(g, f);
    }

    function zeichneIn(g, f) {
      // Gleismelder: rot = besetzt, rot blinkend = unbekannt (Melder ausgefallen – gilt als besetzt)
      const e = f.el, key = sl(f.x, f.y), wie = w.belegung(key), belegt = wie !== false, stoerung = wie === null, jetzt = w.jetzt();
      const alle = sel => g.querySelectorAll(sel);
      const an = (el, farbe, blink) => { el.classList.add(farbe); if (blink) el.classList.add("blink"); };
      const passtLage = el => el.dataset.rolle !== "stuem" || !e || el.dataset.lage === e.lage;
      alle(".m,.ms").forEach(el => { if (!el.classList.contains("gtm") && el.dataset.rolle !== "gtl") el.classList.remove(...LICHT); });

      let inFahrstrasse = false, verschlossen = false;
      // Durchrutschweg: gelb wie die Zugstraße, blinkend, solange er nach der Ankunft auf die Auflösung wartet
      for (const dw of Z.dwege) for (const s of dw.weg) {
        if (s.key === key && !s.frei && !belegt) alle("[data-v]").forEach(el => hatV(el, s.v) && passtLage(el) && an(el, "gelb", dw.wartet));
      }
      for (const fs of Z.fahrstrassen) for (const s of fs.weg) {
        if (s.key !== key || s.frei) continue;
        inFahrstrasse = true;
        verschlossen ||= fs.festgelegt;
        const farbe = belegt ? "rot" : fs.festgelegt || fs.eingelaufen ? FARBE[fs.art] : null;
        if (farbe) alle("[data-v]").forEach(el => hatV(el, s.v) && passtLage(el) && an(el, farbe, stoerung));
      }
      if (belegt && !inFahrstrasse) alle("[data-v]").forEach(el => passtLage(el) && an(el, "rot", stoerung));
      alle('[data-rolle="gvm"]').forEach(el => verschlossen && an(el, "gelb"));   // Gleisverschlussmelder
      if (f.meta.art === "anzeiger" && w.anzeigerAn(f)) alle('[data-rolle="zsm"]').forEach(el => an(el, "gelb"));
      if (!e) return;

      if (f.meta.lagen) {
        const zeigen = Z.lagemeldungDauernd || e.zeigeBis > jetzt || e.verschlossen || e.flanke?.size || e.gesperrt;
        alle('[data-rolle="stuem"]').forEach(el => {
          if (e.lauf) { if (el.dataset.lage === e.lauf) { el.classList.remove(...LICHT); an(el, "gelb", true); } }
          else if (zeigen && el.dataset.lage === e.lage && !LICHT.some(c => el.classList.contains(c))) an(el, "gelb");
        });
        alle('[data-rolle="vm"]').forEach(el => (e.mahnt || e.verschlossen || e.flanke?.size) && an(el, "gelb", e.mahnt));
        alle('[data-rolle="sperrm"]').forEach(el => e.gesperrt && an(el, "rot"));
        alle('[data-rolle="slm"]').forEach(el => e.schluessel && an(el, "rot", e.schluessel === "angeboten"));    // Schlüssel freigegeben / entnommen
        alle('[data-rolle="gsm"]').forEach(el => (e.lauf ? e.lauf : e.lage) === "auf" && an(el, "gelb", !!e.lauf));
      }
      // Gesperrte Tasten tragen einen roten Ring, Signale im Selbststellbetrieb einen grünen
      alle(".taste").forEach(el => {
        el.classList.toggle("zu", !!(e.strassenSperre || (e.signalSperre && !g.querySelector('[data-rolle="sperrm"]')) || e.dauerzu));
        el.classList.toggle("selbst", !!e.sb && el.dataset.rolle === "zt");
      });
      if (f.meta.art === "signal") {
        // Sperrmelder am Signal: gelb (Abb. 7-10), an der Weiche rot; ein Selbstblocksignal sperrt BlSpT oder HaGT
        alle('[data-rolle="sperrm"]').forEach(el => (e.signalSperre || (e.gehalten && w.istSelbstblock(e))) && an(el, "gelb"));
        const ls = Stellwerk.istSperrsignal(f.meta), farbe = (el, sonst) => el.dataset.farbe || sonst;
        const zweiseitig = f.meta.richtung === "beide";
        const begriffVon = el => !zweiseitig || e.begriff === "Kl" || el.closest("[data-richtung]")?.dataset.richtung === e.richtungAktiv ? e.begriff : "Hp0";
        alle('[data-rolle="hm"]').forEach(el => { const b = begriffVon(el); (b === "Hp0" || (b === "Sh1" && !ls)) && an(el, "rot"); });
        alle('[data-rolle="fm"]').forEach(el => { const b = begriffVon(el); (b === "Hp1" || b === "Hp2") && an(el, "gruen"); });
        alle('[data-rolle="sh1m"]').forEach(el => begriffVon(el) === "Sh1" && an(el, farbe(el, "weiss")));
        alle('[data-rolle="kl"]').forEach(el => e.begriff === "Kl" && an(el, farbe(el, "weiss")));
        alle('[data-rolle="ersm"]').forEach(el => e.ersatzBis > jetzt && an(el, farbe(el, "weiss")));
        // Quadrat am Start: Festlegemelder; runder Melder am Ziel (Rolle rfm): Durchrutschwegmelder
        alle('[data-rolle="ffm"]').forEach(el => w.festlegemelder(f) && an(el, farbe(el, "gelb")));
        const dwm = w.durchrutschwegmelder(f);
        alle('[data-rolle="rfm"]').forEach(el => dwm && an(el, farbe(el, "gelb"), dwm === "blinkt"));
        alle('[data-rolle="vrg"]').forEach(el => e.vr === "Vr0" && an(el, "gelb"));
        alle('[data-rolle="vrf"]').forEach(el => (e.vr === "Vr1" || e.vr === "Vr2") && an(el, "gruen"));
      }
      alle('[data-rolle="aspm"]').forEach(el => e.sperre && an(el, "blau"));
      if (f.meta.art === "bue") alle('[data-rolle="buem"]').forEach(el => e.geschlossen && an(el, "weiss", e.schliesst));
      if (f.meta.art === "erlaubnis") {
        alle('[data-rolle="eem"]').forEach(el => e.erlaubnis !== "abgegeben" && an(el, "gelb"));
        alle('[data-rolle="eam"]').forEach(el => e.erlaubnis === "abgegeben" && an(el, "gelb"));
      }
    }

    /** Melder der Gruppentastenfelder, Zählwerke, die gewählte Taste – und die Statuszeile der Seite. */
    function meldeStatus() {
      const setze = (id, an) => alleIn(`[data-melder="${id}"]`).forEach(el => el.classList.toggle("gelb", an));
      setze("gleis-ein", Z.gleisspannung && !Z.angehalten);    // Halt der Zentrale: Strom an, aber nichts fährt
      setze("gleis-aus", !Z.gleisspannung || Z.angehalten);
      setze("lagemeldung", Z.lagemeldungDauernd);
      setze("lagemeldung-aus", !Z.lagemeldungDauernd);
      setze("tag", !Z.nacht);
      setze("nacht", Z.nacht);
      for (const n of [1, 2, 3]) setze(`hell-${n}`, Z.helligkeit === n);
      const stoert = (id, an) => { setze(id, an); alleIn(`[data-melder="${id}"]`).forEach(el => el.classList.toggle("blink", an)); };
      stoert("stoerung-w", Z.stoerung.W);
      stoert("stoerung-s", Z.stoerung.S);
      const sb = Object.values(w.elemente).filter(e => e.sb);
      stoert("sb-stoerung", sb.some(e => e.sb.stoert));
      alleIn('[data-melder^="sb:"]').forEach(el => el.classList.toggle("gelb", sb.some(e => `sb:${e.cfg.name || e.id}` === el.dataset.melder)));
      for (const r of wurzeln()) r.style.opacity = Z.nacht || Z.helligkeit > 1 ? [1, 0.85, 0.7][Z.helligkeit - 1] * (Z.nacht ? 0.75 : 1) : "";
      for (const [kz, n] of Object.entries(Z.zaehler)) {
        const ziffern = String(n % 10000).padStart(4, "0");
        alleIn(`[data-zaehlt="${kz}"] [data-rolle="zaehler"]`).forEach(t => t.textContent = ziffern[+t.dataset.stelle]);
      }
      alleIn(".taste.gewaehlt").forEach(el => el.classList.remove("gewaehlt"));
      alleIn('[data-rolle="gtl"]').forEach(el => el.classList.remove("weiss"));
      const a = Z.auswahl;
      if (a?.gt) {
        for (const el of alleIn(`[data-gt="${a.gt}"]`)) {
          el.classList.add("gewaehlt");
          el.closest("g.k")?.querySelectorAll('[data-rolle="gtl"]').forEach(l => l.classList.add("weiss"));
        }
      } else if (a?.feld) {
        for (const g of felder.get(a.feld)?.gs || []) g.querySelectorAll(`.taste[data-rolle="${a.rolle}"]`).forEach(el => el.classList.add("gewaehlt"));
      }
      aenderung(status());
    }

    function status() {
      return {gleisspannung: Z.gleisspannung, angehalten: Z.angehalten, lagemeldungDauernd: Z.lagemeldungDauernd, komfort: Z.komfort, besetztModus,
              gesperrt: w.gesperrt(), auswahl: w.auswahlText(), naechste: w.naechsteTaste(), stoerung: {...Z.stoerung}, melder: w.melderUebersicht()};
    }

    // ---------------------------------------------------------- Bedienung
    /** Die gemeinte Taste: genau getroffen oder die nächste in Fingernähe – gedruckt sind sie nur wenige Millimeter groß. */
    function tasteBei(ev) {
      const genau = ev.target.closest?.(".taste");
      if (genau) return genau;
      const wurzel = wurzeln().find(r => r.contains(ev.target));
      const mass = wurzel?.getScreenCTM()?.a;
      if (!mass) return null;
      const tasten = [...wurzel.querySelectorAll("g.k .taste")].map(el => {
        const r = el.getBoundingClientRect();            // ausgeblendete Tasten haben keine Fläche
        return r.width ? {el, x: r.left + r.width / 2, y: r.top + r.height / 2} : null;
      }).filter(Boolean);
      return Kern.naechste(tasten, ev.clientX, ev.clientY, Kern.tastenRadius(mass))?.el || null;
    }

    /** Das Feld unter dem Finger. Der graue Grund liegt in einer eigenen Ebene, darum entscheidet dort die Lage. */
    function feldBei(ev) {
      const genau = ev.target.closest?.("g.k");
      if (genau) return genau;
      return [...wurzeln().find(r => r.contains(ev.target))?.querySelectorAll("g.k") || []].find(g => {
        if (g.checkVisibility && !g.checkVisibility()) return false;         // Gruppentastenzeile, die gerade in der Leiste steht
        const m = g.getScreenCTM();
        if (!m?.a) return false;
        const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
        return p.x >= 0 && p.x < FB && p.y >= 0 && p.y < FH;
      }) || null;
    }

    function klick(ev) {
      let g = feldBei(ev), f = g && felder.get(g.dataset.sl);
      if (erklaere) {
        if (!f) return;
        const t = tasteBei(ev), eigene = t && g.contains(t) ? t : null;       // die Taste des Nachbarfelds ist nicht gemeint
        return erklaere(f, !eigene ? null : eigene.dataset.gt ? {gt: eigene.dataset.gt} : {rolle: eigene.dataset.rolle}, g);
      }
      if (besetztModus || ev.shiftKey) return !g ? undefined : folger ? (!folger.gesperrt() && folger.besetzt(g.dataset.sl)) : w.besetztUmschalten(f);
      const taste = tasteBei(ev);
      if (!taste) return;
      g = taste.closest("g.k");
      f = felder.get(g.dataset.sl);
      const rolle = taste.dataset.rolle;
      if (folger && !folger.gesperrt() && (rolle === "gt" || ["wt", "zt", "rt", "glt", "eat", "buet"].includes(rolle))) {
        taste.classList.add("druck");                  // sofort sichtbar; den Zustand liefert der nächste Schnappschuss
        setTimeout(() => taste.classList.remove("druck"), 350);
      }
      if (rolle === "gt") tasteDruecken({gt: taste.dataset.gt});
      else if (["wt", "zt", "rt", "glt", "eat", "buet"].includes(rolle)) tasteDruecken({feld: g.dataset.sl, rolle});
      else if (rolle === "zst") log("Zs 4/5: ohne Funktion");
    }

    /** Eine Taste: lokal rechnen oder – als Folger – an den Server melden. */
    function tasteDruecken(t) {
      if (t.gt === "STOP" && stopp && !stopp()) return;     // STOP wartet weder auf den Tisch noch auf den Server
      if (!folger) return w.taste(t);
      if (!folger.gesperrt()) folger.taste(t);
    }

    // Als Folger zählt keine eigene Uhr hinunter; nur das Neuzeichnen, wenn eine Restzeit (Lagemeldung, Ersatzsignal) abläuft
    let ablauf = 0;
    function plane_ablauf() {
      clearTimeout(ablauf);
      const jetzt = w.jetzt();
      const zeiten = Object.values(w.elemente).flatMap(e => [e.zeigeBis, e.ersatzBis]).filter(t => t > jetzt);
      if (zeiten.length) ablauf = setTimeout(() => { zeichneAlles(); plane_ablauf(); }, Math.min(...zeiten) - jetzt + 30);
    }

    zeichneAlles();
    return {
      zugfahrt: () => folger ? !folger.gesperrt() && folger.zugfahrt() : w.zugfahrt(),
      grundstellung: () => folger ? !folger.gesperrt() && folger.grundstellung() : w.grundstellung(),
      taste: tasteDruecken,
      /** Schnappschuss des Servers übernehmen (nur Folger): keine Logik, keine Zeitgeber – dann Restzeiten mitzählen. */
      uebernehme(snap) {
        if (!w.uebernehme(snap)) return false;
        plane_ablauf();
        return true;
      },
      extern: m => w.extern(m),
      stand: s => w.stand(s),
      setzeKomfort: an => folger ? !folger.gesperrt() && folger.komfort(an) : w.setzeKomfort(an),
      setzeBesetztModus(an) { besetztModus = an; aenderung(status()); },
      /** Hilfe: Solange `f` gesetzt ist, bedient kein Tipp etwas; f(feld, taste | null, gruppe) bekommt das angetippte Feld. */
      setzeErklaeren(f) { erklaere = f; },
      setzeAnlage: (bereit, grund, stop) => w.setzeAnlage(bereit, grund, stop),
      abgelehnt: (befehl, bekannt) => w.abgelehnt(befehl, bekannt),
      setzeEinstellungen: e => w.setzeEinstellungen(e),
      /** Vollbild mit fester Leiste: Gruppentastenzeilen im Spurplan ausblenden. */
      setzeAnsicht,
      leistenFelder: leistenBreite,       // Breite der Gruppentastenleiste in Feldern (0 = keine Gruppentasten)
      status,
      /** Würde ein Tipp hier eine Taste drücken? */
      trifftTaste: ev => !!tasteBei(ev),
      felder,
      stellwerk: w,
    };
  }

  return {erzeuge, cansend: Stellwerk.cansend, zubehoer: Stellwerk.zubehoer};
})();
