# Anleitung

Stellwerk, Fahrpult, Betriebswerk, Gleisplaner und MS2-Helfer unter einer Adresse, für iPad, Telefon und Rechner. Läuft auf
einem Raspberry Pi an der Gleisbox oder ohne Hardware auf dem eigenen Rechner. Was die Teile einander zusagen,
steht in [VERTRAG.md](../VERTRAG.md).

## Aufbau

```
Browser ──HTTP──▶ hub (:8080) ── lädt ──▶ Module: stellwerk · fahrpult · betriebswerk · gleisplan · ms2
                   │  Lokliste, Sicherung, geteilter Bildschirm
                   └──Bahn-Protokoll (:7171)──▶ hub.can ──▶ Gleisbox (CAN)
                                                  ▲
                                                  └── hub.melder ◀── Bluetooth (Gleismelder)
```

Nur `hub.can` spricht mit der Anlage. Er ist ein eigener Prozess: startet der Hub neu, fahren die Züge weiter.
Jedes Modul ist ein Ordner: `fahrpult`, `betriebswerk`, `stellwerk`, `gleisplan`, `ms2`.

## Lokal ausprobieren

Python 3.11 oder neuer, sonst nichts. Im Hauptordner:

```sh
python3 docker/alles-lokal.py            # dann http://127.0.0.1:8080/ ; Strg+C beendet alles
```

Anlage und Melder sind simuliert, die Daten liegen in `daten/lokal/` (anderer Ordner: `--daten`, andere Ports:
`--port`, `--bahn-port`). `--zentrale sim:z21` oder `sim:dccex` simuliert eine andere Zentrale. Die Seiten des Stellwerks liegen gebaut im Repo; wer an `stellwerk/app/` ändert, baut dort mit
`python3 app/baue.py` neu.

Der Gleisplaner (`gleisplan/`) liegt gebaut in `gleisplan/web/`; wer an `gleisplan/planer/` ändert, baut mit
`gleisplan/bauen.sh` neu (Node.js; ein Test merkt, wenn das vergessen wurde). Er läuft allein
(`--nur gleisplan`, der Plan liegt dann in seinem Datenordner) oder neben dem Stellwerk, das den Plan dann hält.

## Module ein und aus

Installiert ist, was als Ordner vorhanden ist. Ein- und ausschalten unter `/hub/` → Menü → Einstellungen; das wirkt
sofort. `HUB_MODULE=stellwerk,fahrpult` legt die Auswahl fest. Ist ein Modul gerade beschäftigt (MS2-Firmware wird
geschrieben), lehnt der Hub Abschalten, Neustart und Zurückspielen ab.

## Nur ein Modul

Ist genau eines eingeschaltet, führt `/` direkt dorthin, es sieht dann wie ein eigenes Programm aus. `/hub/` bleibt
erreichbar. `HUB_OBERFLAECHE=auto|hub|einzeln` ändert das. Ausprobieren: `python3 docker/alles-lokal.py --nur fahrpult`.

Jedes Modul lädt für sich. Ein langsames zeigt „startet“, nach 20 s „hängt“; Oberfläche, STOPP und die anderen Module
sind trotzdem da. Optionen der Module (`HUB_<ID>_…`, etwa `HUB_MS2_UPDATE_ERLAUBEN=1`) stehen in `docker/env.beispiel`.

## Auf den Pi

Voraussetzungen: Docker mit Compose auf dem Pi, für die Gleisbox eine CAN-Schnittstelle `can0`, SSH-Zugang. Gebaut wird auf dem Pi.

1. Ansehen, was geschehen würde: `docker/auf-den-pi.sh --trocken benutzer@pi`
2. Übertragen und bauen: `docker/auf-den-pi.sh benutzer@pi` (ohne Angabe alle Module, sonst z. B. `… stellwerk fahrpult`).
3. Läuft noch das alte Stellwerk (Container `stellwerk-…`), bleibt es unangetastet, und das Skript hört nach dem
   Bauen auf. Dann: `docker/auf-den-pi.sh --gateway-abloesen benutzer@pi`. Das hält die alten Container nur an.
4. Alte Daten übernehmen: Das Skript gibt die drei Befehle aus (Hub anhalten, Volume `stellwerk_stellwerk-daten`
   nur lesend nach `suite_daten` kopieren, Hub starten). Das alte Volume bleibt.
5. `http://<pi>:8080/` öffnen, auf dem iPad „Zum Home-Bildschirm“.

Zurück zum alten Stand: `sudo docker compose -f docker/compose.yaml stop` im Ordner `~/suite`, dann
`sudo docker start stellwerk-gw-maerklin stellwerk-stelltisch`.

### Erst nur mithören, dann senden

Ab Werk ist `BAHN_NUR_LESEN=1`: Der Bahn-Dienst sendet nichts, **auch kein STOPP**. So zuerst prüfen, ob Weichen
und Loks, die die MS2 bedient, richtig angezeigt werden. Dann auf dem Pi in `~/suite/docker/.env`
(Vorlage `env.beispiel`) `BAHN_NUR_LESEN=0` setzen und noch einmal `auf-den-pi.sh` ausführen. Beim ersten Senden
MS2 und Netzstecker in Reichweite, eine Lok, niedriges Tempo, zuerst STOPP probieren.

Weitere Einstellungen stehen in `env.beispiel`. Die Gleismelder brauchen Bluetooth (Pi 2B: USB-Stick); ohne
Adapter wird ihr Dienst nicht gestartet. Ein neues Ausrollen baut das Image neu und startet auch den Bahn-Dienst neu.

## Sicherung

`/hub/` → Einstellungen → Sicherung: eine ZIP-Datei mit Lokliste und Daten aller laufenden Module.
Ausgeschaltete oder gescheiterte Module fehlen darin; davor und danach wird gewarnt, und `inhalt.json` nennt sie. Beim Zurückspielen wird
erst geprüft und nachgefragt, der alte Stand bleibt in einem Ordner `vorher-…` daneben.

## Andere Zentralen

`BAHN_BUS` in `docker/.env` wählt die Anlage: `can:can0` (Märklin Gleisbox), `udp:<IP>` (CS2/CS3), `z21:<IP>`,
`dccex:<IP>` oder `dccex:/dev/ttyUSB0`, ohne Hardware `sim`, `sim:z21`, `sim:dccex`. Liegen Weichen um 4 Adressen
daneben, hilft `BAHN_ZUBEHOER_VERSATZ=4` (oder `-4`).

## Schutz

Keine Anmeldung, nur fürs eigene Netz gedacht. Den Port nicht ins Internet weiterleiten.

## Noch nicht an echter Hardware geprüft

- Raspberry Pi: Docker-Image, `auf-den-pi.sh`, Übernahme der alten Daten, Netzwerkdienst hinter `/netz`
- CAN an der Gleisbox mit diesem Bahn-Dienst (bisher nur Simulation)
- Z21 und DCC-EX (bisher nur gegen nachgebaute Zentralen)
- iPad und iPhone (Safari, Home-Bildschirm, Aufwachen nach dem Schlafen)
- Gleismelder über Bluetooth
- MS2 sichern über den Bahn-Dienst

## Tests

```sh
./test.sh                    # alles nebeneinander; einzeln: ./test.sh python | stellwerk | planer
```

`tests/test_alles.py` startet Bahn-Dienst, Melder und Hub als echte Prozesse auf freien Ports.
