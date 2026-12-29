# Stellwerk – Stelltisch im SpDrS60-Stil

Weboberfläche für einen Spurplan-Stelltisch (Siemens SpDrS60) zur Modellbahn. Läuft als eigenständige
HTML-Seiten im Browser – oder als Modul `stellwerk` im Hub der Suite, dann schaltet der Stelltisch
über den Bahn-Dienst die echte Anlage und zeigt, was die MS2 schaltet.

| Datei | Inhalt |
|---|---|
| `index.html` | Startseite: zeigt, was eingerichtet ist und was als Nächstes kommt – gebaut |
| `Stelltisch.html` | bedienbarer Stelltisch (Demo „Altdorf“, gespeicherter Spurplan oder der vom Pi) – gebaut |
| `Stelltisch-Editor.html` | Editor: Planer-Datei (`.omrp`) oder Topologie importieren, schneiden, platzieren, Router – gebaut |
| `Hilfe.html`, `Einstellungen.html` | Hilfe-Wiki; Netzwerk, Bedienung, Darstellung, Sicherung – gebaut |
| `hilfe/` | Texte der Hilfe, je Seite eine Markdown-Datei (Anleitung: `hilfe/hilfe-bearbeiten.md`) |
| `app/` | Quelltext der Seiten: `kern.js`, `topologie.js`, `stellwerk.js` (Stellwerkslogik ohne DOM) mit `gleisnetz.js` (Wegsuche, liest nur) und `signalplan.js` (Vorschläge zu Signalen und Tempo im Editor), `ton.js` (Wecker und Hupe bei Störungen), `zusatztasten.js` (Selbststellbetrieb, Sperren, Bahnübergang, weitere Gruppentasten), `selbsttaetig.js` (Selbstblock, Zugdeckung, Ausfahrsperre), `entscheidungen.js` (Ablaufdiagramme des Codes, vom Test mit ihm verglichen), `stelltisch.js` (Darstellung), `szenen.js` (Lehrszenen der Hilfe, vom Test mit dem Stellwerk durchgespielt) mit `szenenspieler.js` und `erklaerung.js` („?“ am Stelltisch), `editor.js`, `anlernen.js` (Gleismelder anlernen, ohne DOM), Vorlagen, Demo, Tests |
| `kacheln/erzeuge_kacheln.py` | Kachelgenerator: SVGs, `kacheln.json`, `stelltisch.css`, `Kachelkatalog.md` |
| `dienst/stellwerk/` | das Hub-Modul (nur Python-Standardbibliothek): Schnittstelle, Zustand, Ablage, Stellwerksprozess |
| `pi/` | Netzwerkdienst `stellwerk-netz` (Port 80, außerhalb von Docker): LAN/WLAN einstellen, Notfall-Hotspot |
| `docker/` | Einrichtung des CAN-HAT (`pi-einrichten.sh`) |

```bash
python3 app/baue.py                                    # Kacheln und alle Seiten bauen
node --test app/test/*.test.js                                  # Tests der Seiten
node app/regelwerk-wiki.js regelwerk.md               # Zustandsdiagramme aus dem Regelwerk des Vorbilds schreiben
python3 -m unittest discover -s dienst/test -t dienst  # Tests der Dienste
(cd pi && python3 -m unittest discover -s test -t .)     # Tests des Netzwerkdienstes
(cd pi && python3 -m netz --simuliert --port 8099)     # Netzwerkseite ohne Pi ausprobieren
```

Die gebauten Seiten sind eingecheckt, damit sie ohne Python-Lauf funktionieren.

## Im Hub

```bash
python3 app/baue.py                                        # Seiten bauen (der Gleisplaner ist das Modul ../gleisplan)
python3 ../docker/alles-lokal.py --nur stellwerk  # Hub mit nur diesem Modul, ohne Hardware
```

```
Tablet ──HTTP/SSE──▶ Hub /stellwerk/ ──Bahn-Protokoll (:7171)──▶ Bahn-Dienst ──CAN──▶ Gleisbox + MS2
                                                                     ▲
                                                      Melder-Prozess ┘◀──Bluetooth── Gleismelder GBM-BLE
```

CAN, Bluetooth, `/netz`, Docker und das Ausbringen auf den Pi gehören der Suite; hier liegt nur das Modul
(`dienst/stellwerk/modul.py`, `modul(kontext)`). Die Adressen sind dieselben wie bisher, jetzt unter `/stellwerk/`:
Seiten, `api/befehl`, `api/spurplan`, `api/einstellungen`, `api/anlagen`, `api/ereignisse` (Server-Sent Events) usw.
Schreibende Aufrufe brauchen `Content-Type: application/json` oder den Kopf `X-Suite: 1`.

- Ist die Verbindung zum Bahn-Dienst weg, ist die Eingabe gesperrt und alle Melderkanäle sind unbekannt.
  **Unbekannt gilt im Stellwerk als besetzt.** Welcher Kanal zu welchem Gleisabschnitt gehört, steht im Spurplan
  (Editor „Melder anlernen“).
- Belegt ein anderes Modul den Bus allein (z. B. Sicherung der MS2), werden Stellbefehle abgelehnt.
- Optionen: `hilfe`, `web` (Ordner), `stellwerk` (`auto` | `server` | `browser`), `node`.
- Daten: der Ordner, den der Hub dem Modul gibt. Er ist aufgebaut wie der bisherige Datenordner (`anlagen/`,
  `einstellungen.json`, `zustand.json` …) – einen alten Ordner kann man einfach hineinkopieren.
- **stellwerk-netz** (`pi/`): systemd-Dienst auf Port 80. `http://stellwerk.local` leitet zum Stelltisch (Port 8080),
  `/netz` stellt Kabel (DHCP oder feste Adresse) und WLAN ein. Ohne Netz öffnet er nach etwa einer Minute den Hotspot
  „Stellwerk“ (`http://10.60.60.1`). Einrichten auf dem Pi: `sudo bash pi/netz-einrichten.sh`.
- CAN-HAT einrichten (DietPi, Pi 2B mit Waveshare 2-CH CAN HAT+; das ältere mit `--alt-hat`):
  `ssh dietpi@<pi> 'cat > pi-einrichten.sh' < docker/pi-einrichten.sh`, dann
  `ssh dietpi@<pi> 'sudo bash pi-einrichten.sh --nur-lesen && sudo reboot'` (erst beobachten, später `--senden`).

Ohne Hardware gibt es simulierte Gleismelder (Melder-Prozess mit `--bus sim`): Der Editor zeigt dann im Modus
„Melder anlernen“ eigene Knöpfe; `POST stellwerk/api/melder/sim` mit
`{"adresse": "E1:2A:7C:04:9B:33", "belegt": [false, true]}` tut dasselbe.

