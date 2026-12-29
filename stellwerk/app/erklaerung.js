/* Stellwerk – Felderklärung am Stelltisch: „?“ antippen, dann ein Feld. Ein Fenster zeigt, was es ist, führt es vor (szenen.js)
 * und verweist auf den Abschnitt der Hilfe. Das Fenster liegt nur über dem Plan, damit STOP oben erreichbar bleibt. */
"use strict";

const Erklaerung = (() => {
  const esc = Kern.esc;

  /**
   * flaeche: Rahmen, über dem das Fenster liegt; banner: Hinweiszeile „Feld antippen“; tisch() → aktueller Stelltisch;
   * beiModus(an): der Tipp auf ein Feld erklärt jetzt (oder wieder nicht).
   */
  function erzeuge({flaeche, banner, kacheln, tisch, beiModus = () => {}}) {
    let fenster = null, spieler = null, rahmen = null, zurueckZu = null, modus = false;

    function setzeModus(an) {
      modus = an;
      tisch()?.setzeErklaeren(an ? zeige : null);
      banner.classList.toggle("versteckt", !an);
      beiModus(an);
    }

    function schliesse() {
      spieler?.ende();
      fenster?.remove();
      rahmen?.remove();
      spieler = fenster = rahmen = null;
      zurueckZu?.focus({preventScroll: true});
      zurueckZu = null;
    }

    function starte() {
      schliesse();
      setzeModus(true);
    }

    function kachelBild(feld) {
      return `<svg class="stelltisch erklaerung-kachel" viewBox="0 0 54 34" aria-hidden="true">` +
        Kern.hintergrund(0, 0, Kern.feldKlasse(feld.farbe, feld.meta), null, null) + feld.meta.svg + `</svg>`;
    }

    function zeige(feld, taste, gruppe) {
      const t = Szenen.thema(feld, taste);
      setzeModus(false);
      schliesse();
      zurueckZu = document.activeElement;
      rahmen = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      for (const [k, v] of Object.entries({class: "hilfe-rahmen", x: 0.8, y: 0.8, width: 52.4, height: 32.4})) rahmen.setAttribute(k, v);
      gruppe.append(rahmen);

      fenster = document.createElement("div");
      fenster.className = "erklaerung";
      const name = feld.el && !String(feld.id).startsWith("@") && !t.titel.includes(" – ") ? ` ${feld.el.cfg.name || feld.id}` : "";
      fenster.innerHTML = `<section class="erklaerung-karte" role="dialog" aria-labelledby="erklaerung-titel" tabindex="-1">` +
        `<div class="dialog-kopf"><h2 id="erklaerung-titel">${esc(t.titel + name)}</h2><button type="button" class="nur-icon still" data-schliessen aria-label="Schließen">${Rahmen.icon("zu")}</button></div>` +
        `<div class="erklaerung-inhalt"><p>${esc(t.wozu)}</p>` +
        (t.szenen.length > 1 ? `<div class="wahl" role="group" aria-label="Beispiele">${t.szenen.map(s =>
          `<button type="button" data-szenenwahl="${esc(s)}">${esc(Szenen.SZENEN[s].titel)}</button>`).join("")}</div>` : "") +
        `<div data-szenenort>${t.szenen.length ? "" : kachelBild(feld)}</div></div>` +
        `<div class="erklaerung-fuss"><a class="knopf haupt" href="Hilfe.html#${esc(t.seite.replace("#", "/"))}">${Rahmen.icon("hilfe")}Mehr in der Hilfe</a>` +
        `<button type="button" data-weiter>${Rahmen.icon("frage")}Anderes Feld</button></div></section>`;
      flaeche.append(fenster);

      const spieleSzene = id => {
        spieler?.ende();
        const ort = fenster.querySelector("[data-szenenort]");
        ort.innerHTML = Szenen.html(id);
        spieler = Szenenspieler.erzeuge(ort.firstChild, kacheln);
        spieler.vonSelbst();
        fenster.querySelectorAll("[data-szenenwahl]").forEach(b => b.setAttribute("aria-pressed", b.dataset.szenenwahl === id));
      };
      if (t.szenen.length) spieleSzene(t.szenen[0]);
      fenster.addEventListener("click", ev => {
        const wahl = ev.target.closest("[data-szenenwahl]");
        if (wahl) return spieleSzene(wahl.dataset.szenenwahl);
        if (ev.target.closest("[data-weiter]")) return starte();
        if (ev.target === fenster || ev.target.closest("[data-schliessen]")) schliesse();
      });
      fenster.firstChild.focus({preventScroll: true});
    }

    // Vor dem Vollbild an der Reihe: Escape schließt zuerst das Fenster oder den Modus
    document.addEventListener("keydown", ev => {
      if (ev.key !== "Escape" || !(fenster || modus)) return;
      ev.stopPropagation();
      if (fenster) schliesse(); else setzeModus(false);
    });

    return {
      starte,
      umschalten: () => modus ? setzeModus(false) : starte(),
      /** Alles zu: neuer Spurplan oder ein anderer Modus. */
      beende() { schliesse(); if (modus) setzeModus(false); },
    };
  }

  return {erzeuge};
})();
