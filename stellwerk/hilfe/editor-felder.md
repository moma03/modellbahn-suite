---
titel: Felder ausstatten
gruppe: Bauen
reihenfolge: 140
oben: editor
kurz: Beschriftungen, Bahnsteige, Pfeile, Gruppentasten und Sonderfelder.
---

# Felder ausstatten

Zum fertigen Tisch gehören mehr als Gleise. Tippe ein Feld an, dann bekommt es hier seine Ausstattung.

## Beschriftung

Eine **Beschriftung** ist ein weißes Schild. Der Text darf mehrzeilig sein, bis zu fünf Zeilen, und mehrere Felder breit.

![Beschriftung](kachel:beschriftung?text=Bahnhof%20Altdorf)

## Bahnsteig

Ein Gleisfeld kann einen **Bahnsteig** tragen: oben, unten oder beiderseits. Am senkrechten Gleis links oder rechts.

![Bahnsteig oben](kachel:gleis_W-O?bahnsteig=oben)
![Bahnsteig unten](kachel:gleis_W-O?bahnsteig=unten)
![Bahnsteig beiderseits](kachel:gleis_W-O?bahnsteig=beide)

Für einen ganzen Bahnhof geht es schneller mit dem **Pinsel** unten rechts: Wähle in der Leiste, was du malen willst (Bahnsteig oben, unten, beide, links, rechts, Brücke, Tunnel, Farbe oder Radierer), und wische über die Felder. Malst du oben über einen Bahnsteig unten, wird daraus ein Bahnsteig auf beiden Seiten. Brücke und Tunnel gibt es nur auf geraden Gleisen. Jeder Strich ist ein Schritt für **Rückgängig**. **Fertig** oder Esc beendet das Malen.

## Feldfarbe

Jedes Feld kann eine eigene **Feldfarbe** bekommen, etwa um Bahnhofsteile oder Gleisgruppen abzusetzen. Tippe ein Feld an und wähle im Seitenfeld eine Farbe, oder markiere mehrere Felder und färbe sie gemeinsam. Für Flächen nimmst du den **Pinsel**: Die Farben stehen dort ganz links. **Tischgrau** nimmt nur die Farbe weg, der **Radierer** auch Bahnsteig und Kunstbau.

## Richtungspfeile

Ein aufgedruckter **Pfeil** zeigt nach links, nach rechts oder beide Richtungen. Er sitzt oben, in der Mitte oder unten im Feld.

![Pfeil nach rechts](kachel:gleis_W-O?pfeil=O)
![Pfeil nach links, unten](kachel:gleis_W-O?pfeil=W&pfeillage=unten)
![Pfeil in beide Richtungen, Mitte](kachel:gleis_W-O?pfeil=WO&pfeillage=mitte)

## Ausstattung eines geraden Gleisfeldes

Ein gerades Gleisfeld nimmt jedes Ausstattungsfeld der SMF-Liste an, jeweils mit eigenem Namen. Du tippst zuerst die Grundform an, etwa *Gleissperre*; die Liste darüber ordnet sie nach Gruppen. Ganz oben siehst du immer, wie das Feld auf dem Tisch aussieht. Darunter schaltest du die Zusätze an und aus, zum Beispiel *abzweigend*, *ohne Gleismelder*, *unten* oder *gespiegelt*. Genauso wählst du bei einem Signal die **Signalform**: Grundform *Hauptsignal*, dazu *mit Vorsignal*, *Kennlicht* oder *Mastverlängerung*.

Die Grundformen:

- Gleistaste, Gleisbezeichnung, Zugnummer
- Zieltasten und Richtungspfeile
- Erlaubnisfeld und Übergangstasten (Streckenblock)
- Relaisblock
- Bahnübergänge
- Gleissperren

![Gleistaste](kachel:gleistaste_W-O)
![Gleisbezeichnung](kachel:gleisbezeichnung_W-O)
![Zugnummer](kachel:zugnummer_W-O)
![Zieltaste](kachel:zieltaste_W-O)
![Erlaubnisfeld](kachel:erlaubnis_W-O)
![Bahnübergang](kachel:bue-schranke1_W-O)

### Rangierziel auf ein Gleis setzen

Ein Rangierziel macht ein Gleisstück zum Ziel von Rangierstraßen, etwa mitten in einem Abstellgleis. Zugstraßen enden dort nicht. Die Taste ist grau ohne Punkt, wie die Rangierstraßentaste am Sperrsignal. Daneben steht die Rangierhalttafel Ra 10, schwarz längs des Gleises wie ein Signal. Unter **Ausstattung** legst du sie mit **Tafel andere Seite** auf die andere Gleisseite und drehst mit **Richtung umkehren**, für welche Fahrtrichtung sie gilt.

1. Tippe das Gleis an der Stelle an, wo das Ziel hin soll.
2. Tippe in der Leiste unten auf **Rangierziel**. Noch einmal getippt, ist es wieder weg.

Das geht auf geraden, schrägen und senkrechten Gleisen. Den Namen (R1, R2 …) änderst du im Seitenfeld unter **Feld bearbeiten**. Soll auch eine Zugstraße dort enden, wähle dort unter **Ausstattung** die **Zieltaste** (mit rotem Punkt).

Im Stelltisch: Rangierstraßentaste am Startsignal, dann die Taste des Rangierziels.

![Rangierziel](kachel:rangierziel_W-O)
![Rangierziel schräg](kachel:rangierziel_NW-SO)
![Rangierziel senkrecht](kachel:rangierziel_N-S)

## Melder und Anzeigen

Die Melder gehören zu den Kacheln und leuchten von selbst. Einige Felder sind nur Anzeige:

- Das **Zugnummernfeld** zeigt, welcher Zug da steht.
- Das **Erlaubnisfeld** zeigt, wer die Erlaubnis für ein eingleisiges Stück hat. Mit <kbd>EaGT</kbd> und der Erlaubnisabgabetaste gibst du sie ab. Noch einmal holt sie zurück. Der Pfeil muss vom Bahnhof weg zeigen: In diese Richtung gibt es ohne Erlaubnis keine Zugstraße.
- Eine **Gleistaste mit Gleisverschlussmelder** zeigt, dass ein Gleisabschnitt in einer Fahrstraße verschlossen ist. <kbd>FHT</kbd> und diese Taste lösen den Abschnitt.

## Gruppentasten

Gruppentasten legst du einzeln oder als **Standardreihe** unter den Spurplan: <kbd>WGT</kbd>, <kbd>HaGT</kbd>, <kbd>FHT</kbd>, <kbd>STOP</kbd> und <kbd>GO</kbd> und mehr. Welche Taste was tut, steht unter [Gruppentasten](gruppentasten.md).

Normalerweise stehen sie am Stelltisch oben in einer Leiste. Mit dem Haken **nur im Spurplan** bleibt ein Feld dort, wo du es hingelegt hast. Der Haken geht auch für mehrere markierte Felder auf einmal.

Einzeln: Tippe ein freies Feld an. Unter **Inhalt** wählst du in der Liste die Gruppe – *Weichen*, *Signale*, *Fahrstraßen*, *Stromversorgung* und so weiter – und tippst dann das Feld an. *Allgemein* enthält **leer** und **Beschriftung**.

![WGT](kachel:gt_WGT)
![HaGT](kachel:gt_SGT-HaGT)
![FHT](kachel:gt_FHT)
![STOP und GO](kachel:gt_STOP-GO)

## Welche Felder gehen

| Feld | Bedienbar |
|---|---|
| Weichen-Sonderformen, Gleissperren | wie eine Weiche |
| Gleistaste mit Gleisverschlussmelder | <kbd>FHT</kbd> löst den Abschnitt |
| Erlaubnisfeld | Erlaubnis abgeben und holen |
| Zieltasten und Übergangstasten | als Ziel einer Fahrstraße |
| Bahnübergänge mit Gleis | schließen mit der Fahrstraße |
| Bahnhofstaste, Zugnummernfeld, Relaisblock, die übrigen Gruppentasten | nur Anzeige |
