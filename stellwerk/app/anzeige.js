/* Stellwerk – gemeinsame Hilfen der Seiten: Ereignisstrom vom Pi, kleine JSON-Abfragen, Zeitangaben und
 * Gesten (Zoomen, Schieben mit Schwung) für ein SVG in einem scrollbaren Rahmen. */
"use strict";

const Anzeige = (() => {
  /** JSON vom Pi oder null (nicht erreichbar, 404, kein JSON). */
  async function holeJson(pfad, optionen) {
    try {
      const a = await fetch(pfad, {cache: "no-store", ...optionen});
      return a.ok ? await a.json() : null;
    } catch { return null; }
  }

  /** Ereignisstrom api/ereignisse; EventSource verbindet selbst neu. Gibt eine Funktion zum Beenden zurück.
   *  Ein verborgener Tab schließt ihn (Browser erlauben nur etwa 6 Verbindungen, sonst wartet STOPP) und öffnet ihn
   *  sichtbar wieder: Die erste Meldung bringt den Stand, beiRueckkehr() holt, was sie nicht enthält.
   *  offenBleiben() → true: nie schließen (der Tab rechnet selbst das Stellwerk und braucht die Gleismelder). */
  function strom(beiEreignis, beiTrennung = () => {}, beiRueckkehr = () => {}, offenBleiben = () => false) {
    if (typeof EventSource === "undefined" || !location.protocol.startsWith("http")) return () => {};
    let s = null;
    function auf() {
      s = new EventSource("api/ereignisse");
      s.onmessage = ev => { try { beiEreignis(JSON.parse(ev.data)); } catch { /* halbe Nachricht */ } };
      s.onerror = () => beiTrennung();                   // close() löst ihn nicht aus: kein falsches „getrennt“
    }
    function sichtbar() {
      if (document.hidden && !offenBleiben()) { s?.close(); s = null; }
      else if (!s) { auf(); beiRueckkehr(); }
    }
    document.addEventListener("visibilitychange", sichtbar);
    if (!document.hidden || offenBleiben()) auf();
    return () => { document.removeEventListener("visibilitychange", sichtbar); s?.close(); s = null; };
  }

  /** „vor 5 Min.“ aus Sekunden seit 1970. */
  function vor(sekunden) {
    const d = Math.max(0, Date.now() / 1000 - sekunden);
    if (d < 45) return "gerade eben";
    if (d < 3600) return `vor ${Math.round(d / 60)} Min.`;
    if (d < 86400) return `vor ${Math.round(d / 3600)} Std.`;
    const t = Math.round(d / 86400);
    return t === 1 ? "gestern" : `vor ${t} Tagen`;
  }

  /**
   * Gesten wie bei einer Karte auf einem SVG in einem Scroll-Rahmen: ein Finger schiebt (mit Schwung), zwei Finger
   * zoomen, Doppeltipp neben eine Taste vergrößert, Strg + Mausrad (Trackpad-Zoom) auch. Ein Tipp (unter 8 px,
   * mit dem Finger unter 12 px Bewegung) kommt unverändert als Klick an; wer geschoben hat, löst keinen aus.
   * Das SVG braucht ein viewBox; seine Breite setzt diese Funktion (einpassen × Zoom).
   * Optionen: abstand (px Rand ums Bild, null = Rand aus dem CSS), min/max (Zoom), tippOk(ev) → false: dort kein
   * Doppeltipp-Zoom, anfang (Zoom zu Beginn), breite(zoom) → px statt „einpassen × Zoom“, beiZoom(zoom).
   */
  function gesten(rahmen, svg, {abstand = 14, min = 0.6, max = 8, tippOk = () => true, anfang = 1, breite = null, beiZoom = () => {}} = {}) {
    const zeiger = new Map();
    let zoom = Math.min(max, Math.max(min, anfang)), gezogen = false, start = null, letzt = null, schwung = 0, tipp = null;
    rahmen.style.touchAction = "none";
    if (abstand !== null) rahmen.style.padding = abstand + "px";

    function passeAn() {
      const vb = svg.viewBox.baseVal;
      if (!vb || !vb.width) return;
      if (breite) { svg.style.width = `${Math.round(breite(zoom))}px`; return; }
      const frei = {b: rahmen.clientWidth - 2 * abstand, h: rahmen.clientHeight - 2 * abstand};
      const mass = Math.min(frei.b / vb.width, frei.h / vb.height) * zoom;
      svg.style.width = Math.max(120, Math.round(vb.width * mass)) + "px";
    }

    function zoomUm(faktor, cx, cy) {
      const neu = Math.min(max, Math.max(min, zoom * faktor));
      if (neu === zoom) return;
      const vorher = svg.getBoundingClientRect();
      zoom = neu;
      passeAn();
      beiZoom(zoom);
      const nachher = svg.getBoundingClientRect(), k = nachher.width / vorher.width;
      cx ??= rahmen.getBoundingClientRect().left + rahmen.clientWidth / 2;
      cy ??= rahmen.getBoundingClientRect().top + rahmen.clientHeight / 2;
      rahmen.scrollLeft += nachher.left + (cx - vorher.left) * k - cx;
      rahmen.scrollTop += nachher.top + (cy - vorher.top) * k - cy;
    }

    const haltSchwung = () => { cancelAnimationFrame(schwung); schwung = 0; };
    function schwinge(vx, vy) {
      let t0 = performance.now();
      const schritt = t => {
        const dt = t - t0;
        t0 = t;
        rahmen.scrollLeft -= vx * dt;
        rahmen.scrollTop -= vy * dt;
        vx *= Math.pow(0.994, dt);
        vy *= Math.pow(0.994, dt);
        schwung = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(schritt) : 0;
      };
      schwung = requestAnimationFrame(schritt);
    }

    rahmen.addEventListener("pointerdown", ev => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      haltSchwung();
      zeiger.set(ev.pointerId, {x: ev.clientX, y: ev.clientY});
      if (zeiger.size === 1) {
        gezogen = false;
        start = {x: ev.clientX, y: ev.clientY};
        letzt = {...start, t: performance.now(), vx: 0, vy: 0};
      } else gezogen = true;                       // zwei Finger sind nie ein Tastendruck
    });

    rahmen.addEventListener("pointermove", ev => {
      const alt = zeiger.get(ev.pointerId);
      if (!alt) return;
      if (zeiger.size === 1) {
        if (!gezogen && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < (ev.pointerType === "touch" ? 12 : 8)) return;   // noch ein Tipp
        if (!gezogen) { gezogen = true; rahmen.setPointerCapture?.(ev.pointerId); }
        const dx = ev.clientX - alt.x, dy = ev.clientY - alt.y, t = performance.now();
        rahmen.scrollLeft -= dx;
        rahmen.scrollTop -= dy;
        const dt = Math.max(1, t - letzt.t);
        letzt = {x: ev.clientX, y: ev.clientY, t, vx: 0.6 * letzt.vx + 0.4 * dx / dt, vy: 0.6 * letzt.vy + 0.4 * dy / dt};
        zeiger.set(ev.pointerId, {x: ev.clientX, y: ev.clientY});
        return;
      }
      const [a, b] = [...zeiger.values()];
      const vorher = {d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2};
      zeiger.set(ev.pointerId, {x: ev.clientX, y: ev.clientY});
      const [c, d] = [...zeiger.values()];
      const nachher = {d: Math.hypot(c.x - d.x, c.y - d.y), x: (c.x + d.x) / 2, y: (c.y + d.y) / 2};
      rahmen.scrollLeft -= nachher.x - vorher.x;
      rahmen.scrollTop -= nachher.y - vorher.y;
      if (vorher.d > 10) zoomUm(nachher.d / vorher.d, nachher.x, nachher.y);
    });

    function loslassen(ev) {
      if (!zeiger.delete(ev.pointerId)) return;
      if (zeiger.size === 1) {                     // vom Zoomen zurück zum Schieben, ohne Sprung
        const [p] = zeiger.values();
        start = {...p};
        letzt = {...p, t: performance.now(), vx: 0, vy: 0};
        return;
      }
      if (zeiger.size) return;
      if (gezogen && ev.type === "pointerup" && performance.now() - letzt.t < 80) schwinge(letzt.vx, letzt.vy);
      if (!gezogen && ev.type === "pointerup" && ev.pointerType !== "mouse" && !ev.target.closest?.(".taste") && tippOk(ev)) {
        const jetzt = {x: ev.clientX, y: ev.clientY, t: performance.now()};
        if (tipp && jetzt.t - tipp.t < 320 && Math.hypot(jetzt.x - tipp.x, jetzt.y - tipp.y) < 30) {
          zoomUm(1.8, jetzt.x, jetzt.y);
          tipp = null;
        } else tipp = jetzt;
      }
    }
    rahmen.addEventListener("pointerup", loslassen);
    rahmen.addEventListener("pointercancel", loslassen);
    rahmen.addEventListener("click", ev => {        // nach dem Schieben kommt kein Tastendruck an
      if (!gezogen) return;
      ev.stopPropagation();
      ev.preventDefault();
      gezogen = false;
    }, true);
    rahmen.addEventListener("wheel", ev => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      zoomUm(Math.exp(-ev.deltaY * 0.01), ev.clientX, ev.clientY);
    }, {passive: false});
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(passeAn).observe(rahmen);

    return {
      passeAn,
      groesser: () => zoomUm(1.3),
      kleiner: () => zoomUm(1 / 1.3),
      einpassen() { zoom = 1; passeAn(); beiZoom(zoom); rahmen.scrollLeft = rahmen.scrollTop = 0; },
      get zoom() { return zoom; },
    };
  }

  const LEISTEN_ZOOM = "stellwerk-leistenzoom";
  /**
   * Gruppentastenleiste über dem Plan (Aufbau siehe tisch.css): eigener Zoom mit zwei Fingern oder − / +,
   * jedes Gerät merkt sich seine Größe. felder() → Breite der Leiste in Feldern (0 = keine Gruppentasten).
   */
  function tastenleiste(zeile, felder) {
    const rahmen = zeile.querySelector(".leisten-rahmen"), svg = rahmen.querySelector("svg");
    let anfang = 1;
    try { anfang = parseFloat(localStorage.getItem(LEISTEN_ZOOM)) || 1; } catch { /* privater Modus */ }
    /** Ohne Zoom 1,8- bis 2,6-mal so groß wie gedruckt; was nicht passt, wird geschoben. */
    function breite(zoom) {
      const natur = felder() * 54;
      if (!natur) return 0;
      const b = Math.max(natur * 1.8, Math.min(rahmen.clientWidth - 20, natur * 2.6)) * zoom;
      rahmen.style.maxHeight = `min(45dvh, ${Math.round(1.2 * 34 * b / natur) + 12}px)`;   // 1,2 Reihen, dann schieben
      return b;
    }
    const g = gesten(rahmen, svg, {abstand: null, min: 0.6, max: 3, anfang, breite, tippOk: () => false,
      beiZoom: z => { try { localStorage.setItem(LEISTEN_ZOOM, z.toFixed(2)); } catch { /* dann eben nicht gemerkt */ } }});
    zeile.querySelector('[data-zoom="groesser"]').onclick = () => g.groesser();
    zeile.querySelector('[data-zoom="kleiner"]').onclick = () => g.kleiner();
    return {
      svg,
      zeige(an) {
        zeile.classList.toggle("fest", !!an);
        if (an) g.passeAn();
      },
    };
  }

  return {holeJson, strom, vor, gesten, tastenleiste};
})();
