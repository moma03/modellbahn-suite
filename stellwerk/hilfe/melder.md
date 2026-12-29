---
titel: Melder anlernen
gruppe: Bauen
reihenfolge: 150
oben: editor
kurz: Gleismelder melden, ob ein Abschnitt besetzt ist. So lernst du sie an.
---

# Melder anlernen

Ein **Gleismelder** (GBM-BLE) meldet per Bluetooth, ob ein Gleisabschnitt besetzt ist. Mit Meldern schließt das Signal hinter dem Zug, und die Fahrstraße löst sich Schritt für Schritt auf ([Auflösen](aufloesen.md#durch-den-zug)).

Du brauchst Bluetooth am Pi. Der Pi 2B hat keines, dann steckst du einen USB-Stick an.

## Abschnitte

Ein Melder gehört nicht zu einem Feld, sondern zu einem **Gleisabschnitt** des Gleisplans: einer Verbindung oder einer Weiche. Verlegst du die Gleise auf dem Tisch neu, ändert sich die Zuordnung nicht.

Teile mit demselben Kanal liegen an derselben Melderschiene und bilden einen Abschnitt.

## So lernst du einen Melder an

1. Öffne den Editor und wähle die Betriebsart **Melder**.
2. Tippe ein Gleis an, eine Weiche oder mehrere Felder.
3. Belege den Abschnitt draußen an der Anlage. Setze einen Wagen auf die Schiene, oder brücke die Melderschiene zur Gegenschiene.
4. Der Kanal, der **belegt** meldet, gehört jetzt zu dem Abschnitt.

Melden zwei Kanäle zugleich, fragt der Editor noch einmal.

## Wenn ein Kanal schon vergeben ist

Meldet ein Kanal, der schon an einem anderen Gleis hängt, gibt es zwei Möglichkeiten:

- **Selbe Melderschiene:** Beide Gleise liegen an derselben Schiene.
- **Nur noch hier:** Der Kanal meldet künftig nur das neue Gleis.

Ein neuer Kanal ersetzt den alten, zum Beispiel bei einer getauschten Platine. Willst du beide behalten, wähle „zusätzlicher Kanal“.

## Speichern

Die Zuordnung liegt in der Editor-Datei und im Spurplan. Am Stelltisch gilt sie, wenn du den Spurplan auf dem Pi gespeichert hast.

## Auf dem Tisch

| Farbe | Bedeutung |
|---|---|
| grün | frei |
| rot | besetzt |
| rot gestrichelt | unbekannt |

Am Stelltisch blinkt ein unbekannter Abschnitt rot und gilt als besetzt. Siehe [Störungen](stoerungen.md#rot-blinkend-bedeutet-unbekannt).

## Üben ohne Melder

Im Modus **Melder** gibt es Knöpfe für simulierte Melder. Damit kannst du den ganzen Ablauf ausprobieren, auch wenn die Platinen noch nicht gebaut sind.
