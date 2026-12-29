# gemeinsam – Grundlage für hub, fahrpult, betriebswerk

Verbindlich bleibt `../VERTRAG.md`. Tests im Hauptordner: `./test.sh`

## Beispiel (`probe/__main__.py`, Seiten in `probe/web/`)

```python
import argparse, logging
from pathlib import Path
from gemeinsam import web

p = argparse.ArgumentParser()
web.args_grund(p, "PROBE", 8099)                      # PROBE_HOST, PROBE_PORT, PROBE_DATEN
a = p.parse_args()
logging.basicConfig(level=logging.INFO)

app = web.App("probe", "Probe", statisch=Path(__file__).parent / "web")
zaehler = {"n": 0}
strom = web.Verteiler(lambda: ("stand", dict(zaehler)))

@app.route("POST", "/api/zaehlen")
def zaehlen(anfrage):
    schritt = anfrage.json().get("schritt", 1)
    if type(schritt) is not int:
        raise web.Fehler(400, "„schritt“ muss eine Zahl sein.")
    with strom.sperre:                                # ändern und senden unter derselben Sperre
        zaehler["n"] += schritt
        strom.senden("stand", dict(zaehler))
    return zaehler

app.route("GET", "/api/ereignisse")(lambda anfrage: strom)
web.starten(app, a.host, a.port)                      # kehrt nach SIGTERM/SIGINT zurück
```

```html
<!doctype html><html lang="de" data-modul="probe"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="stylesheet" href="/gemeinsam/suite.css"><script src="/gemeinsam/suite.js"></script>
<header class="kopf"><b class="kopf-marke">Probe</b><div class="kopf-rechts"><span class="lampe" id="l">Verbindung</span></div></header>
<main><h1 id="n">–</h1><button class="haupt" id="k">Zählen</button></main>
<script>
Suite.ereignisse("api/ereignisse", (typ, d) => n.textContent = d.n, an => l.dataset.st = an ? "ok" : "aus");
k.onclick = () => Suite.api("POST", "api/zaehlen", {schritt: 1}).catch(e => Suite.meldung(e.message, "fehler"));
</script>
```

## web.py

- Route gibt zurück: dict/list → JSON, `None` → 204, `Antwort(status, daten, kopf)`, `Datei(pfad, typ, name, inline)`
  (mit Range und ETag; HTML/SVG/XML/JS immer als Download), `Verteiler` → Ereignisstrom. `Fehler(status, text)` werfen.
- `ValueError` aus `lokformat` selbst fangen und als `Fehler(400, str(e))` werfen, sonst wird es 500.
- `anfrage.teile` (aus `<name>`), `.query` (str → str), `.kopf`, `.methode`, `.pfad`, `.absender`, `.laenge`;
  `.json(grenze=1 MiB)`; `.speichern(ziel, grenze)` → Bytes (Ordner von `ziel` muss bestehen).
- Jeder POST/PUT/DELETE braucht `Content-Type: application/json` oder `X-Suite: 1` (auch ohne Körper, auch mit curl).
- Liest eine Route den Körper nicht, wird die Verbindung nach der Antwort geschlossen: nichts Unnötiges senden.
- `Verteiler(anfang, sperre=None, platz=200, ping=15)`: `anfang()` läuft **unter `verteiler.sperre`**. Nimmt `anfang` eine
  eigene Sperre, unter der anderswo `senden` läuft, gibt es eine Verklemmung: `verteiler.sperre` (oder `sperre=…`) benutzen.
- Mehrere Module in einem Server: `app.einhaengen("stellwerk", modul_app)` / `app.aushaengen("stellwerk")` (auch im
  Betrieb). Das Modul sieht Pfade ohne Vorsatz; `/stellwerk` leitet auf `/stellwerk/`. `/gemeinsam/` liegt einmal an der Wurzel.
- `Mischstrom([(modul, verteiler), …])` als Rückgabe: ein Strom aus mehreren, jedes Ereignis trägt zusätzlich `"modul"`.
  Ein zu langsamer Empfänger wird wie beim Verteiler getrennt.
  Bei mehreren Quellen hält ein hängendes `anfang()` die anderen nicht auf; sein Anfangsstand folgt später.
- Muster mit `/*` am Ende nimmt alles darunter; `route(…, jeder_typ=True)` verlangt keinen Content-Type (Weiterleitungen,
  Datei-Uploads; der Körper ist dann selbst zu prüfen). Host und Origin werden trotzdem geprüft.
- Einbetten ist nur auf der eigenen Herkunft erlaubt (`frame-ancestors 'self'`).
- `App(modul, name, …, info=funktion)`: `funktion(anfrage)` beantwortet `GET /api/info` statt der Vorgabe.
- `Verteiler(…, form=funktion)`: `form(typ, daten) -> dict` bestimmt die Gestalt jeder Nachricht (ab Werk
  `{"typ", "daten"}`). Im gemeinsamen Strom kommt `"modul"` dazu.
- `web.medientyp(pfad)` → Content-Type samt charset; `app.gepackt(datei, marke)` → gzip-Bytes, je Marke einmal gepackt.
  Module benutzen keine Namen mit `_`.
- Für Tests: `server = web.erzeugen(app)` (Port 0), `server.serve_forever` in einem Thread.

## lokformat.py

- `pruefen`/`neu` liefern die normalisierte Form. `id`, `name` sind Pflicht; `dauer_s` nur bei `art: "zeit"`.
- `zusammenfuehren(basis|None, hier, dort)` → `(ergebnis, konflikte)`; `ergebnis` ist gültig und trägt „hier“.
  Schlüssel `name`, `adresse` (Werte `{"protokoll","adresse"}`), `mfx_uid`, `vmax`, `f3` (Funktion oder `None`),
  `f3.name`, `f3.symbol`, `f3.art` (Werte `{"art","dauer_s"}`), `f3.sichtbar`. `id` kommt von „hier“.
- `aufloesen(ergebnis, konflikte, {"adresse": "dort"})`; nicht Genanntes bleibt „hier“.

## ms2_import.py, ablage.py

- `aus_zip(bytes|Pfad|Datei)` / `aus_json(dict|bytes|str)` → `[{"konfig", "hinweise"}]`, sonst ValueError.
  Jede `konfig` bekommt eine neue `id`: Dubletten erkennt der Aufrufer über `can_id`/Name.
- `Datenbank(pfad, [SQL oder f(verbindung), …])`: `with db.transaktion() as v:`, `db.abfrage()`, `db.zeile()`
  (Zeilen sind `sqlite3.Row`). Migrationen nur anhängen. Blockierendes gehört nicht in eine Transaktion.
- `schreibe_atomar(pfad, bytes)`.

## suite.js / suite.css

- `Suite.api(methode, pfad, daten, {zeit, hub})` – Pfad ab Wurzel des Moduls (Vorsatz `/<id>/` aus `<html data-modul>`,
  wenn die Seite dort liegt; `{hub: true}` und `gemeinsam/…` ohne Vorsatz); Error mit `.status` (0 = keine Verbindung) und `.daten`.
- `Suite.hochladen(pfad, file, onFortschritt, {methode})`, `Suite.ereignisse(pfad, (typ, daten), verbunden, {name})` → `{schliessen()}`.
  `"api/ereignisse"` eines Moduls unter `/<id>/` läuft über den gemeinsamen Strom `/api/strom` (eingebettet: den des Hub-Fensters,
  sonst oder wenn das nicht geht: ein eigener). Dafür muss das Modul `Modul.strom` setzen. `{name: "hub"}` wählt die Quelle selbst.
- `Suite.stopp(knopf)` → Promise<bool>: der eine STOPP (über den Hub, 1,5 s, sonst stehender Alarm); `Suite.alarmZu()`,
  `Suite.alarmOffen()`. Kein Modul baut einen eigenen.
- Verborgene Seiten halten keinen Ereignisstrom; er kommt mit neuem Anfangsstand wieder.
- `Suite.meldung(text, "ok"|"warn"|"fehler")`, `Suite.fragen({titel, text, ja, gefahr})` → Promise<bool>.
- `Suite.el(tag, attrs, …kinder)`, `Suite.symbol(name)` → `<svg class="icon">`, `Suite.SYMBOLE`, `Suite.ZEICHEN`.
- `Suite.thema("hell"|"dunkel"|"auto")`, `Suite.eingebettet`, `Suite.bereit(modul)`, `Suite.oeffnen(modul, pfad, url)` (eingebettet: Nachricht an den Hub,
  Pfad relativ zum Modul wie `#/fahrzeug/<id>`; sonst Seitenwechsel).
- Klassen: `kopf kopf-marke kopf-rechts lampe[data-st=an|aus|ok]`, `button/.knopf` + `haupt gefahr still nur-icon`,
  `feld schalter` (input role=switch), `karte`, `liste > li > .eintrag > .eintrag-text`, `reiter`, `chip` (+`ok warn fehler akzent`),
  `dialog` / `dialog.blatt` + `dialog-kopf`, `knoepfe[.ende] leiste`, `hinweis`, `leer`, `tabellenrahmen > table.tabelle`, `sub`.
