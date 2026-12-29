---
titel: Verlegen
gruppe: Bauen
reihenfolge: 130
oben: editor
kurz: Teile auf den Tisch legen, Gleise verlegen lassen, kreuzen, Brücken und Tunnel.
---

# Verlegen

## Teile platzieren

Teile aus der **Ablage** ziehst du auf ein Feld. Welche Kachel passt, wählt der Editor selbst: Ob die Spitze links oder rechts liegt, folgt aus der Richtung.

Die Ablage hat unter dem Tisch eine eigene Fläche. Tisch und Ablage verschiebst und vergrößerst du getrennt: mit zwei Fingern oder mit **+**, **−** und **Ganz zeigen** in ihrer Kopfzeile. Ist die Ablage leer, ist nur die Kopfzeile zu sehen. Ein Teil legst du zurück, indem du es auf die Ablage ziehst.

Was noch nicht verlegt ist, siehst du als **Luftlinie** zwischen den Anschlüssen.

![Weiche: Abzweig unten](kachel:weiche_W-O-SO)
![Weiche: Abzweig oben](kachel:weiche_W-O-NO)

Am einfachsten ist **Ausrichten**: Das Teil dreht sich so, dass seine Anschlüsse zu den Nachbarn auf dem Tisch zeigen. Legst du ein Teil zum ersten Mal aus der Ablage auf den Tisch, richtet es sich von selbst aus. Lege also zuerst die geraden Gleise und Signale und danach die Weichen.

Passt es noch nicht, drehst du das Teil mit **Links** und **Rechts** in Schritten von 45 Grad. Bei Weichen und Kreuzungen wählst du dazu im Seitenfeld rechts den **Typ**: Die Bilder zeigen jeden Typ einmal in der jetzigen Drehung, etwa *Weiche links* und *Weiche rechts*. Bei Signalen, Gleisenden und Streckenanschlüssen wählst du den **Gleisverlauf** und darunter, was es für ihn gibt, etwa *Zieltaste*, *Richtungspfeil* oder *Signal steht links/rechts vom Gleis*. So legst du Weichen, Dreiwegweichen, Kreuzungen, Signale und Gleisenden auch schräg und senkrecht.

![Schräg: Weiche am Knick](kachel:weiche_NW-SO-O)
![Senkrecht: Weiche von oben](kachel:weiche_N-S-SW)

## Gleise verlegen

Sind beide Enden einer Verbindung platziert, legt der Editor einen Weg aus Kacheln: Geraden, Diagonalen, Knicke und Bögen.

- Er hält die Gleise möglichst in ihren Zeilen und macht wenige Knicke.
- Liegt eine Weiche auf einer Diagonalen, setzt er die schrägen Weichenkacheln.
- Verschiebst du etwas, legt er die betroffenen Wege neu. Soll ein Weg liegen bleiben, tippe ihn an und wähle **Weg fixieren**.

## Wegpunkte

Willst du ein bestimmtes Stück, zieh ein Gleisfeld auf eine neue Stelle. Der Weg muss dann der Reihe nach durch diese Felder. So entstehen S-Kurven und Umwege. Ein Wegpunkt ist eine blaue Raute. Doppelklick oder das Kreuz im Inspektor entfernt ihn.

![Knick](kachel:knick_W-SO)
![Bogen](kachel:bogen_W-S)

## Kreuzen

Findet ein Gleis keinen freien Weg, darf es ein anderes überqueren. Das untere bleibt verlegt. In einem Feld liegt nie beides übereinander.

- **Zwei gerade Gleise:** Das Feld wird eine **Überführung**. Oben das durchgehende Gleis mit Geländer, unten das unterbrochene. Beide sind befahrbar.
- **Sonst (Knick oder Bogen):** Das Feld zeigt nur das obere Gleis. Das untere ist dort unterbrochen und keine Fahrstraße kommt durch. Der Editor warnt in Orange.

![Überführung](kachel:ueberfuehrung_W-O_N-S)

Oben liegt das zuletzt verlegte Gleis. Im Inspektor der Verbindung tauschst du je Feld „nach oben“ und „nach unten“.

> [!HINWEIS]
> Ein echtes Kreuzen im Gleis ist etwas anderes: Das ist eine Kreuzung oder DKW aus dem Gleisplan, keine Überführung.

![Kreuzung](kachel:kreuzung_W-O_NW-SO)
![DKW](kachel:dkw_W-O_NW-SO)

## Brücke und Tunnel

Ein **Kunstbau** machst du je geradem Gleisfeld.

1. Tippe ein gerades Gleisfeld.
2. Wähle **Kunstbau**: Brücke (Geländer beiderseits) oder Tunnel (gestrichelte Wände).
3. Für einen längeren Tunnel markierst du mehrere Felder in einer Reihe. Die Tunnelmünder an den Enden setzt der Editor selbst. Ein einzelnes Tunnelfeld bekommt beide Münder.

![Brücke](kachel:bruecke_W-O)
![Tunnel](kachel:tunnel_W-O)
![Tunnelmund](kachel:tunnelmund_W-O)

Am Stelltisch sind es gewöhnliche Gleise mit Gleismelder.

## Ohne Gleismelder

Für eine Verbindung ohne Gleisfreimeldung tippst du sie an und wählst „ohne Gleisfreimeldung“. Sie wird dann als Kettenband gezeichnet.

![Gleis ohne Gleismelder](kachel:gleis-ohne-freimeldung_W-O)
