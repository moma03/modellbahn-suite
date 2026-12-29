---
titel: Auflösen
gruppe: Bedienen
reihenfolge: 60
oben: fahrstrassen
kurz: Wie eine Fahrstraße wieder frei wird – durch den Zug, nach Zeit oder von Hand.
---

# Auflösen

Eine festgelegte Fahrstraße hält ihre Weichen fest. Sie wird frei, wenn der Zug durch ist. Geht das nicht von selbst, löst du sie von Hand auf.

Die drei Tasten dafür:

![Signalhaltgruppentaste](kachel:gt_SGT-HaGT)
![Fahrstraßenrücknahmetaste](kachel:gt_ZGT-FRT)
![Fahrstraßenhilfstaste](kachel:gt_FHT)

## Durch den Zug

Das ist der Regelfall.

> [!VORBILD]
> Fährt der Zug am Startsignal vorbei, fällt das Signal auf Halt (**Signalhaltfall**). Hinter dem Zug löst die Fahrstraße Abschnitt für Abschnitt auf. Der Durchrutschweg wird erst später frei, wenn der Zug im Zielgleis steht.

> [!BEI UNS]
> Das geht mit Gleismeldern. Die Melder hängen an den Gleisabschnitten, die du im Editor festlegst ([Melder anlernen](melder.md)).
> - Wird ein Abschnitt der Fahrstraße besetzt, fällt das Startsignal auf Halt.
> - Ein Abschnitt, den der Zug besetzt hat und wieder frei meldet, gibt seine Weichen frei, der Reihe nach.
> - Wird ein Abschnitt außer der Reihe besetzt, löst er nicht von selbst auf. Nimm dann <kbd>FHT</kbd> und die Weichentaste.
> - Steht der Zug im letzten Abschnitt und ist alles davor frei, ist die Fahrstraße aufgelöst.
> - Meldet ein Melder nicht mehr, gilt sein Abschnitt als besetzt. Er löst nichts auf. Siehe [Störungen](stoerungen.md#rot-blinkend-bedeutet-unbekannt).

## Nach Zeit

Ohne Gleismelder im Weg löst die Fahrstraße nach einer Zeit auf. Du stellst sie in den Einstellungen ein, in Sekunden. 0 heißt aus.

Danach gilt die Fahrstraße als befahren:

- Die Ausleuchtung erlischt, die Weichen werden frei.
- **Das Signal bleibt auf Fahrt**, denn der Zug fährt vielleicht noch.
- Ein Druck auf die Starttaste stellt es auf Halt, ohne zweite Taste. <kbd>HaGT</kbd> und Starttaste geht auch.
- Zeigt das Signal schon Halt, beginnt die Starttaste wie immer eine neue Fahrstraße.

> [!ACHTUNG]
> Solange das Signal auf Fahrt steht, sichert keine Fahrstraße mehr den Weg. Die Weichen lassen sich umstellen.

Ist die Gleisspannung aus, wartet die Auflösung, bis wieder Strom da ist.

## Von Hand zurücknehmen mit FRT

<kbd>FRT</kbd> nimmt eine Rangierstraße oder eine noch nicht festgelegte Zugstraße zurück. Versuche es zuerst damit, denn <kbd>FRT</kbd> wird nicht gezählt.

1. Tippe <kbd>HaGT</kbd> und die Starttaste.
2. Tippe <kbd>FRT</kbd> und die Start- oder Zieltaste.

Ist die Zugstraße schon festgelegt, lehnt das Stellwerk <kbd>FRT</kbd> ab. Es nennt dir den Weg über <kbd>FHT</kbd>.

> [!HINWEIS]
> Schaltest du in den Einstellungen die Bedingung „Vor FRT und FHT muss das Signal Halt zeigen“ aus, stellen <kbd>FRT</kbd> und <kbd>FHT</kbd> das Signal selbst auf Halt.

## Hilfsweise auflösen mit FHT

<kbd>FHT</kbd> löst eine festgelegte Fahrstraße auf. Es ist eine **Hilfshandlung**: Sie hebt eine Sicherung auf und wird deshalb gezählt.

> [!ACHTUNG]
> Löse nur auf, wenn kein Zug mehr auf der Fahrstraße fährt. Das Stellwerk kann nicht wissen, ob sie noch befahren wird.

1. Tippe <kbd>HaGT</kbd> und die Starttaste. Das Signal geht auf Halt.
2. Tippe <kbd>FHT</kbd> und die Start- oder Zieltaste.

Das geht nur, solange der Zug noch nicht am Startsignal vorbei ist.

> [!VORBILD]
> Der Fdl drückt <kbd>FHT</kbd>, die Starttaste und die Zieltaste gemeinsam. Der Durchrutschweg bleibt stehen und wird mit <kbd>DHT</kbd> aufgelöst.

> [!BEI UNS]
> Start oder Ziel genügt, denn der Start bestimmt die Fahrstraße eindeutig. Das Zählwerk zählt mit, dazu <kbd>GAZ</kbd> für ganze Fahrstraßen oder <kbd>EAZ</kbd> für einzelne Elemente, wenn sie im Plan liegen. Der Durchrutschweg bleibt stehen: <kbd>DRGT</kbd>, <kbd>FRT</kbd>, Zieltaste oder hilfsweise <kbd>DHT</kbd> und Zieltaste.

### Nur ein Stück auflösen

- <kbd>FHT</kbd> und eine **Weichentaste** lösen nur diese Weiche.
- <kbd>FHT</kbd> und eine **Gleistaste** lösen nur diesen Gleisabschnitt.

Ist die Fahrstraße noch nicht festgelegt, oder ist es eine Rangierstraße, geht dasselbe mit <kbd>FRT</kbd> und wird nicht gezählt. Sind alle Elemente frei, verschwindet die Fahrstraße ganz.

## Was wann

| Situation | Was du tust |
|---|---|
| Fahrstraße falsch gewählt, noch nicht festgelegt | <kbd>HaGT</kbd> und Starttaste, dann <kbd>FRT</kbd> |
| Rangierstraße zurücknehmen | <kbd>HaGT</kbd> und Starttaste, dann <kbd>FRT</kbd> |
| Fahrstraße ist festgelegt, der Zug fährt nicht | <kbd>HaGT</kbd> und Starttaste, dann <kbd>FHT</kbd> |
| Zug ist durch, Fahrstraße bleibt stehen (Melder unbekannt) | <kbd>FHT</kbd> |
| Zug ist angekommen, der Durchrutschweg blinkt noch | warten, oder <kbd>DRGT</kbd>, <kbd>FRT</kbd> und Zieltaste |
| Nur eine Weiche freigeben | <kbd>FHT</kbd> und Weichentaste |
