---
titel: Fahrstraßentasten (grün)
gruppe: Bedienen
reihenfolge: 74
oben: gruppentasten
kurz: FRT, FHT, DRGT und DHT mit Vorführung. Und welche davon wann passt.
---

# Fahrstraßentasten (grün)

Eine Fahrstraße stellst du mit Start und Ziel ein. Die grünen Tasten brauchst du, wenn sie wieder weg soll, anders verlaufen soll oder sich von selbst stellen soll.

## Welche Taste?

| Situation | Tasten |
|---|---|
| Rangierstraße nicht mehr nötig | <kbd>HaGT</kbd> und Start, dann <kbd>FRT</kbd> und Start |
| Zugstraße steht, das Signal kam nie auf Fahrt | <kbd>FRT</kbd> und Start |
| Zugstraße festgelegt, der Zug fährt nicht | <kbd>HaGT</kbd> und Start, dann <kbd>FHT</kbd> und Start |
| Nur eine Weiche hängt noch | <kbd>FHT</kbd> und Weichentaste |
| Der Zug soll einen anderen Weg nehmen | <kbd>WGT</kbd> und Weiche, dann <kbd>UFGT</kbd>, Start, Ziel |
| In ein Gleis soll nichts mehr fahren | <kbd>FSpT</kbd> und Zieltaste |
| Züge sollen sich den Weg selbst stellen | <kbd>SBET</kbd> und Start |
| Zug ist da, das Gleis hinter dem Ziel blinkt noch | warten, oder <kbd>DRGT</kbd>, <kbd>FRT</kbd>, Ziel |

## FRT: Fahrstraße zurücknehmen

![FRT ist die rechte Taste](kachel:gt_ZGT-FRT)

Versuche es immer zuerst mit <kbd>FRT</kbd>. Die Taste wird nicht gezählt, und das Stellwerk lehnt ab, wenn es nicht passt.

![Rangierstraße zurücknehmen](szene:frt)

### Abgelehnt

Eine festgelegte Zugstraße nimmt <kbd>FRT</kbd> nicht zurück. Dafür gibt es <kbd>FHT</kbd>.

![FRT wird abgelehnt](szene:frt-abgelehnt)

## FHT: Fahrstraße hilfsweise auflösen

![FHT mit Zählwerk](kachel:gt_FHT)

> [!ACHTUNG]
> Nur, wenn wirklich kein Zug mehr auf der Fahrstraße fährt. Danach lassen sich die Weichen umstellen.

![Festgelegte Zugstraße auflösen](szene:fht)

### HaGT vergessen

Der häufigste Fehler. Es passiert nichts, und es wird nichts gezählt.

![HaGT vergessen](szene:fht-zu-frueh)

### Nur ein Stück

Hinter einem Zug ist eine Weiche hängen geblieben? Löse nur sie auf.

![Nur eine Weiche freigeben](szene:fht-weiche)

Mit einer [Gleistaste](tasten-gleisbild.md#gleistaste) geht das auch für einen Gleisabschnitt.

## DRGT: Durchrutschweg zurücknehmen

![DRGT ist die linke Taste](kachel:gt_DRGT-ZfLT)

Zuerst: Was ist das?

![Was ist ein Durchrutschweg?](szene:durchrutschweg)

Du willst nicht warten, bis er sich auflöst? Das geht mit drei Tasten nacheinander.

![Durchrutschweg zurücknehmen](szene:drgt)

Es klappt erst, wenn der Zug angekommen ist. Vorher brauchst du <kbd>DHT</kbd>.

## DHT: Durchrutschweg hilfsweise auflösen

![DHT mit Zählwerk](kachel:gt_DHT)

Die Einfahrt steht noch, der Zug kommt aber nicht, und du brauchst das Gleis hinter dem Ziel.

![Hilfsweise auflösen](szene:dht)

Das Signal der Einfahrt muss vorher Halt zeigen. <kbd>DHT</kbd> wird gezählt.

## UFGT: Umfahrweg

![UFGT ist die linke Taste](kachel:gt_UFGT-MGT)

Führen mehrere Wege zum Ziel, nimmt das Stellwerk den Regelweg. Ist der belegt oder gestört, geht es außen herum.

![Über den Umweg](szene:umfahrweg)

1. Lege die Weichen, an denen sich der Weg teilt, mit <kbd>WGT</kbd> in den Umweg.
2. Tippe <kbd>UFGT</kbd> allein.
3. Tippe innerhalb von 5 Sekunden Start, dann Ziel.

Die übrigen Weichen laufen von selbst mit. Wartest du zu lange, nimmt die Fahrstraße den Regelweg.

## FfrT: Gleis ohne Fahrleitung

![FfrT](kachel:gt_FfrT)

Eine E-Lok bleibt ohne Fahrleitung stehen. Darum sind solche Gleise geschützt.

![Gleis ohne Fahrleitung](szene:ohne-fahrleitung)

Welches Gleis keine Fahrleitung hat, stellst du im Editor am Ziel ein: **Betrieb**, dann **Gleis ohne Fahrleitung**. Ohne den Haken brauchst du <kbd>FfrT</kbd> nie.

## FSpT und FESpT: Fahrstraßen sperren

![FSpT links, FESpT rechts](kachel:gt_FSpT-SpUT-FESpT)

Zu einer gesperrten Taste lässt sich keine Fahrstraße einstellen, auch nicht von der Automatik. Ein roter Ring zeigt die Sperre.

![Gleis für Fahrstraßen sperren](szene:strassen-sperren)

Eine Fahrstraße, die schon liegt, bleibt liegen.

> [!BEI UNS]
> Wie diese Tasten im Vorbild genau wirken, nennen unsere Quellen nicht. So sind sie bei uns gebaut.

## SBET und SBRT: Selbststellbetrieb

![SBET](kachel:gt_SBET)
![SBRT](kachel:gt_SBRT)

Fahren immer Züge denselben Weg, kannst du ein Signal sich selbst überlassen. Jeder Zug, der darauf zufährt, stellt seine Zugstraße selbst.

![Der Zug stellt sich den Weg](szene:selbststellbetrieb)

**Wohin?** Dorthin, wohin zuletzt eine Zugstraße ab diesem Signal führte. Gab es noch keine, geht es geradeaus zum nächsten Ziel. Willst du ein anderes Ziel, stell die Zugstraße einmal von Hand ein und tippe dann <kbd>SBET</kbd> und die Starttaste.

An einem Ausfahrsignal genügt schon die Einfahrt: Sobald sie liegt, stellt sich die Ausfahrt dazu ein.

### Der Melder SB blinkt

Ein Zug wartet, aber sein Weg ist noch nicht frei. Ist er es, geht es von selbst weiter.

![Der Weg ist noch besetzt](szene:selbststell-wartet)

### Wieder selbst stellen

![Selbststellbetrieb beenden](szene:selbststell-aus)

Du kannst auch jederzeit andere Fahrstraßen einstellen, ohne ihn auszuschalten.

> [!ACHTUNG]
> Der Selbststellbetrieb braucht Gleismelder vor dem Signal. Ein gestörter Melder stellt nichts. Schalte ihn aus, wenn du an der Anlage arbeitest.
