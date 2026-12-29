# MS2 Helper Suite

Webseite für die Märklin Mobile Station 2 (60657): Loks sichern, Sicherungen vergleichen, Firmware aktualisieren. Läuft als Modul `ms2` im Hub der Suite unter `/ms2/`; den CAN-Bus der Gleisbox bedient der Bahn-Dienst.

Kein gemeinsamer Code mit der Stellwerk-Software und keine Abhängigkeit von ihr. Webserver, Schutz und CAN kommen aus der Suite. Nur die Python-Standardbibliothek. Prüfsummen- und Flash-Code stammen aus `ms2-retter`.

## Stand

| Funktion | Stand |
|---|---|
| Loks sichern und vergleichen | in der Simulation geprüft, **an einer echten MS2 noch nicht** |
| Firmware aktualisieren | Verfahren am 15.10.2026 an einer echten 60657 (Typ 0x0033) erprobt, die Bedienung hier nur in der Simulation |
| Loks ausblenden | noch nicht gebaut, braucht erst Tests am Gerät |
| Loks zurückspielen | kein Weg über CAN belegt, nur per Lokkarte |

Nicht möglich: mehr als 40 Loks in der MS2, CVs sichern (sie stehen im Decoder).

## Ausprobieren ohne Hardware

```bash
HUB_MS2_SIMULATION=1 python3 ../docker/alles-lokal.py --nur ms2
```

Dann die angezeigte Adresse mit `/ms2/` öffnen. Die Simulation steckt im Modul und braucht keinen Bahn-Dienst; `HUB_MS2_SIMULATION=bootloader` zeigt eine MS2, die auf Firmware wartet. Ihre Daten liegen getrennt unter `simulation/`.

Tests: `python3 -m unittest discover -s tests -t .`

## Optionen

| Umgebung | Wirkung |
|---|---|
| `HUB_MS2_UPDATE_ERLAUBEN=1` | Firmware schreiben freigeben (ab Werk aus) |
| `HUB_MS2_SIMULATION=1` oder `bootloader` | simulierte MS2 statt Bahn-Dienst |
| `HUB_MS2_FIRMWARE=<Ordner>` | Ordner mit `051-ms2.bin` / `052-ms2.bin` (sonst `firmware/` im Datenordner) |

**Daten:** der Ordner, den der Hub dem Modul gibt, mit `sicherungen/` wie bisher unter `daten/` – einen alten Datenordner kann man hineinkopieren. Die Hub-Sicherung nimmt die Sicherungen mit (ohne Simulation und Firmware) und überschreibt beim Zurückspielen nichts Vorhandenes.

## Schutz

- **Sendesperre:** Beim Sichern gehen nur die Ping-Frage und Lese-Anfragen hinaus, beim Aktualisieren nur Bootloader-Befehle. Alles andere lehnt `can.Waechter` ab, und zusätzlich der Bahn-Dienst (Profile `ms2-lesen`, `ms2-bootloader`).
- **Bus allein:** Während eines Auftrags hat die Suite den Bus für sich (`exklusiv`, laufend erneuert); Fahren und Stellen ruhen so lange. Geht diese Zusage oder die Verbindung verloren, bricht der Auftrag ab.
- **Während des Schreibens** den Hub nicht neu starten und das Modul nicht abschalten – das bricht das Schreiben ab (die MS2 bleibt dann im Bootloader und kann neu bespielt werden).
- **Keine Wiederholungen beim Lesen.** Bei Stop (falls gemeldet), Central Station, mehreren MS2, falscher Prüfsumme oder doppelten Namen bricht das Sichern ab.
- **Zwei Durchgänge.** Eine Sicherung gilt erst als geprüft, wenn beide übereinstimmen.
- **Originale:** Die Antworten der MS2 werden Byte für Byte abgelegt und nie überschrieben.
- **Firmware:** ab Werk ausgeschaltet (Option `update_erlauben`). Erst Probe, dann Seriennummer eingeben.
- Schreibende Aufrufe brauchen `Content-Type: application/json`, fremde Webseiten werden abgelehnt. Es gibt **keine Anmeldung**: nur im eigenen Netz betreiben.

## Auf dem Pi

Der Bahn-Dienst der Suite besitzt `can0`; andere Programme am CAN-Bus anhalten. `sudo docker/can-einrichten.sh` prüft `can0` und richtet es nur ein, wenn es noch nicht läuft. Steht `can0` auf listen-only, kann die Suite nichts lesen. Installieren und Starten gehören der Suite.

Ohne `can0` fehlt das Overlay der CAN-Platine. Für das Waveshare 2-CH CAN HAT+ (SPI1) in `config.txt`:

```
dtparam=spi=on
dtoverlay=spi1-3cs
dtoverlay=mcp2515,spi1-2,oscillator=16000000,interrupt=13
dtoverlay=mcp2515,spi1-1,oscillator=16000000,interrupt=22
```

Firmware aus dem offiziellen CS3-Update gehört in den Firmware-Ordner und wird nie eingecheckt.

## Erster Test an der MS2

1. Nur mitlesen (Bahn-Dienst läuft): `python3 -m ms2suite mitlesen --aufnahme start.log`
2. „Nur Lokliste lesen“ und die Namen mit der Anzeige vergleichen.
3. „Alles sichern“ und einige Loks mit der MS2 vergleichen, auch eine mit Funktionen über F15.

Vorher nichts von der MS2 löschen.

**Zwei MS2:** Wie das Hauptgerät seine Lokliste weitergibt, nimmt `docker/aufnahme.sh` geführt auf, siehe [AUFNAHME.md](AUFNAHME.md). Das Skript läuft ohne die Suite und sendet nie.
