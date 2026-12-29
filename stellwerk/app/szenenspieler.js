/* Stellwerk – spielt die Lehrszenen (szenen.js) im Browser: ein echter kleiner Stelltisch, auf dem ein Finger die Tasten drückt.
 * Er läuft für sich: keine Verbindung zur Anlage, kein Befehl geht hinaus. Braucht stelltisch.js und szenen.js. */
"use strict";

const Szenenspieler = (() => {
  const ANFAHRT = 550, PAUSE_AM_ENDE = 2600;
  const ruhig = () => matchMedia("(prefers-reduced-motion:reduce)").matches;

  /** Eine Figur (Szenen.html) zum Leben erwecken. Ergebnis: {spiele(), halte(), ende()}; halte() merkt sich die Stelle. */
  function erzeuge(figur, kacheln) {
    const id = figur.dataset.szene, szene = Szenen.SZENEN[id], buehne = figur.querySelector(".szene-buehne");
    const punkte = [...figur.querySelectorAll(".szene-schritte li")];
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "stelltisch");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Vorführung: ${figur.querySelector(".szene-titel").textContent}`);
    buehne.replaceChildren(svg);
    const steuer = document.createElement("div");
    steuer.className = "szene-steuer";
    steuer.innerHTML = `<div class="szene-text"><div class="szene-jetzt" aria-hidden="true"></div><div class="szene-meldung"></div></div>` +
      `<button type="button" class="still nur-icon" data-lauf></button><button type="button" class="still nur-icon" data-neu aria-label="Von vorn">${Rahmen.icon("drehen")}</button>`;
    buehne.after(steuer);
    figur.classList.add("gespielt");
    const jetzt = steuer.querySelector(".szene-jetzt"), meldung = steuer.querySelector(".szene-meldung"), lauf = steuer.querySelector("[data-lauf]");

    let tisch, finger, nr = 0, uhr = 0, laeuft = false, vonHand = false, runde = 0;

    function aufbauen() {
      const dieseRunde = ++runde;
      let bereit = false;                      // Meldungen des Vorspiels zeigen wir nicht
      tisch = Stelltisch.erzeuge(svg, Szenen.planZu(id), kacheln, {einstellungen: Szenen.einstellungenZu(id),
        log: (text, _rahmen, art) => { if (bereit && dieseRunde === runde && art === "fehler") meldung.textContent = text; }});
      svg.onclick = null;                      // nur Vorführung
      finger = document.createElementNS("http://www.w3.org/2000/svg", "g");
      finger.setAttribute("class", "finger");
      finger.innerHTML = `<circle class="welle" r="5"/><circle class="kuppe" r="5.5"/>`;
      const vb = svg.viewBox.baseVal;
      finger.style.transform = `translate(${vb.width / 2}px,${vb.height}px)`;
      svg.append(finger);
      nr = 0;
      meldung.textContent = "";
      markiere(-1);
      const vorher = [...(szene.vorher || [])];
      return new Promise(fertig => {
        (function weiter() {
          if (dieseRunde !== runde) return;
          const v = vorher.shift();
          if (!v) { bereit = true; return fertig(); }
          Szenen.fuehreAus(tisch.stellwerk, v);
          v.warte ? setTimeout(weiter, v.warte) : weiter();
        })();
      });
    }

    function markiere(i) {
      jetzt.textContent = szene.schritte[i]?.text || "";       // unter dem Bild, falls die Liste gerade nicht zu sehen ist
      punkte.forEach((p, n) => n === i ? p.setAttribute("aria-current", "step") : p.removeAttribute("aria-current"));
    }

    /** Mitte der Taste in SVG-Einheiten. */
    function ort(druck) {
      const t = Szenen.tasteZu(tisch.felder, druck);
      const el = t.gt ? svg.querySelector(`[data-gt="${CSS.escape(t.gt)}"]`)
                      : svg.querySelector(`g.k[data-sl="${t.feld}"] .taste[data-rolle="${t.rolle}"]`);
      const r = el?.getBoundingClientRect(), m = svg.getScreenCTM();
      if (!r || !m) return null;
      const p = new DOMPoint(r.left + r.width / 2, r.top + r.height / 2).matrixTransform(m.inverse());
      return `translate(${p.x}px,${p.y}px)`;
    }

    const danach = (ms, tun) => { uhr = setTimeout(tun, ms); };

    function schritt() {
      if (!laeuft) return;
      if (nr >= szene.schritte.length) return danach(PAUSE_AM_ENDE, vonVorn);
      const s = szene.schritte[nr];
      markiere(nr);
      const tun = () => {
        nr++;
        meldung.textContent = "";
        Szenen.fuehreAus(tisch.stellwerk, s);
        danach(Szenen.dauer(s), schritt);
      };
      if (!s.druck) { finger.classList.remove("da"); return tun(); }
      const o = ort(s.druck);
      if (o) finger.style.transform = o;
      finger.classList.add("da");
      finger.classList.remove("tippt");
      danach(ANFAHRT, () => { finger.classList.add("tippt"); tun(); });
    }

    async function vonVorn() {
      clearTimeout(uhr);
      const meine = runde + 1;
      await aufbauen();
      if (laeuft && meine === runde) schritt();
    }

    function setzeLauf(an) {
      laeuft = an;
      clearTimeout(uhr);
      lauf.innerHTML = Rahmen.icon(an ? "pause" : "fahren");
      lauf.setAttribute("aria-label", an ? "Anhalten" : "Abspielen");
    }
    const spiele = () => {
      if (laeuft) return;
      setzeLauf(true);
      // Fahrzeiten und Zeitfenster laufen auch in der Pause weiter; am Anfang lieber neu beginnen
      if (nr === 0 || nr >= szene.schritte.length) vonVorn(); else schritt();
    };
    const halte = () => setzeLauf(false);

    lauf.onclick = () => { vonHand = laeuft; laeuft ? halte() : spiele(); };
    steuer.querySelector("[data-neu]").onclick = () => { vonHand = false; setzeLauf(true); vonVorn(); };
    setzeLauf(false);
    aufbauen();
    return {
      /** Von selbst starten – nicht, wenn jemand angehalten hat oder wenig Bewegung möchte. */
      vonSelbst() { if (!vonHand && !ruhig()) spiele(); },
      spiele, halte,
      ende() { halte(); runde++; },
    };
  }

  /** Alle Szenen in `wurzel` abspielen, solange sie zu sehen sind. Gibt eine Funktion zurück, die alles anhält. */
  function einhaengen(wurzel, kacheln) {
    const spieler = new Map();
    const beobachter = new IntersectionObserver(eintraege => {
      for (const e of eintraege) {
        let s = spieler.get(e.target);
        if (e.isIntersecting) {
          if (!s) spieler.set(e.target, s = erzeuge(e.target, kacheln));
          s.vonSelbst();
        } else s?.halte();
      }
    }, {threshold: 0.35});
    wurzel.querySelectorAll("figure.szene").forEach(f => beobachter.observe(f));
    return () => { beobachter.disconnect(); spieler.forEach(s => s.ende()); };
  }

  return {erzeuge, einhaengen};
})();
