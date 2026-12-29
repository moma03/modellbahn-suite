---
titel: Weichen
gruppe: Bedienen
reihenfolge: 50
kurz: Weichen umstellen, sperren und ihre Lage ablesen.
---

# Weichen

Im Regelbetrieb stellt das Stellwerk die Weichen selbst, wenn du eine [Fahrstraße](fahrstrassen.md) einstellst. Von Hand brauchst du sie selten.

## Die Weichentaste

Die Weichentaste ist schwarz und klein. Sie sitzt in der Mitte der Weiche.

![Weiche nach rechts](kachel:weiche_W-O-SO)
![Weiche nach oben](kachel:weiche_W-O-NO)
![Weiche von rechts](kachel:weiche_O-W-SW)

## Lage ablesen

Tippe die Weichentaste allein. Der Melder der Lage leuchtet 3 Sekunden. Das geht auch bei gesperrtem Tisch.

Die Stellungsmelder, hier für gerade und für abzweigend:

![gerade](kachel:weiche_W-O-SO?lage=gerade)
![abzweigend](kachel:weiche_W-O-SO?lage=abzweig)

## Umstellen

1. Tippe <kbd>WGT</kbd>.
2. Tippe die Weichentaste.

Die Ziellage blinkt, bis die Weiche liegt:

![Weiche läuft um](kachel:weiche_W-O-SO?zustand=umlauf)

Tippst du dieselben Tasten noch einmal, während die Weiche läuft, kehrt sie um.

Eine Weiche, die in einer Fahrstraße liegt oder als Schutz dient, ist **verschlossen**. Sie lässt sich nicht umstellen.

> [!BEI UNS]
> Die Reihenfolge von <kbd>WGT</kbd> und Weichentaste ist egal. Mit der **Komfortbedienung** stellt die Weichentaste allein um. Du schaltest sie am Stelltisch im Menü mit den drei Punkten ein.

## Sperren

- <kbd>WSpT</kbd> und die Weichentaste sperren die Weiche. Der Sperrmelder leuchtet rot.
- <kbd>WESpT</kbd> und die Weichentaste entsperren sie.

Liegt eine gesperrte Weiche falsch, bleibt das Signal der Fahrstraße Halt, und ihr Verschlussmelder blinkt.

## Besetzte Weiche

Meldet ein Gleismelder die Weiche besetzt, stellt das Stellwerk sie nicht um. Nur mit <kbd>WHT</kbd> und der Weichentaste geht es. Das ist eine Hilfshandlung und wird gezählt.

> [!ACHTUNG]
> Stelle eine besetzte Weiche nur um, wenn du sicher bist, dass kein Fahrzeug darauf steht.

Ist ein Melder ausgefallen, gilt seine Weiche als besetzt. Siehe [Störungen](stoerungen.md#rot-blinkend-bedeutet-unbekannt).

## Der Verschlussmelder blinkt

Die Fahrstraße wollte die Weiche umstellen und konnte nicht. Behebe den Grund, stelle sie mit <kbd>WGT</kbd> und wiederhole Start und Ziel.

Ist im Editor unter **Betrieb** eine **Grundstellung vorgeschrieben**, blinkt er auch nach dem Auflösen, bis die Weiche wieder in Grundstellung liegt.

## Schlüsselweiche

Eine Handweiche mit Schlüssel stellt der Rangierer vor Ort. Am Tisch gibst du nur den Schlüssel frei.

![Schlüsselweiche](kachel:schluesselweiche_W-O-SO)

1. <kbd>WGT</kbd> und Weichentaste: Der Schlüssel ist freigegeben, der Schlüsselmelder blinkt rot.
2. Weichentaste allein, dann das Zeitfenster abwarten: Der Schlüssel ist entnommen, der Melder leuchtet ruhig.
3. <kbd>WGT</kbd> und Weichentaste stellen die Weiche jetzt um.
4. Zurück in die Grundstellung, dann wieder die Weichentaste allein: Der Schlüssel ist zurück.

<kbd>WSpT</kbd> und Weichentaste nehmen eine Freigabe zurück, solange der Schlüssel noch steckt. Solange er fehlt, kommt kein Signal über diese Weiche auf Fahrt.

## Weitere Formen

- Gleissperren bedienst du wie Weichen. Sie gehen nicht von selbst zurück: <kbd>WGT</kbd> und die Taste.
- Eine Doppelkreuzungsweiche (DKW) ist im Editor möglich. Die Seite wählen mit <kbd>KWT</kbd> gibt es bei uns noch nicht.
- Auffahren meldet die Anlage nicht, weil Märklin-Weichen das nicht zurückmelden.

![Dreiwegweiche](kachel:dreiweg_W-O-NO-SO)
![Doppelte Kreuzungsweiche](kachel:dkw_W-O_NW-SO)
![Gleissperre](kachel:gleissperre_W-O)

## Zusammenfassung

| Handlung | Im Vorbild | Bei uns |
|---|---|---|
| Lage zeigen | Weichentaste allein | 3 Sekunden, auch bei gesperrtem Tisch |
| Umstellen | <kbd>WGT</kbd> und Weichentaste | beliebige Reihenfolge oder Komfortbedienung; noch einmal im Lauf kehrt um |
| Besetzte Weiche umstellen | <kbd>WHT</kbd>, wird gezählt | wird gezählt, wenn ein Zählwerk da ist |
| Sperren, entsperren | <kbd>WSpT</kbd>, <kbd>WESpT</kbd> | einzelne Weiche |
| Aufgefahren | beide Melder blinken, ein Wecker läutet | gibt es nicht |
