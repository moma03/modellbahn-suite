---
titel: Hardware
gruppe: Technik
reihenfolge: 190
kurz: Wie der Pi an die Märklin-Gleisbox kommt und was du dabei nicht tun darfst.
---

# Hardware

Der Pi spricht über den **CAN-Bus** mit der Gleisbox, so wie auch die MS2. Er schaltet Zubehör (Weichen und Signale) und liest mit, was die MS2 schaltet.

## Die Gleisbox

Die Gleisbox 60116 hat zwei Buchsen für Mobile Stations (10-poliger Mini-DIN). Meist hängen dort zwei MS2: Master und Slave. Die MS2 bleibt **Master**. Sie startet die Gleisbox und vergibt die mfx-Adressen. Der Pi muss nichts davon übernehmen.

CAN ist ein Bus: Alle Teilnehmer hängen parallel an **CAN-H**, **CAN-L** und **GND**. Der Pi braucht also einen dritten Abgriff dieser drei Leitungen.

## Wie du abgreifst

| Weg | Was | Gut | Schlecht |
|---|---|---|---|
| Hub | MS II-Hub 60122 an einer Buchse: MS2 und Pi daran | nichts löten, nichts öffnen | nur gebraucht zu bekommen |
| Abgriff in der Box | drei Litzen an die Buchsenpins löten | beide Buchsen bleiben frei | Gehäuse öffnen, Garantie weg |
| Y-Kabel | Mini-DIN-10 Stecker und Kupplung selbst bauen | nichts öffnen | die Kupplungen sind schwer zu bekommen |

Der Hub ist die erste Wahl, wenn einer günstig zu haben ist. Er ist für die 60116 offiziell vorgesehen.

Für den Pi brauchst du ein Kabel mit Mini-DIN-10-Stecker. Davon schließt du nur **CAN-H**, **CAN-L** und **GND** an den HAT.

> [!ACHTUNG]
> Messe die Belegung vor dem Anschließen nach. Die Angaben in Foren widersprechen sich zum Teil. Die Pins 3 und 10 sind Eingänge für das Gleissignal und kommen **nicht** an den Pi. Die 18 Volt der MS2 schließt du nicht an.

Beim Messen liegen CAN-H und CAN-L beide bei etwa 2,5 Volt gegen GND.

## Der CAN-HAT

Der Pi trägt einen **isolierten CAN-HAT** (Waveshare 2-CH CAN HAT+). Die Anschlüsse am HAT:

| Klemme | Wohin |
|---|---|
| H | CAN-H der Gleisbox |
| L | CAN-L der Gleisbox |
| G | GND der Gleisbox |

- Die Gleisbox hängt an Kanal `CAN_0`. Er heißt am Pi `can0`.
- Der Jumper VIO steht auf 3,3 Volt.
- Der 120-Ohm-Abschluss bleibt zuerst **aus**. Der Bus ist kurz. Schalte ihn nur ein, wenn Fehler auftreten. Misst du zwischen CAN-H und CAN-L etwa 60 Ohm, ist der Bus schon abgeschlossen, bei etwa 120 Ohm fehlt ein Abschluss.

## Nicht verbinden

Die Trennung des HAT schützt Pi und Gleisbox voreinander. Hebe sie nicht auf.

- Versorge den Pi **nicht** aus der Gleisbox. Er bekommt ein eigenes Netzteil.
- Verbinde nichts am Pi mit **Masse oder Schiene**: kein USB-Kabel zum Mac und kein HDMI an ein geerdetes Gerät, solange er an der Gleisbox hängt.
- Lege **keine Rückmelder mit Bezug zur Schiene** direkt an den Pi.
- Schließe **nie** GND des HAT an die Schienen an.

Ein Kurzschluss am Gleis ist für den Pi kein Problem. Der Strom fließt zwischen den Gleisausgängen der Gleisbox, nicht über den CAN-Bus.

## Welcher Pi

Mit WLAN am Pi bedienst du direkt an der Anlage. Gut sind Pi 4, Pi 3B+ oder Zero 2 W. Der Pi 2B hat nur Kabel und kein Bluetooth. Für die [Gleismelder](melder.md) steckst du dann einen USB-Bluetooth-Stick an.

## Schalten freigeben

Beim ersten Einrichten hört der Pi nur mit und sendet nichts. Erst wenn alles stimmt, gibst du das Schalten frei. Das machst du am Pi mit dem Einrichtungsskript (siehe `README.md` im Projekt).
