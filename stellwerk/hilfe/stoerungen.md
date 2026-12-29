---
titel: Störungen
gruppe: Bedienen
reihenfolge: 90
kurz: Was du tust, wenn der Tisch gesperrt ist, eine Weiche blinkt oder eine Fahrstraße nicht kommt.
---

# Störungen

Erst lesen, dann handeln: Das Stellwerk sagt fast immer, warum etwas nicht geht. Die Meldung erscheint kurz unten am Bildschirm.

## Der Tisch ist gesperrt

Steht dort „Gleisspannung aus – Stelltisch gesperrt“, tippe <kbd>GO</kbd>.

Ohne Gleisspannung bekommen die Decoder nichts. Der Tisch würde etwas zeigen, das draußen nicht stimmt. Darum geht dann nur noch:

- <kbd>STOP</kbd> und <kbd>GO</kbd>
- <kbd>LM</kbd> (Lagemeldung)
- die Weichentaste allein, um die Lage zu zeigen

![Gleisspannung](kachel:gt_STOP-GO)

Du kannst die Sperre in den Einstellungen ausschalten. Das ist nicht ratsam.

## „Anlage nicht bereit“

Der Pi erreicht die Gleisbox nicht. Der Grund steht hinter dem Strich. Sieh in den Einstellungen unter Anlage nach, und prüfe die Verbindung ([Hardware](hardware.md)). Am Stelltisch zeigt die Statuszeile den Zustand der Anlage.

## Grundstellung

Liegt draußen etwas anders, als der Tisch zeigt, etwa weil Weichen von Hand gestellt wurden: Im Menü **⋯** des Stelltischs stellt **Grundstellung** alle Weichen in ihre Grundlage und alle Signale auf Halt. Jeder Befehl geht hinaus, auch wenn der Tisch meint, es liege schon so. Das geht nur, wenn keine Fahrstraße eingestellt ist. Gesperrte Weichen bleiben, wie sie sind.

## Eine Weiche blinkt

Die Ziellage blinkt, bis die Weiche liegt.

![Weiche läuft](kachel:weiche_W-O-SO?zustand=umlauf)

Der Pi schaltet Weichen nacheinander: Strom an, Schaltzeit, Strom aus. Bei vielen Weichen dauert das einen Moment. Warte, bis das Blinken aufhört.

## Wecker und Hupe

| Ton | Bedeutung | Abstellen |
|---|---|---|
| Wecker läutet | Eine Weiche lässt sich nicht stellen | <kbd>WUT</kbd> oder **Wecker aus** |
| Hupe tönt | Ein Signal ist unerwartet auf Halt gefallen | <kbd>HUT</kbd> oder **Hupe aus** |

Nach einer Minute verstummt der Ton von selbst. Der Melder blinkt weiter.

Willst du auf einem Gerät keinen Ton, schalte ihn am Stelltisch im Menü **…** bei **Ton bei Störungen** aus. Schaltest du ihn ein, läutet es einmal zur Probe.

> [!TIPP]
> Du hörst nichts? Tippe nach dem Öffnen einmal auf den Stelltisch, vorher erlaubt der Browser keinen Ton. Am iPad darf der Stummschalter nicht an sein.

## Rot blinkend bedeutet unbekannt

Ein Gleisabschnitt, der **rot blinkt**, ist nicht frei und nicht besetzt, sondern **unbekannt**. Sein Melder meldet nicht mehr. Das kann so kommen:

- Der Melder ist aus.
- Die Gleisspannung ist weg.
- Die Verbindung zu den Meldern ist getrennt.

Ein unbekannter Abschnitt gilt als besetzt. Das heißt:

- Er sperrt Zugstraßen und Weichen (Weichen gehen nur mit <kbd>WHT</kbd>).
- Er lässt ein Signal auf Halt fallen.
- Er löst nichts auf.

Bleibt eine Fahrstraße deshalb stehen, löst du sie mit <kbd>FHT</kbd> auf ([Auflösen](aufloesen.md)).

Befehle, die ohne Gleisspannung gesendet wurden, gehen nach <kbd>GO</kbd> noch einmal hinaus. Das betrifft zum Beispiel den Haltfall, wenn die Melder mit dem Strom ausfielen.

## Das Signal geht nicht auf Fahrt

Geh die Liste durch:

1. Ist der Fahrweg frei? Ein roter oder rot blinkender Abschnitt hält das Signal auf Halt. Ist er wieder frei, wiederhole Start und Ziel.
2. Blinkt ein Verschlussmelder? Dann konnte diese Weiche nicht umlaufen. Ist sie gesperrt (<kbd>WSpT</kbd>), entsperre sie mit <kbd>WESpT</kbd>.
3. Gehört ein Feld schon zu einer anderen Fahrstraße? Löse diese zuerst auf.
4. Ist der Zug schon am Signal vorbei? Dann erst auflösen.
5. Ist der Tisch gesperrt? Siehe oben.

Hilft nichts und der Weg ist wirklich frei: [Ersatzsignal](ersatzsignal.md).

## Meldungen und was sie bedeuten

| Meldung | Was sie heißt, was du tust |
|---|---|
| Gleisspannung aus – der Stelltisch ist gesperrt. Erst GO drücken. | Tippe <kbd>GO</kbd>. |
| Anlage nicht bereit – … | Keine Verbindung zur Gleisbox. Der Grund steht dabei. |
| … zeigt noch … – erst HaGT + Signaltaste, dann … | Stelle das Signal zuerst auf Halt. |
| … ist in einer Fahrstraße verschlossen | Die Weiche gehört zu einer Fahrstraße. Löse diese auf. |
| … ist gesperrt (WESpT + Weichentaste) | Entsperre die Weiche. |
| … ist besetzt – nur mit WHT | Der Melder meldet die Weiche besetzt. Stelle sie nur mit <kbd>WHT</kbd> um, wenn du sicher bist. |
| … ist unbekannt (Melder ausgefallen) – gilt als besetzt | Wie oben: Der Melder meldet nicht. |
| … ist ein Vorsignal – es folgt seinem Hauptsignal | Bediene das Hauptsignal. |
| … hat kein Ersatzsignal | Dieses Signalfeld hat keinen Ersatzsignalmelder. |
| … das Ersatzsignal braucht es nur bei Halt | Das Signal zeigt Fahrt. |
| … hat keine Rangierstraßentaste | Von diesem Signal geht keine Rangierstraße ab. |
| … ist kein Fahrstraßenziel | Wähle ein Signal, ein Gleisende oder einen Prellbock mit Zieltaste. |
| Fahrstraße …: der Zug ist schon am Signal vorbei – erst auflösen | Löse die Fahrstraße auf, dann stelle neu. |
| Fahrstraße … eingelaufen, aber nicht festgelegt – … | Der Grund steht dabei. Behebe ihn und wiederhole Start und Ziel, oder nimm sie mit <kbd>FRT</kbd> zurück. |
| Signal … fällt auf Halt – … | Auf der Zugstraße stimmt etwas nicht mehr. Der Grund steht dabei. Danach Start und Ziel wiederholen. |
| Abschnitt … außer der Reihe besetzt | Ein Fahrzeug kam nicht der Reihe nach, oder ein Melder spinnt. Prüfe das Gleis, dann <kbd>FHT</kbd> und Weichentaste. |
| Fahrstraße …: Ausfahrsperre – … | Der vorige Zug ist noch im Abschnitt. Das Signal kommt von selbst. |
| Fahrstraße …: … kommt von selbst, wenn der Bahnübergang geschlossen ist | Warte ein paar Sekunden. |
| Fahrstraße …: … ist an den Nachbarn abgegeben | Hol die Erlaubnis zurück: <kbd>EaGT</kbd> und die Taste im Erlaubnisfeld. |
| Fahrstraße …: der Durchrutschweg … liegt im Weg | Warte, bis er sich auflöst, oder <kbd>DRGT</kbd>, <kbd>FRT</kbd>, Zieltaste. |
| Fahrstraße …: kein Fahrweg in dieser Richtung | Start und Ziel passen nicht zusammen. |
| Fahrstraße …: Feld … liegt schon in einer Fahrstraße | Eine andere Fahrstraße benutzt das Feld. Löse sie auf. |
| … ist festgelegt – FRT geht nur vorher | Nimm <kbd>HaGT</kbd> und <kbd>FHT</kbd>. |
| FHT: … liegt in keiner Fahrstraße | An dieser Stelle gibt es nichts aufzulösen. |
| Keine festgelegte Fahrstraße – erst Start- und Zieltaste drücken | Stelle zuerst eine Fahrstraße. |
| … keine Funktion | Diese Tastenkombination gibt es nicht. |
| an … beginnt oder endet keine Fahrstraße | Die gedrückte Taste ist weder Start noch Ziel. |
