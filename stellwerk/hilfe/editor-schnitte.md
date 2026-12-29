---
titel: Schnitte
gruppe: Bauen
reihenfolge: 120
oben: editor
kurz: Warum ein Oval auf dem Stelltisch aufgeschnitten wird und wie der Editor es macht.
---

# Schnitte

Ein Stelltisch zeigt Gleise von **links nach rechts**. Ein Oval, ein Ring oder eine Kehrschleife passt so nicht auf den Tisch. Darum schneidest du sie auf.

## Was ein Schnitt ist

Ein **Schnitt** teilt eine Verbindung in zwei **Streckenanschlüsse** mit demselben Namen. Am rechten Rand steht zum Beispiel „Ring →“, am linken „→ Ring“.

### Das Ende ohne Pfeil

Ein Schnitt endet **ohne Pfeil**: Das Gleis läuft einfach bis zum Rand und trägt das Schild mit dem Namen. Das passt, wenn du nur ein Oval oder eine Kehrschleife aufschneidest. Es gibt dort keine Fahrtrichtung zu zeigen, denn das Gleis geht beim Partner einfach weiter.

![ohne Pfeil](kachel:anschluss-ende_O)

### Der Pfeil am Streckenanschluss

Für eine echte **Strecke zu einem anderen Bahnhof** hakst du im Seitenfeld des Anschlusses **Richtungspfeil** an. Wie die Richtungspfeile am SpDr-S60-Tisch zeigt dann ein großer Pfeil, wie die Züge an diesem Ende fahren:

- **ablaufend** – Züge verlassen hier den Tisch, die Spitze zeigt hinaus.
- **zulaufend** – Züge kommen hier herein, die Spitze zeigt ins Gleisbild.
- **eingleisig** – beides, zwei Spitzen.

![ablaufend](kachel:anschluss_O)
![zulaufend](kachel:anschluss-zu_O)
![eingleisig](kachel:anschluss-beide_O)

Der Editor wählt den Pfeil aus den Signalen dahinter: Ein Einfahrsignal gilt für die Fahrt herein, ein Ausfahrsignal dahinter mit dem Rücken zum Anschluss für die Fahrt hinaus. Der Haken gilt für beide Enden des Schnitts. Läuft das Gleis schräg aus dem Tisch, bekommt der Anschluss einen Knick, damit er an das waagerechte Gleis passt.

![mit Knick](kachel:anschluss-beide_W-NO)

Eine Zieltaste hat der Anschluss nur, wenn du sie willst: Tippe ihn an und hake im Seitenfeld **Zieltaste** an. Dann können Fahrstraßen am Anschluss enden.

> [!VORBILD]
> Am echten Tisch endet die Strecke am Rand mit einem Schild wie „nach Neustadt“.

> [!BEI UNS]
> Das Gleis bleibt **logisch durchgehend**. Fahrstraßen laufen über den Schnitt. Auf dem Tisch siehst du zwei Enden.

Schnitte trennen auch Bereiche: Schattenbahnhof, zweiter Bahnhof, ein eigener Tisch je Modul.

## Wie der Editor sie findet

Jeder Anschluss eines Teils zeigt nach West oder Ost. Bei einer Weiche zeigt die Spitze in die eine Richtung, beide Stränge in die andere. Jede Verbindung muss einen Ost-Anschluss mit einem West-Anschluss verbinden.

- Ein **Widerspruch** ist eine Kehrschleife. Dort muss ein Schnitt hin.
- Bleibt ein **Kreis in Fahrtrichtung**, ist es ein Oval oder Ring. Auch dort ist ein Schnitt nötig, mindestens einer je Kreis.

Der Editor schlägt den Schnitt auf der längsten Verbindung ohne Teile vor, möglichst weit weg vom Bahnhof.

## Schnitte setzen

1. Lass den Editor Schnitte vorschlagen.
2. Prüfe jeden Vorschlag. Verschiebe oder entferne ihn, wenn die Stelle schlecht ist.
3. Setze weitere Schnitte von Hand, wenn du den Tisch teilen willst.

Wird der Schnitt einer Kehrschleife entfernt, liegt sie als U auf der Seite.
