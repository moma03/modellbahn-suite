# Vertrag der Modellbahn-Suite

Was Hub, Bahn-Dienst und Module einander zusagen. Wer etwas ändert, hält sich daran oder ändert zuerst diese Datei.

## Aufbau

```
Browser ──HTTP──▶ hub (:8080) ── lädt ──▶ Module: stellwerk · fahrpult · betriebswerk · gleisplan · ms2
                   │  Lokliste, Sicherung, geteilter Bildschirm
                   └──Bahn-Protokoll (:7171)──▶ hub.can ──▶ Gleisbox/CS (CAN) · Z21 · DCC-EX
                                                  ▲
                                                  └── hub.melder ◀── Bluetooth (Gleismelder)
```

1. **Module laufen im Hub, nicht allein.** Ein Webserver, eine Adresse, ein Aussehen. Welche Module dabei sind, entscheidet, was installiert und eingeschaltet ist.
2. **Nur ein Modul eingeschaltet?** Dann zeigt der Hub keine eigene Oberfläche, und das Modul sieht aus wie eine eigenständige App.
3. **Nur der Bahn-Dienst spricht mit der Anlage.** Er ist ein eigener Prozess, damit Fahren und STOPP einen Neustart der Webseite überstehen. Module schicken Befehle und kennen weder CAN-Rahmen noch die Art der Zentrale.
4. **Nichts doppelt.** Eine Lokliste, ein Webserver, eine Gestaltung, eine Sicherung.
5. Ein Fehler in einem Modul darf den Hub und die anderen Module nicht mitreißen.
6. Nur Python-Standardbibliothek (≥ 3.11) und HTML/CSS/JS ohne Fremdbibliotheken. Zur Laufzeit nichts aus dem Internet. Nur `http://`, also kein `crypto.randomUUID`, kein Clipboard, kein Service Worker.
7. Oberfläche und Namen im Code deutsch (Ausnahme: der Gleisplaner in `gleisplan/planer`, TypeScript und Englisch). iPad und Telefon zuerst: Tippflächen ≥ 44 px, kein Hover nötig, Zustand nie nur über Farbe.
8. **Unbekanntes heißt unbekannt.** Nie einen Zustand der Anlage raten.

## Module

| id | Paket | liegt in | Aufgabe |
|---|---|---|---|
| `stellwerk` | `stellwerk` | `stellwerk/dienst` | Stelltisch, Editor, Gleisplan |
| `fahrpult` | `fahrpult` | `./` | Loks fahren |
| `betriebswerk` | `betriebswerk` | `./` | Fahrzeugakten: PDF, Decoder, Ersatzteile, Wartung, Umbauten |
| `gleisplan` | `gleisplan` | `./` | Gleise planen (OpenModelRailwayPlanner), Pläne einlesen |
| `ms2` | `ms2suite` | `ms2` | MS2 sichern und aktualisieren |

- Die Schnittstelle steht in `gemeinsam/modul.py` (`Modul`, `Seite`, `Kontext`). Jedes Paket hat eine `modul.py` mit `def modul(kontext) -> Modul`.
- **Installiert** ist ein Modul, wenn sein Paket gefunden wird (`HUB_MODULPFADE`, ab Werk die Orte oben). **Eingeschaltet** ist es, wenn es in den Hub-Einstellungen nicht abgeschaltet wurde. `HUB_MODULE=stellwerk,fahrpult` legt die Auswahl fest vor.
- Meldet ein Modul über `beschaeftigt()` einen Grund, lehnt der Hub Neustart, Abschalten und Wiederherstellen mit diesem Satz ab (409).
- Module importieren einander nicht. Sie dürfen `gemeinsam` benutzen und bekommen alles andere über `Kontext`.

### Adressen

- Jedes Modul hängt unter `/<id>/`. Seine `App` kennt den Vorsatz nicht: Die Route `/api/x` ist von außen `/<id>/api/x`. Seiten benutzen relative Adressen oder `Suite.api("/api/x")`, das den Vorsatz ergänzt.
- `/gemeinsam/…` sind die gemeinsamen Dateien, `/hub/` die Oberfläche des Hubs, `/api/…` gehört dem Hub.
- `/` leitet weiter: genau ein Modul eingeschaltet → `/<id>/`, sonst `/hub/`. `HUB_OBERFLAECHE=auto|hub|einzeln` ändert das. `/hub/` bleibt immer erreichbar, dort stehen die Einstellungen.
- **Laden:** Hub-Oberfläche und STOPP stehen zuerst. Jedes Modul lädt in einem eigenen Thread (`status` `startet`, nach 20 s `haengt`; lädt es später doch, läuft es). Bis dahin zeigt `/<id>/` eine Warteseite mit STOPP, die sich selbst weiterleitet; `/<id>/api/…` antwortet 503. Die Weiterleitung von `/` gilt schon während des Ladens.
- Alte Lesezeichen (`/Stelltisch.html` …) leiten auf `/stellwerk/…` weiter. `/netz` und `/api/netz/*` reicht der Hub an den Netzwerkdienst des Pi weiter.

### Eingebettet oder allein

Ein Modul ist eingebettet, wenn `window.parent !== window`. Dann blendet es Kopfleiste und eigenen STOPP aus. Allein zeigt es beides und einen kleinen Weg zu den Hub-Einstellungen.

### Ereignisse

Browser erlauben nur etwa 6 Verbindungen zu einer Adresse. Darum gibt es **einen** Strom für alle Spalten: `GET /api/strom?von=fahrpult,betriebswerk` liefert die Ereignisse der `strom`-Verteiler, jedes mit `"modul"`. `Suite.ereignisse` benutzt eingebettet den Strom des Hub-Fensters. Das Stellwerk behält seinen eigenen.

Ist die Seite verborgen (`visibilitychange`), schließt `Suite.ereignisse` die Verbindung und baut sie beim Zurückkommen neu auf; der Anfangsstand bringt alles auf Stand. Ob ein Gerät noch da ist, entscheidet allein `POST /fahrpult/api/da`, nicht der Strom. Im gemischten Strom hält ein hängendes `anfang()` die anderen Quellen nicht auf.

### STOPP

Jede Oberfläche ruft `Suite.stopp(knopf)`: `POST /api/gleisspannung {"ein": false}`, höchstens 1,5 s. Ohne Bestätigung bleibt ein lauter Alarm „STOPP nicht bestätigt – Netzteil ziehen“ mit „Nochmal STOPP“ stehen; eingebettet zeigt ihn das Hub-Fenster.

### Reihenfolge der Fahrbefehle

`…/api/loks/<id>/tempo|richtung|halt` und `/fahrpult/api/halt` nehmen `"geraet"` und eine je Gerät steigende `"folge"` an. Ein Tempo, das älter ist als schon gesendetes Tempo, HALT oder Richtungswechsel, wird verworfen (204), ebenso ein überholter Richtungswechsel; HALT gilt immer.

## Schutz (alles in `gemeinsam/web.py`)

- **Alle** Aufrufe: `Host` muss eine IP, ein Name ohne Punkt (`localhost`) oder ein Name aus dem Heimnetz sein (`*.local`, `*.fritz.box`, `*.lan` …, `HEIMNETZ` in `web.py`).
- Schreibende Aufrufe: Ist `Origin` gesetzt, muss dessen Hostname gleich dem von `Host` sein. JSON verlangt `Content-Type: application/json`, Uploads den Kopf `X-Suite: 1`.
- `Content-Security-Policy: frame-ancestors 'self'`, `X-Content-Type-Options: nosniff`.
- Fehler: passender Status und `{"fehler": "Satz auf Deutsch"}`. Keine Anmeldung, nur fürs eigene Netz.

## Lokkonfiguration (`modellbahn-lok/1`)

So steht jedes Fahrzeug in der gemeinsamen Lokliste:

```json
{
  "format": "modellbahn-lok/1",
  "id": "32 Hex-Zeichen (uuid4)",
  "name": "BR 218 217-8",
  "protokoll": "mm | dcc | mfx",
  "adresse": 24,
  "mfx_uid": null,
  "vmax": 140,
  "funktionen": [
    {"nr": 0, "name": "Stirnbeleuchtung", "symbol": "licht", "art": "dauer", "dauer_s": null, "sichtbar": true}
  ]
}
```

- `adresse`: mm 1–255, dcc 1–10239, mfx = SID 1–16383 oder `null` (noch nicht bekannt, dann nicht fahrbar). `protokoll` darf `null` sein (Akte ohne Decoder).
- `mfx_uid`: 8 Hex-Zeichen klein oder `null`. `vmax`: km/h für die Anzeige oder `null`.
- `funktionen`: nach `nr` (0–31) sortiert, jede Nummer höchstens einmal. `art`: `dauer` (an/aus), `moment` (an, solange gedrückt), `zeit` (geht nach `dauer_s` aus).
- `symbol`: einer aus `licht, fernlicht, innenlicht, fuehrerstand, motor, pfeife, horn, glocke, ansage, kupplung, bremse, rauch, pumpe, tuer, pantograf, rangiergang, stumm, sound, funktion`.
- **Stand** einer Konfiguration: SHA-256 (hex) über das normalisierte JSON (`sort_keys`, ohne Leerzeichen, UTF-8).

## Die Lokliste (`hub/loks.py`)

Es gibt sie **einmal**, im Hub. Fahrpult und Betriebswerk lesen und schreiben dieselben Einträge, ein Abgleich ist nicht nötig. Auch Wagen ohne Decoder stehen darin (`protokoll: null`), das Fahrpult zeigt nur Fahrzeuge mit Protokoll.

`Loks` (SQLite in `daten/hub/`), fadensicher:

- `alle(papierkorb=False) -> [Eintrag]`, `lies(id) -> Eintrag | None`. Eintrag: `{"konfig", "stand", "bild": sha|None, "laufzeit_s": int, "geloescht": bool, "geaendert": iso}`
- `schreibe(konfig, basis) -> Eintrag`: nur wenn der jetzige Stand = `basis` ist (`None` = neu), sonst `Veraltet` mit dem jetzigen Eintrag (HTTP 409). So überschreibt kein Gerät unbemerkt ein anderes.
- `loesche(id)` legt in den Papierkorb, `hole_zurueck(id)`, `endgueltig(id)`.
- `bild_setzen(id, datei, typ)`, `bild(id) -> Pfad | None`, `laufzeit_dazu(id, sekunden)`, `laufzeit_start(id, sekunden)`. `laufzeit_s` = von Hand eingetragener Anfangswert + gezählte Sekunden; `laufzeit_start_s` im Eintrag ist `None`, solange niemand einen Anfangswert eingetragen hat (dann ist die Gesamtzeit unbekannt).
- `schreibe` auf einen Eintrag im Papierkorb wirft `Veraltet`, `endgueltig` geht nur aus dem Papierkorb, eine unbekannte `id` wirft `KeyError`. Beobachter laufen im schreibenden Faden, außerhalb von Sperre und Transaktion.
- `beobachten(funktion) -> abmelden()`: `{"typ": "lok-eintrag", "id", "eintrag": … | None}` nach jeder Änderung.

Das Betriebswerk hängt seine Akte an dieselbe `id`. Eine Lok ohne Akte hat dort einfach eine leere. Fahrzustand (Tempo, Richtung, Funktionen) steht nie in der Lokliste.

## Bahn-Dienst (`hub/can/`, eigener Prozess)

Start: `python3 -m hub.can`. Er hat keine Webseite und läuft weiter, wenn der Hub neu startet oder abstürzt.

- Busse: `can:can0` (Gleisbox), `udp:<IP>` (CS2/CS3), `sim`. Einstellung `--bus` / `BAHN_BUS`, dazu `BAHN_NUR_LESEN`, `BAHN_GLEISBOX_STARTEN`, `BAHN_PORT`.
- Eine **Sendesperre** lässt nur durch: System Stop/Go/Halt/Lok-Nothalt (0x00, Unterbefehle 0–3), Tempo (0x04), Richtung (0x05), Funktion (0x06), deren Abfragen und Zubehör (0x0B). Nie Discovery, Bind, Verify oder Neuanmeldezähler.
- Ausnahme nur mit `--gleisbox-starten` (Anlage ohne MS2/CS): einmal `0x1B` Start und `0x00/08` Gleisprotokoll.
- Beim Start wird nichts gesendet. `--nur-lesen` sperrt jedes Senden, auch STOPP, und die Oberfläche sagt das deutlich.
- Getrennte Warteschlangen: STOPP und Nothalt zuerst, dann Loks (je Lok zählt nur das neueste Tempo), Zubehör nacheinander mit Schaltzeit. Eine laufende Fahrstraße bremst das Fahren nicht.
- „Fahrt frei“ schickt erst Halt an alle und jeder bekannten Lok mit Tempo > 0 eine 0, damit nichts von selbst losfährt. Ist der Strom schon an, hält es niemanden an.

### Zentralen

Welche Anlage angeschlossen ist, steht in **einem** Wert: `BAHN_BUS`. Jede Art ist ein Treiber hinter derselben Schnittstelle; Module merken davon nichts.

| `BAHN_BUS` | Anlage |
|---|---|
| `can:can0` | Märklin Gleisbox über CAN |
| `udp:<IP>` | Märklin CS2/CS3 im Netz (dieselben CAN-Rahmen) |
| `z21:<IP>[:21105]` | Roco/Fleischmann Z21 und kompatible, mit RailCom |
| `dccex:<IP>[:2560]`, `dccex:/dev/ttyUSB0` | DCC-EX über Netz oder USB |
| `sim`, `sim:z21`, `sim:dccex` | ohne Hardware; die letzten beiden sprechen das echte Protokoll mit einer nachgebauten Zentrale |

- Der Treiber besorgt Kodierung, Anmeldung, Lebenszeichen, Impulsdauer und Adressversatz. Warteschlangen, STOPP-Vorrang, Zustand, Fristen und Nur-Lesen gibt es **einmal** für alle.
- **Was die Zentrale kann**, meldet der Dienst in `hallo`-Antwort und `stand` als `"zentrale": {"art": "maerklin"|"z21"|"dccex"|"sim", "name", "protokolle": ["mm","dcc","mfx"], "funktion_max": 31, "stopp_bestaetigt": bool, "railcom": "nein"|"cv"|"lok"|"block", "rueckmelder": bool, "ms2": bool, "simulation": bool, "funktion_max_je"?: {"mm": 4}}`. `funktion_max_je` gilt vor `funktion_max`. Fehlt das Feld (alter Dienst), gilt Märklin. Die Oberfläche bietet nur an, was geht.
- Ein Befehl, den die Zentrale nicht kann, wird mit `fehler` und einem deutschen Satz abgelehnt, nie still verschluckt.
- `ein: false` wird erst gemeldet, wenn die Zentrale es bestätigt hat. Kann sie das nicht, ist `stopp_bestaetigt` falsch, und die Oberfläche sagt es dazu.
- Zubehöradressen zählen wie auf dem Decoder (1, 2, 3 …). `BAHN_ZUBEHOER_VERSATZ` gleicht den bekannten Versatz um 4 aus.
- **Halt kann ein Zustand sein** (Z21): Nach „Halt“ bleibt der Strom an, aber bis „Fahrt frei“ fährt nichts. Dann steht `"angehalten": true` in `stand` und `gleisspannung`, Fahrbefehle werden abgelehnt, und die Oberfläche bietet „Fahrt frei“ an, obwohl Strom da ist.
- **„Fahrt frei“ fährt nie von selbst los.** Merkt sich die Zentrale Fahrstufen über den Halt hinweg, stellt der Dienst vorher alle Loks auf 0, die er kennt. Der Hub nennt ihm dafür nach jedem Verbinden und bei Änderungen die Loks der Lokliste: `{"typ":"bekannte_loks", "loks": [{protokoll, adresse}, …]}` (höchstens 500, erzeugt selbst keine Fahrbefehle). Auch eine leere Liste wird genannt: Solange der Dienst keine hat, lehnt er „Fahrt frei“ bei solchen Zentralen ab. Was danach noch fahren könnte, ist eine Lok, die in keiner Liste steht.
- **Eine Antwort gilt nur für ihren eigenen Befehl.** Ein wartender STOPP wird nie durch „Fahrt frei“ ersetzt, beantwortet oder verworfen: Bis er bestätigt ist, wird „Fahrt frei“ abgelehnt. Ein STOPP während „Fahrt frei“ bricht dieses ab, und dessen Absender bekommt einen Fehler.
- **Nach einem Verbindungsabbruch wird Anhalten nachgeholt, Losfahren nie.** Unbestätigtes STOPP, Halt, Nothalt und „Tempo 0“ (höchstens 60 s alt, nichts Neueres für dasselbe Ziel) gehen nach dem Verbinden als Erstes hinaus. Das „Aus“ einer Moment- oder Zeitfunktion bleibt gemerkt, bis es bestätigt ist. Alles andere verfällt. Im Zweifel hält die Anlage an: Wer nach einem gescheiterten STOPP oder Halt nur eine Lok losfährt, ohne „Fahrt frei“ zu drücken, hebt das Nachholen nicht auf.
- Die Z21 sagt nicht, welche R-Bus-Module es gibt. `BAHN_RBUS_MODULE` nennt die Anzahl, sonst ist ein Modul erst nach der ersten Belegung bekannt.
- Z21 und DCC-EX kennen nur Stellung 0 und 1. DCC-EX kann nur DCC und F0 bis F28.

## Bahn-Protokoll (TCP 127.0.0.1:7171)

Das ist das **Gateway-Protokoll v1 des Stellwerks** (`stellwerk/dienst/stellwerk/protokoll.py`), nur erweitert: JSON-Zeilen, beidseitig `hallo`, nur Änderungen, unbekannte Typen und Felder werden ignoriert. So konnte sich auch das alte, eigenständige Stellwerk unverändert verbinden. `zubehoer`, `gleisspannung`, `abfrage`, `stand`, `status` und `fehler` bleiben genau so.

Loks werden mit `{"protokoll": "mm|dcc|mfx", "adresse": n}` genannt. Neu sind:

| Befehl an den Hub | Bedeutung |
|---|---|
| `{"typ":"lok_tempo", protokoll, adresse, "tempo": 0–1000}` | |
| `{"typ":"lok_richtung", protokoll, adresse, "richtung": "vor"\|"zurueck"}` | in Fahrt: erst Tempo 0 |
| `{"typ":"lok_funktion", protokoll, adresse, "nr": 0–31, "an": bool, "hoechstens_s"?: 0.1–3600}` | mit `hoechstens_s` schaltet der Hub danach selbst aus, wenn nicht erneuert wird (Moment- und Zeitfunktionen; erneutes „an“ setzt die Frist neu) |
| `{"typ":"lok_nothalt", protokoll, adresse}` | |
| `{"typ":"halt"}` | alle Loks auf 0, Strom bleibt an |
| `{"typ":"lok_abfrage", protokoll, adresse, "funktionen": [0, 1]}` | Zustand vom Gleis erfragen |
| `{"typ":"exklusiv", "profil": "ms2-lesen"\|"ms2-bootloader", "grund", "sekunden": ≤ 30}` | Bus für die MS2 Helper Suite, laufend erneuern. `"sekunden": 0` gibt frei, Verbindungsende auch |
| `{"typ":"rahmen", "id": n, "daten": "hex"}` | nur mit `exklusiv`; `ms2-lesen` erlaubt 0x18 und 0x20, `ms2-bootloader` nur 0x1B |
| `{"typ":"mithoeren", "an": bool}` | alle Rahmen vom Bus als `rahmen` erhalten |

| Meldung vom Hub | Bedeutung |
|---|---|
| `{"typ":"lok", protokoll, adresse, "tempo", "richtung", "funktionen": {"0": true}, "bestaetigt": bool, "quelle"}` | voller bekannter Zustand dieser Lok. `null` oder fehlend = unbekannt. Auch wenn die MS2 fährt |
| `{"typ":"exklusiv", "aktiv": bool, "profil", "grund", "meins": bool}` | an alle bei jeder Änderung |
| `{"typ":"railcom", protokoll, adresse, "kmh"?, "guete"?: 0–100, "zeit"}` | was der Decoder selbst über RailCom meldet |
| `{"typ":"block", "melder", "loks": [{protokoll, adresse, "richtung"?: "vor"\|"zurueck"\|null}]}` | welche Loks ein RailCom-Melder in seinem Abschnitt sieht; leere Liste = keine. `melder` ist dieselbe Kennung wie in `melder`-Meldungen |
| `stand` zusätzlich mit `"loks": […]`, `"exklusiv"`, `"zentrale"`, `"railcom": […]`, `"bloecke": […]` | |

Solange jemand `exklusiv` hat, lehnt der Hub alle anderen Befehle mit `fehler` ab. Nur STOPP, Halt und Nothalt gehen immer. Module, die nur mit Anlage richtig arbeiten (Stellwerk, Fahrpult), sperren so lange ihre Eingabe, damit Anzeige und Anlage nicht auseinanderlaufen. Ein Befehl mit dem Feld `"nr_befehl"` bekommt dieses Feld in seiner `fehler`- oder `ok`-Antwort (`{"typ":"ok","nr_befehl"}`) zurück; ohne das Feld kommt kein `ok`.

Zum Verhalten: `gleisspannung` wird erst gemeldet, wenn das Gleis bestätigt hat (`ein: null` = wieder unbekannt); `ok`/`fehler` zu `gleisspannung` und `halt` kommen ebenfalls erst dann. Zubehör wird wie beim Stellwerk beim Schalten gemeldet. In `lok` heißt `bestaetigt: false`: noch unterwegs oder unbeantwortet. Nur mit der Simulation: `{"typ":"sim_ms2", "befehl": {…}}` spielt eine MS2, `"stumm"`/`"getrennt": bool` spielen Ausfälle.

**Kennungen von Meldern:** Bluetooth-Melder heißen wie bisher (`E1:2A:…/3`-Form der Melder). Rückmelder einer Zentrale heißen `rbus:<Modul>/<Eingang>`, `can:<Netz>:<Modul>/<Eingang>`, `loconet:<Adresse>`, `dccex:<Id>`. Module behandeln die Kennung als Text und raten nichts daraus.

**Gleismelder:** `python3 -m hub.melder` (eigener kleiner Prozess, weil nur er Bluetooth-Rechte braucht) meldet sich mit der Rolle `melder` am Bahn-Dienst an und schickt `melder` und `melderstatus` wie bisher `gw-gleismelder`. Der Bahn-Dienst merkt sich den Stand, verteilt ihn an alle und setzt alle Kanäle auf unbekannt (`null`), wenn die Verbindung zum Melder-Prozess abreißt. `stand` enthält dann `"melder": […]`. Den Zustand seines Adapters schickt er als `{"typ":"melderbus","bus","ok","text"}` (`status` meint den CAN-Bus). `melder_sim` eines Moduls reicht der Bahn-Dienst an ihn weiter.

Python-Seite für Module: `gemeinsam/bahn.py`, `Bahn(name, host, port)` mit `.beobachten(funktion) -> abmelden()` (jede Meldung, dazu `{"typ":"verbindung","ok":bool}`), `.befehl(m, warten=0.0, gilt=None)` (mit `warten` > 0 bis `ok`/`fehler`, wirft `ValueError` mit dem deutschen Satz oder `ConnectionError`; `gilt()` wird in Sendereihenfolge gefragt, False = nicht senden), `.stand() -> dict` (letzter bekannter Stand, leer ohne Verbindung), `.verbunden`, `.schliessen()`. Verbindet sich im Hintergrund immer wieder neu.

## Hub-Fenster ↔ Module im Browser

Alles hat dieselbe Herkunft. Trotzdem nur über `postMessage` mit `suite: 1`, Empfänger prüfen `event.origin === location.origin`.

| Richtung | Nachricht |
|---|---|
| Hub → Modul | `{suite:1, typ:"thema", thema:"hell"\|"dunkel"\|"auto"}` |
| Modul → Hub | `{suite:1, typ:"bereit", modul}` |
| Modul → Hub | `{suite:1, typ:"oeffnen", modul:"betriebswerk", pfad:"#/fahrzeug/<id>"}` – allein geöffnet ist es ein normaler Link auf `/betriebswerk/#/…` |

## Einlesen aus anderen Programmen

- **Loks:** `gemeinsam/einlesen/` hat je Format eine Datei mit `erkennt(name, daten) -> bool` und `lesen(name, daten) -> [{"konfig", "hinweise": [Satz]}]`. Das Format wird am Inhalt erkannt, nicht an der Endung. Der Hub bietet `POST /api/einlesen/vorschau` und `POST /api/einlesen`; Fahrpult und Betriebswerk benutzen denselben Dialog (`gemeinsam/web/einlesen.js`).
- **Nie still ändern:** Erst die Vorschau, dann wählt der Mensch. Schon vorhandene Loks sind markiert. Was nicht übernommen werden kann, steht als Hinweis dabei, nichts wird geraten.
- **Austauschformat** ist JSON: `{"format": "modellbahn-loks/1", "loks": [Konfiguration …]}`, `GET /api/loks/export?format=json|csv&ids=…`. Eine CSV-Vorlage gibt `GET /api/einlesen/vorlage.csv`.
- **Ablauf:** `POST /api/einlesen/vorschau` (rohe Datei als Inhalt, `X-Suite: 1`) → `{kennung, format, titel, hinweise, eintraege}`. `POST /api/einlesen` mit `{kennung, auswahl: [{nr, ziel, stand}]}` → `{angelegt, geaendert, fehler}`. `ziel` ist leer (neu anlegen) oder die Id einer vorhandenen Lok; dann gilt `stand` als Vergleich, und nur Name und Funktionen werden übernommen. Der Hub hält die letzten 3 Vorschauen, danach 409. Einträge dürfen `bild` und `auswaehlen` tragen.
- **Gleispläne** liest der Planer im Browser (`gleisplan/planer/src/core/io/`). Er meldet, welche Gleise er nicht kennt, statt sie wegzulassen. Nicht erkannte Teile liegen als Zeichnung im Hintergrund; der Hintergrund gehört nie zur Topologie, zur Stückliste oder zu den Prüfungen. Dateien, die nicht lesbar sind (WinTrack `.tra`, AnyRail `.any`, SCARM), werden erkannt, und der Planer nennt den passenden Export.
- Fremde Dateien sind misstrauisch zu behandeln: Größen- und Tiefengrenzen, XML ohne DTD und Entitäten, ZIP ohne Pfade nach außen, SQLite nur aus einer Kopie und schreibgeschützt.

## Gleisplan

- Läuft das Stellwerk, liegt der Plan **dort** (Anlagen, Versionen, Abgleich mit dem Stelltisch); `/gleisplan/api/gleisplan` leitet mit 307 dorthin. Ohne Stellwerk hat das Modul eine eigene Ablage mit demselben `X-Stand`-Verfahren.
- Solange das Stellwerk noch lädt (`Kontext.laedt("stellwerk")`), antwortet `/gleisplan/api/gleisplan` mit 503: nirgends anders hinschreiben. `GET /gleisplan/api/info` nennt `ablage: "stellwerk" | "eigen" | "startet"`. Der Planer schickt beim Speichern `X-Ablage` mit; hat die Ablage inzwischen gewechselt, gibt es 409. `X-Stand: 0` heißt „es gab noch keinen Plan“.
- Liegt in der eigenen Ablage ein Plan und im Stellwerk keiner, bietet der Planer an, ihn zu übernehmen. Von selbst wird nichts kopiert. Den eigenen Plan liest er über `GET /gleisplan/api/gleisplan/eigen`; er bleibt danach liegen.
- `.omrp` Format 7 kennt Hintergründe (`underlays` in `layout.json`, Bilder in `assets/underlay-*`). Pläne ohne Hintergrund werden weiter als Format 6 geschrieben.
- Der gebaute Planer liegt in `gleisplan/web/` im Repo, damit niemand Node.js braucht. Quelle: `gleisplan/planer/`, bauen mit `gleisplan/bauen.sh`.
- Das Stellwerk läuft auch ohne dieses Modul; Verweise auf den Planer erscheinen nur, wenn es da ist.

## Hub im Netz

- `GET /api/stand`: Module (id, Name, Seiten, läuft/Fehler), `gleisspannung: true|false|null`, Bus, `nur_lesen`, `exklusiv`, Verbindung zum Bahn-Dienst. `POST /api/gleisspannung {"ein": bool}`, `POST /api/halt`. STOPP gilt erst als gelungen, wenn der Bus ihn bestätigt hat (200; sonst 502).
- **Eine Sicherung für alles:** `GET /api/sicherung` lädt ein ZIP mit der Lokliste und dem, was jedes Modul über `sichern` liefert. Wiederherstellen fragt nach, prüft und legt den alten Stand daneben. Module, die nicht laufen (ausgeschaltet, gescheitert, noch beim Start), fehlen darin; `inhalt.json` nennt sie mit Grund, `GET /api/sicherung/fehlt` liefert sie für die Warnung. Scheitert das Wiederherstellen, wird auch das gerade scheiternde Teil zurückgeholt; gelingt das nicht, nennt die Meldung das Teil und den Ort von `vorher.zip`.
