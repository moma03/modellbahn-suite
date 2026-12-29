---
titel: Gleisplan zeichnen
gruppe: Bauen
reihenfolge: 100
kurz: Im Gleisplaner legst du Gleise, Weichen und Signale und trägst die Adressen ein.
---

# Gleisplan zeichnen

Der **Gleisplan** ist die Zeichnung deiner Anlage von oben. Daraus macht der [Editor](editor.md) später den Stelltisch. Du öffnest ihn oben unter **Gleisplan**.

> [!HINWEIS]
> Der Gleisplaner ist ein eigenes Modul der Suite (OpenModelRailwayPlanner). Seine Oberfläche ist englisch. Ist das Modul nicht dabei, fehlt **Gleisplan** hier; eine Datei `.omrp` öffnest du dann im [Editor](editor.md).

## Speichern

Du musst nichts speichern. Der Gleisplan liegt automatisch auf dem Pi. Du findest ihn von jedem Gerät aus wieder. Hat ihn inzwischen ein anderes Gerät geändert, fragt der Planer, welcher Stand gelten soll. Eine Datei zum Mitnehmen oder zur Sicherung bekommst du unter [Sicherung](sicherung.md).

## Die Leiste oben

Die Leiste oben zeigt die Aufgabe. Das Feld links daneben folgt ihr.

| Aufgabe | Wofür |
|---|---|
| board | die Grundplatte: Rechteck, Oval, Kreis oder Eckpunkte |
| track | die Gleisbibliothek |
| signals | die Signalbibliothek |
| catenary | Fahrleitung |
| digital | die Adressen der Decoder |
| test | der Testzug |
| files | Datei, Stückliste |
| settings | Raster, Darstellung der Signale |

## Gleise legen

1. Wähle **track**.
2. Wähle das System, zum Beispiel Märklin C-Gleis.
3. Tippe auf ein Stück in der Liste. Es hängt sich an das hervorgehobene Ende.
4. Tippe noch einmal. So legst du eine ganze Strecke, ohne zu zeichnen.
5. Tippe auf das orange Ende, um eine weitere Kopie des Stücks zu legen.

Wenn ein Stück auf ein freies Ende trifft, schließt sich der Kreis von selbst.

Stücke bewegst du durch Ziehen. Ein Doppelklick wählt die ganze zusammenhängende Strecke. Mit der Taste `?` zeigt der Planer alle Kurzbefehle.

## Mit den Fingern

- Ein Finger zieht Stücke und wählt aus.
- Zwei Finger verschieben den Plan. Auseinanderziehen vergrößert.
- Für mehrere Stücke schaltest du in der Werkzeugleiste die Mehrfachauswahl ein und tippst sie nacheinander an.

## Signale setzen

1. Wähle **signals**.
2. Ziehe ein Signal aufs Gleis. Es rastet am nächsten Gleis ein.
3. Tippe das Signal an. Eine kleine Karte zeigt, auf welcher Seite es steht, in welche Richtung es zeigt und womit es verdrahtet ist.

## Adressen eintragen

Jede Weiche und jedes Signal hat eine Adresse im Decoder. Du trägst sie unter **digital** ein. Ein Signal mit mehr als zwei Begriffen hat eine Liste von Adressen.

Das Format (MM oder DCC) stellst du später im Editor je Element ein, denn der Planer speichert nur die Zahl.

## Prüfen

Der Planer prüft den Plan. Ein Zähler in der Ecke zeigt, wie viel er gefunden hat. Gefunden werden zum Beispiel zu enge Radien oder ein Signal, das nichts steuert.

## Weiter

Öffne den [Editor](editor.md) und übernimm den Gleisplan.
