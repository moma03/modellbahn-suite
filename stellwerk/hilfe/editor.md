---
titel: Editor
gruppe: Bauen
reihenfolge: 110
kurz: Aus dem Gleisplan wird der Stelltisch. Hier legst du die Felder, ordnest die Gleise und probierst alles aus.
---

# Editor

Der Editor baut aus dem Gleisplan einen **Spurplan**: den Stelltisch, der in Tischfelder aufgeteilt ist. Das ist wie bei einer Platine, die aus dem Schaltplan entsteht.

- Der **Gleisplan** (Schaltplan) sagt, was womit verbunden ist.
- Der **Spurplan** (Platine) sagt, wo jedes Feld auf dem Tisch liegt.

Der Editor hat drei Betriebsarten: **Bauen**, **Melder** und **Probebetrieb**.

## Gleisplan übernehmen

1. Öffne den Editor.
2. Tippe auf **Gleisplan übernehmen**. Der Editor liest den Gleisplan vom Pi. Ist schon ein Spurplan da, findest du das unter **Gleisplan → Gleisplan vom Pi übernehmen**.

Änderst du den Gleisplan später, meldet sich der Editor mit einem Hinweis. Tippe dort auf **Übernehmen**: Was du schon gelegt hast, bleibt an seinem Platz, neue Teile landen in der **Ablage**. Ein Bericht zeigt, was dazukam und was wegfiel. **Rückgängig** stellt den alten Stand wieder her.

## Der Ablauf

1. **Schnitte setzen.** Ein Stelltisch zeigt Gleise von links nach rechts. Ein Ring muss aufgeschnitten werden. Siehe [Schnitte](editor-schnitte.md).
2. **Platzieren.** Tippe auf **Alles anordnen**, dann legt der Editor alle Teile auf den Tisch, und du schiebst sie zurecht. Oder du ziehst sie selbst aus der Ablage auf Felder: zuerst die Strecken an den Rand.
3. **Verlegen.** Der Editor legt die Gleise zwischen den Teilen selbst. Siehe [Verlegen](editor-verlegen.md).
4. **Feinarbeit.** Beschriftungen, Bahnsteige, Pfeile, Gruppentasten. Siehe [Felder](editor-felder.md).
5. **Prüfen.** Der Editor sagt dir, was noch fehlt.
6. **Probebetrieb.** Der Tisch läuft wie später. Jeder Befehl steht im Protokoll.

## Auswählen und ändern

Tippe auf ein Feld oder ein Teil. Unter dem Tisch erscheint eine Leiste mit Aktionen; sie schiebt die Ablage nach unten und verdeckt nichts:

| Aktion | Was sie tut |
|---|---|
| Ausrichten | dreht das Teil so, dass seine Anschlüsse zu den Nachbarn auf dem Tisch zeigen |
| Links, Rechts | dreht das Teil um 45 Grad gegen oder im Uhrzeigersinn |
| Tauschen | tauscht bei einer Weiche den geraden und den abzweigenden Strang in der Zeichnung |
| Umkehren | kehrt die Fahrtrichtung durch das Teil um |
| Ablage | nimmt das Teil vom Tisch zurück |

Bei einer einzelnen Weiche oder Kreuzung wählst du im Seitenfeld die **Bauform** als Bild, zum Beispiel *Weiche* oder *Außenbogenweiche*. Darunter stellst du unabhängig davon ein, ob der **Abzweig nach links** geht, welche **Ausführung** sie hat (gewöhnlich, Schlüsselweiche, Anschlussweiche, Schutzweiche) und ob sie **Gleismelder** hat. Gedreht wird mit **Links** und **Rechts** darüber. Bei Signalen und Gleisenden heißt die Wahl **Lage am Gleis** oder **Form und Lage**. Hast du mehrere Teile gewählt, stehen **Spiegeln** und **Form** in der Leiste.

**Mehrere wählen** schaltet die Mehrfachauswahl ein. Dann tippst du Felder an, und die Aktionen gelten für alle. Auf einem Rechner ziehst du dafür einen Rahmen auf.

Mit zwei Fingern verschiebst und vergrößerst du den Plan.

**Rückgängig** (der Pfeil oben) nimmt den letzten Schritt zurück, der Pfeil daneben holt ihn wieder.

> [!HINWEIS]
> Beim Tauschen ändert sich nur die Zeichnung. Die Befehle an den Decoder folgen weiter dem Gleisplan.

## Die Prüfung

Das Warndreieck oben zeigt, wie viele Punkte noch offen sind. Tippe darauf für die Liste. Der Editor prüft wie ein Platinenprogramm:

- Alles ist platziert und verlegt, nichts überlappt.
- Jeder Schnitt hat beide Enden auf dem Tisch.
- Jede Weiche und jedes Signal hat eine Adresse, keine Adresse ist doppelt.
- Die Fahrtrichtung jedes Signals passt zu seinem Gleis.

Darunter stehen Vorschläge zu [Signalen und Tempo](editor-signale.md).

## Adressen und Decoder

- Am schnellsten geht es in der Betriebsart **Adressen**: Dort steht an jedem Gerät seine Adresse, fehlende und doppelte fallen auf. Siehe [Adressen eintragen](editor-adressen.md).
- Im Bauen stellst du Adresse und Protokoll je Element im Seitenfeld ein.
- Schaltet ein Weichenantrieb andersherum, setzt du bei der Weiche **Rot/Grün tauschen**.
- Ein Signal hat eine **Belegung**: Welcher Begriff gehört zu welcher Adresse und zu Rot oder Grün. Sie ist nach Märklin voreingestellt. Du kannst sie je Signal ändern.
- Auf dem Pi gibt es **Testknöpfe**: je Weichenlage und je Signalbegriff einer. Sie schalten sofort an der Anlage, genau das, was der Stelltisch senden würde.

## Probebetrieb

Im **Probebetrieb** testest du den Spurplan wie am Stelltisch, mit denselben Tasten und derselben Leiste. Die Befehle an die Gleisbox stehen im Protokoll, gesendet wird nichts.

- **Zug** und dann ein Gleis antippen stellt einen Zug auf. Auf einem Signalfeld steht er vor dem Signal.
- Der Zug fährt los, sobald sein Signal Fahrt zeigt, so wie die Weichen liegen. Vor Haltsignalen, falsch liegenden Weichen und anderen Zügen hält er. Hinter ihm löst sich die Fahrstraße auf.
- **Automatik** stellt die Fahrstraßen selbst ein und wendet Züge am Gleisende. Steht noch kein Zug auf dem Tisch, stellt sie zwei auf. Führt von einem Signal keine Fahrstraße weg, fährt der Zug auf Befehl langsam weiter.
- Unten links steht für jeden Zug, was er gerade tut. Dort wechselst du seine Fahrtrichtung oder nimmst ihn weg.
- **Tempo** lässt die Züge schneller fahren, **Besetzt setzen** belegt ein Feld von Hand.

## Speichern

Tippe auf **Speichern**. Ein Punkt auf dem Knopf heißt: Es gibt Änderungen, die noch nicht auf dem Pi sind. Der Stelltisch zeigt ihn dann sofort.

Der Editor speichert immer in die geladene Anlage. Willst du dir einen Stand merken, nimm **⋯ → Speichern als Version…** und schreib dazu, was neu ist. Siehe [Anlagen und Versionen](anlagen.md).

## Melder

Die Betriebsart **Melder** legt Gleisabschnitte fest und lernt die Gleismelder an. Siehe [Melder](melder.md).
