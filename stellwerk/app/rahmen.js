/* Stellwerk – Rahmen aller Seiten: Thema, Verbindung zum Pi, kleine Meldungen, Menüs und Schubladen. */
"use strict";

const Rahmen = (() => {
  const amPi = location.protocol.startsWith("http");
  const THEMA = "stellwerk-thema";          // "hell", "dunkel" oder nichts = wie das Gerät
  const merke = {                            // Safari wirft im privaten Modus beim Schreiben
    lies(k) { try { return localStorage.getItem(k); } catch { return null; } },
    setze(k, w) { try { w == null ? localStorage.removeItem(k) : localStorage.setItem(k, w); } catch { /* dann eben nicht */ } },
  };

  let vomHub = null;                         // Thema, das der Hub nur für diese Anzeige vorgibt (nicht gespeichert)
  function thema(neu) {
    if (neu !== undefined) { merke.setze(THEMA, neu || null); vomHub = null; }
    const gespeichert = merke.lies(THEMA) || "", t = vomHub ?? gespeichert;
    if (t) document.documentElement.dataset.thema = t; else delete document.documentElement.dataset.thema;
    return gespeichert;
  }
  thema();

  // Eingebettet im Hub: dessen Thema übernehmen und melden, dass die Seite da ist
  if (window.parent !== window) {
    window.addEventListener("message", ev => {
      const d = ev.data;
      if (d?.suite !== 1 || d.typ !== "thema" || !["hell", "dunkel", "auto"].includes(d.thema)) return;
      if (ev.origin !== location.origin) return;
      vomHub = d.thema === "auto" ? "" : d.thema;
      thema();
    });
    // Der Gleisplaner ist ein eigenes Modul: den zeigt der Hub
    document.addEventListener("click", ev => {
      if (!ev.target.closest?.("a[data-gleisplaner]")) return;
      ev.preventDefault();
      window.parent.postMessage({suite: 1, typ: "oeffnen", modul: "gleisplan", pfad: ""}, location.origin);
    }, true);
    window.addEventListener("load", () => window.parent.postMessage({suite: 1, typ: "bereit", modul: "stellwerk"}, "*"), {once: true});
  }

  // Verweise auf den Planer (data-gleisplaner) zeigen sich nur, wenn die Suite das Modul Gleisplan hat
  if (amPi && typeof fetch === "function") window.addEventListener("load", () => fetch("api/info", {cache: "no-store"}).then(a => a.ok ? a.json() : null)
    .then(i => document.documentElement.classList.toggle("mit-gleisplaner", !!i?.gleisplaner)).catch(() => {}), {once: true});

  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;

  /** Anfrage an den Pi: JSON hinein und heraus; wirft Error mit der Meldung des Servers. */
  async function api(pfad, {methode, daten, roh} = {}) {
    let a;
    try {
      a = await fetch("api/" + pfad, {method: methode || (daten === undefined ? "GET" : "POST"), cache: "no-store",
        // X-Suite: ohne ihn nimmt der Hub keine Änderung ohne JSON-Körper an
        headers: daten === undefined ? {"X-Suite": "1"} : {"Content-Type": "application/json"}, body: daten === undefined ? undefined : JSON.stringify(daten)});
    } catch { throw Object.assign(new Error("Der Pi antwortet nicht."), {status: 0}); }
    if (roh) return a;
    const j = await a.json().catch(() => null);
    if (!a.ok) throw Object.assign(new Error(j?.fehler || `Fehler ${a.status}`), {status: a.status});
    return j;
  }

  // ---------------------------------------------------------------- STOPP
  // Direkt an den Hub (nicht über den Tisch oder den Node-Prozess); gelungen erst, wenn der Bus bestätigt hat.
  const STOPP_ZEIT = 1500;
  let stoppNr = 0, alarm = null, alarmGrund = null, hupe = 0, audio = null;

  function piep() {
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      audio.resume?.();
      if (!alarm?.open) return;
      const o = audio.createOscillator();
      o.type = "square";
      o.frequency.value = 880;
      o.connect(audio.destination);
      o.start();
      o.stop(audio.currentTime + 0.4);
    } catch { /* ohne Ton bleibt das rote Fenster */ }
  }

  function alarmZu() {
    clearInterval(hupe);
    hupe = 0;
    if (alarm?.open) alarm.close();
  }

  function alarmiere(grund) {
    if (!alarm) {
      const neu = (art, text, klick) => {
        const e = document.createElement(art);
        e.textContent = text;
        if (klick) { e.type = "button"; e.onclick = klick; }
        return e;
      };
      alarm = document.createElement("dialog");
      alarm.className = "stopp-alarm";
      alarm.setAttribute("role", "alertdialog");
      alarm.addEventListener("cancel", ev => ev.preventDefault());      // Esc räumt ihn nicht weg
      alarmGrund = neu("p", "");
      alarm.append(neu("h2", "STOPP nicht bestätigt – Netzteil ziehen"), alarmGrund, neu("button", "Nochmal STOPP", () => stopp()),
                   neu("button", "Schließen", alarmZu));
      document.body.append(alarm);
    }
    alarmGrund.textContent = grund;
    if (!alarm.open) alarm.showModal();
    piep();
    hupe ||= setInterval(piep, 1000);
  }

  /** true: die Anlage hat „Gleisspannung aus“ bestätigt. Sonst bleibt der Alarm stehen. */
  async function stopp() {
    const nr = ++stoppNr, ab = new AbortController(), uhr = setTimeout(() => ab.abort(), STOPP_ZEIT);
    piep();                                          // der Ton muss noch im Tipp freigeschaltet werden
    let grund = "";
    try {
      const a = await fetch("../api/gleisspannung", {method: "POST", cache: "no-store", signal: ab.signal,
        headers: {"Content-Type": "application/json"}, body: JSON.stringify({ein: false})});
      if (!a.ok) grund = (await a.json().catch(() => null))?.fehler || `Fehler ${a.status}`;
    } catch { grund = "Der Hub antwortet nicht."; }
    clearTimeout(uhr);
    if (nr !== stoppNr) return !grund;               // ein neuerer Versuch entscheidet
    if (grund) alarmiere(grund.replace(/^STOPP nicht bestätigt – Netzteil ziehen\.?\s*/, ""));
    else { alarmZu(); melde("STOPP bestätigt: Gleisspannung aus."); }
    return !grund;
  }

  let zettel, zettelUhr;
  /** Kurze Meldung unten; aktion = {text, tun} bietet einen Knopf an (z. B. Rückgängig). */
  function melde(text, {art = "", aktion = null, dauer = aktion || art === "fehler" ? 7000 : 3200} = {}) {
    zettel?.remove();
    clearTimeout(zettelUhr);
    zettel = document.createElement("div");
    zettel.className = "zettel " + art;
    zettel.setAttribute("role", art === "fehler" ? "alert" : "status");
    zettel.append(text);
    if (aktion) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = aktion.text;
      b.onclick = () => { zettel.remove(); aktion.tun(); };
      zettel.append(b);
    }
    document.body.append(zettel);
    zettelUhr = setTimeout(() => zettel.remove(), dauer);
  }

  /** Menüs mit popover-Attribut unter ihren Knopf setzen (Safari kennt anchor positioning erst ab 26). */
  function setzeMenue(menue) {
    const knopf = document.querySelector(`[popovertarget="${menue.id}"]`);
    if (!knopf) return;
    const k = knopf.getBoundingClientRect(), m = menue.getBoundingClientRect();
    const x = Math.max(8, Math.min(k.right - m.width, innerWidth - m.width - 8));
    const y = k.bottom + 6 + m.height > innerHeight && k.top > m.height ? k.top - m.height - 6 : k.bottom + 6;
    Object.assign(menue.style, {left: x + "px", top: y + "px", maxHeight: innerHeight - y - 8 + "px", overflow: "auto"});
  }

  document.addEventListener("DOMContentLoaded", () => {
    const seite = document.body.dataset.seite;
    document.querySelector(`.kopf nav a[data-seite="${seite}"]`)?.setAttribute("aria-current", "page");
    if (!amPi) document.querySelectorAll("[data-nur-pi],.kopf nav a[data-seite=gleisplan]").forEach(e => e.classList.add("versteckt"));
    const knopf = document.getElementById("kopf-stop");      // allein, ohne Leiste des Hubs
    if (knopf) knopf.onclick = () => stopp();
    document.querySelectorAll(".menue[popover]").forEach(m => {
      m.addEventListener("toggle", ev => ev.newState === "open" && setzeMenue(m));
      m.addEventListener("click", ev => ev.target.closest("button,a,[data-schliesst]") && !ev.target.closest("[data-bleibt]") && m.hidePopover());
    });
    // Schubladen und Dialoge: Tippen daneben und [data-zu] schließen
    document.querySelectorAll("dialog").forEach(d => d.addEventListener("click", ev => {
      if (ev.target.closest("[data-zu]") || (ev.target === d && d.classList.contains("schublade"))) d.close();
    }));
  });

  /** Texteingabe als Dialog (Name, Kommentar); löst mit dem Text auf oder mit null bei Abbrechen. */
  function eingabe({titel, text = "", wert = "", ja = "OK", mehrzeilig = false, platzhalter = "", leerErlaubt = false}) {
    const d = document.createElement("dialog");
    d.className = "eingabe-dialog";
    const feld = mehrzeilig ? `<textarea rows="3" maxlength="500"></textarea>` : `<input type="text" maxlength="120" autocomplete="off">`;
    d.innerHTML = `<form method="dialog"><h2></h2>${text ? `<p class="sub"></p>` : ""}<label class="eingabe-feld">${feld}</label>` +
      `<div class="knoepfe" style="justify-content:flex-end;margin-top:16px"><button type="button" value="nein">Abbrechen</button>` +
      `<button type="submit" class="haupt" value="ja"></button></div></form>`;
    d.querySelector("h2").textContent = titel;
    if (text) d.querySelector("p").textContent = text;
    const f = d.querySelector("input,textarea"), knopf = d.querySelector("[value=ja]");
    f.value = wert; f.placeholder = platzhalter; knopf.textContent = ja;
    const pruefe = () => { knopf.disabled = !leerErlaubt && !f.value.trim(); };
    f.addEventListener("input", pruefe);
    pruefe();
    document.body.append(d);
    d.showModal();
    f.focus();
    if (!mehrzeilig) f.select();
    return new Promise(fertig => {
      let ergebnis = null;
      d.querySelector("[value=nein]").onclick = () => d.close();
      d.querySelector("form").onsubmit = ev => { ev.preventDefault(); if (knopf.disabled) return; ergebnis = f.value.trim(); d.close(); };
      if (mehrzeilig) f.addEventListener("keydown", ev => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) d.querySelector("form").requestSubmit(); });
      d.onclose = () => { d.remove(); fertig(ergebnis); };
    });
  }

  return {amPi, merke, thema, icon, api, melde, eingabe, stopp};
})();
