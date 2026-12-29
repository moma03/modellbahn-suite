---
titel: Fahrstraßen
gruppe: Bedienen
reihenfolge: 30
kurz: Mit zwei Tasten einen sicheren Weg für den Zug einstellen.
---

# Fahrstraßen

Eine **Fahrstraße** ist der Weg, den ein Zug von einem Signal zu seinem Ziel nimmt. Du stellst sie mit zwei Tasten. Das Stellwerk legt die Weichen und stellt das Signal auf Fahrt, wenn der Weg sicher ist.

## Das Zwei-Tasten-Prinzip

Eine Taste allein bewirkt nichts. Das schützt vor Fehlgriffen. Einzige Ausnahme: Die Weichentaste allein zeigt kurz die Lage der Weiche.

> [!VORBILD]
> Der Fahrdienstleiter drückt beide Tasten gleichzeitig.

> [!BEI UNS]
> Du tippst die Tasten nacheinander. Die zweite Taste muss innerhalb des Zeitfensters folgen. Du stellst es in den Einstellungen ein, standardmäßig sind es 5 Sekunden.
> - Bei **Start und Ziel** tippst du zuerst den Start.
> - Bei **Gruppentaste und Elementtaste** ist die Reihenfolge egal.
> - Dieselbe Gruppentaste noch einmal nimmt sie zurück.

## Die Tasten erkennen

Die Taste am Signal heißt **Starttaste**: grau mit rotem Punkt. Am Ziel sitzt die **Zieltaste**. Das ist ein Zielsignal, ein Gleisende oder ein Prellbock.

![Hauptsignal mit Starttaste](kachel:signal-hp_O)
![Zieltaste im Gleis](kachel:zieltaste_W-O)
![Prellbock als Ziel](kachel:prellbock-ziel_W)

## Zugstraße einstellen

Eine **Zugstraße** ist für Züge. Das Signal zeigt Fahrt.

1. Tippe die **Starttaste** am Startsignal.
2. Tippe die **Zieltaste**.
3. Die Weichen laufen um. Der Melder der Ziellage blinkt gelb.
4. Stimmt alles, wird die Fahrstraße **festgelegt**: Der Festlegemelder (Quadrat) leuchtet, das Gleisband wird gelb.
5. Dann geht das Signal auf Fahrt: Hp 1, oder Hp 2, wenn der Weg abzweigt.

Vorher:

![Weg in Ruhe](kacheln:signal-hp_O,gleis_W-O,weiche_W-O-SO)

Nach dem Einstellen:

![Zugstraße: gelbes Band, Signal grün](kacheln:signal-hp_O,gleis_W-O,weiche_W-O-SO?fahrstrasse=gelb)

### Eingelaufen, aber nicht festgelegt

Fehlt etwas, läuft die Zugstraße trotzdem ein, wird aber **nicht festgelegt**: Das Signal bleibt Halt, der Festlegemelder dunkel. Im Protokoll steht, was fehlt:

- Der Weg oder der Durchrutschweg ist besetzt.
- Eine Weiche konnte nicht umlaufen, weil sie gesperrt oder besetzt ist. Ihr Verschlussmelder **blinkt**.
- Der Flankenschutz fehlt.
- Ein Gleisstück zwischen Fahrweg und Flankenschutz ist besetzt.

Behebe die Ursache und wiederhole **Start und Ziel**. Oder nimm die Fahrstraße mit <kbd>FRT</kbd> zurück.

Auch danach passt das Stellwerk auf: Fällt eine dieser Bedingungen weg, solange das Signal Fahrt zeigt, geht es sofort auf Halt.

> [!VORBILD]
> Zuerst steht die Fahrstraße auf Rangierstraßenebene (weiß). Erst wenn alles gesichert ist (Flankenschutz, Durchrutschweg, Bahnübergang geschlossen), wird sie festgelegt.

> [!BEI UNS]
> Ein Bahnübergang im Weg schließt, und das Signal wartet, bis er zu ist. Das dauert bei uns fünf Sekunden. Einen Durchrutschweg gibt es an den Signalen, an denen du ihn im Editor einträgst.

### Flankenschutz

Neben der Zugstraße kann eine Weiche oder Gleissperre stehen, über die ein Fahrzeug in die Fahrstraße rollen könnte. Das Stellwerk stellt sie so, dass sie von der Fahrstraße **wegführt**, und verschließt sie: Ihr Verschlussmelder leuchtet gelb, umstellen geht erst wieder, wenn die Fahrstraße aufgelöst ist. Zeigt ein Signal zur Fahrstraße hin Halt, deckt es die Flanke selbst.

Lässt sich ein Flankenschutzelement nicht stellen, weil es in einer anderen Fahrstraße liegt, gesperrt oder besetzt ist, wird die Zugstraße nicht festgelegt. Schützt eine Weiche schon eine andere Zugstraße, stellt sie sich um, sobald diese aufgelöst ist. Rangierstraßen haben keinen Flankenschutz. Abschalten kannst du ihn in den [Einstellungen](einstellungen.md).

### Durchrutschweg

Der **Durchrutschweg** ist ein Stück Gleis hinter dem Zielsignal. Es bleibt frei, falls ein Zug zu spät bremst. Im [Editor](editor.md) trägst du am Signal unter **Betrieb** ein, wie viele Felder er lang ist.

- Trag nur so viele Felder ein, dass er vor der ersten Weiche endet, auf der andere Züge kreuzen. Reicht er darüber, sperrt er auch deren Fahrten.
- Seine Weichen werden mit der Zugstraße gestellt und verschlossen. Er muss frei sein.
- Am Zielsignal leuchtet dann der runde **Durchrutschwegmelder**. Solange er leuchtet, ist der Durchrutschweg gesperrt.
- Steht der Zug im Zielgleis, blinkt der Durchrutschweg und löst nach 60 Sekunden auf. Die Zeit stellst du in den [Einstellungen](einstellungen.md) ein.
- Früher geht es von Hand: <kbd>DRGT</kbd>, dann <kbd>FRT</kbd>, dann die Zieltaste.
- Fährt der Zug weiter, löst er den Durchrutschweg mit auf.

### Ausfahrsperre

Hat das Ziel einen blauen Ausfahrsperrmelder, folgt kein Zug dem anderen zu früh. Der Melder leuchtet, sobald die Ausfahrt festgelegt ist, und bleibt an, bis der Zug den Abschnitt dahinter geräumt hat. Eine zweite Ausfahrt darfst du schon einstellen: Ihr Signal kommt danach von selbst.

![Ziel mit Ausfahrsperrmelder](kachel:zieltaste-aspm_W-O)

### Befehle immer senden

Beim Einstellen gehen die Stellbefehle **aller** Weichen der Fahrstraße hinaus, auch wenn der Tisch meint, sie lägen schon richtig. Hat jemand eine Weiche von Hand umgelegt, liegt sie danach wieder richtig.

## Rangierstraße einstellen

Eine **Rangierstraße** ist für Rangierfahrten. Sie darf auch in ein besetztes Gleis führen.

1. Tippe die graue **Rangierstraßentaste** am Startsignal.
2. Tippe das Ziel.
3. Das Band leuchtet **weiß**, das Signal zeigt **Sh 1**. Es fällt erst auf Halt, wenn die letzte Achse vorbei ist.

Sperrsignale unterwegs darfst du überspringen (**Überdrücken**): Sie zeigen dann auch Sh 1. An einem Hauptsignal endet die Rangierstraße.

![Rangierstraße: weißes Band](kacheln:signal-hp-sh_O,gleis_W-O,weiche_W-O-SO?fahrstrasse=weiss)

## Fahrstraße wieder auflösen

Hinter dem Zug löst sie sich bei uns mit Gleismeldern von selbst auf. Von Hand geht es mit <kbd>HaGT</kbd>, <kbd>FRT</kbd> und <kbd>FHT</kbd>. Alles dazu steht unter [Auflösen](aufloesen.md).

## Wenn es nicht klappt

Das Stellwerk sagt dir, warum eine Fahrstraße nicht zustande kommt. Die Meldungen erklärt die Seite [Störungen](stoerungen.md#meldungen-und-was-sie-bedeuten).
