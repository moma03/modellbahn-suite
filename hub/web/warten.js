/* Warteseite, solange ein Modul lädt: fragt nach und lädt neu, sobald es läuft. STOPP geht schon. */
"use strict";
(() => {
const id = document.body.dataset.warten, lage = document.getElementById("lage"), knopf = document.getElementById("stopp");
knopf.addEventListener("pointerdown", e => { if (!e.button) { e.preventDefault(); Suite.stopp(knopf); } });
knopf.addEventListener("click", e => { if (e.detail === 0) Suite.stopp(knopf); });
async function nachsehen() {
  try {
    const m = (await Suite.api("GET", "api/stand", undefined, {hub: true, zeit: 4000})).module.find(x => x.id === id);
    if (!Suite.alarmOffen()) {                       // ein STOPP-Alarm bleibt stehen
      if (m?.status === "laeuft") return location.reload();
      if (!m || !["startet", "haengt"].includes(m.status)) return location.replace("/hub/#einstellungen");
    }
    lage.textContent = m?.status === "haengt" ? "Das Modul hängt beim Start. " + m.fehler : "Die Seite öffnet sich von selbst.";
  } catch { lage.textContent = "Der Hub antwortet nicht."; }
  setTimeout(nachsehen, 1500);
}
nachsehen();
})();
