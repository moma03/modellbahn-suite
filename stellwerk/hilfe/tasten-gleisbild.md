---
titel: Tasten im Gleisbild
gruppe: Bedienen
reihenfolge: 71
oben: gruppentasten
kurz: Die Tasten und Felder im Gleis, jede mit einer Vorführung.
---

# Tasten im Gleisbild

Diese Tasten sitzen direkt im Gleis. Allein bewirken sie fast nie etwas: Sie sagen, **welches** Element gemeint ist.

Am Stelltisch kommst du schnell hierher: Tippe unten rechts auf das Fragezeichen und dann auf ein Feld.

## Starttaste am Hauptsignal

Grau mit rotem Punkt. Hier beginnt eine **Zugstraße**. Führt eine Fahrstraße auf das Signal zu, ist dieselbe Taste ihr Ziel.

![Zugstraße einstellen](szene:zugstrasse)

Danach fährt der Zug, und die Fahrstraße löst sich hinter ihm auf.

![Der Zug fährt](szene:zugfahrt)

### Das Signal kommt nicht

Eine Bedingung fehlt. Die Fahrstraße läuft ein, das Signal bleibt aber auf Halt. Behebe die Ursache und wiederhole Start und Ziel.

![Eine gesperrte Weiche verhindert die Fahrt](szene:nicht-festgelegt)

### Weichen daneben laufen mit

Das ist der Flankenschutz. Er hält Fahrzeuge aus dem Nachbargleis fern.

![Flankenschutz](szene:flankenschutz)

### Nur eine Taste getippt

Halb so wild: Nach dem Zeitfenster ist die erste Taste vergessen. Im Betrieb sind es 5 Sekunden, einstellbar in den [Einstellungen](einstellungen.md).

![Zweite Taste vergessen](szene:zeitfenster)

Mehr dazu: [Fahrstraßen](fahrstrassen.md).

## Zieltaste

Grau mit rotem Punkt, ohne Signal daneben: im Gleis, am Gleisende oder am Prellbock. Hier endet eine Zugstraße. Tippe sie **nach** dem Start.

![Zieltaste im Gleis](kachel:zieltaste_W-O)
![Gleisende mit Zieltaste](kachel:streckenende_O)
![Prellbock als Ziel](kachel:prellbock-ziel_O)

Hat ein Gleisende keine Taste, kann dort keine Fahrstraße enden. Im [Editor](editor-felder.md) wählst du ein Feld mit Zieltaste.

### Zieltaste mit Ausfahrsperrmelder

Der blaue Melder sagt: Eine Ausfahrt ist eingestellt, oder auf der Strecke fährt noch ein Zug. Stellst du schon die nächste Ausfahrt ein, wartet ihr Signal von selbst.

![Der nächste Zug wartet](szene:ausfahrsperre)

### Übergangstasten

Sie sitzen dort, wo dein Stellbereich endet. Du benutzt sie wie eine Zieltaste, die ganz graue nur für Rangierstraßen.

![Übergangstasten für Rangierfahrten](kachel:uebergang-r_W-O)

## Rangierstraßentaste

Ganz grau, ohne Punkt. Sie ist Start und Ziel für Rangierfahrten.

![Rangierstraße einstellen](szene:rangierstrasse)

Sperrsignale haben nur diese Taste.

![Rangieren ab dem Sperrsignal](szene:sperrsignal)

### Wagen abholen

Eine Rangierstraße darf in ein besetztes Gleis führen. Eine Zugstraße nicht.

![In ein besetztes Gleis](szene:besetztes-ziel)

Zurück nimmst du sie mit [FRT](tasten-fahrstrassen.md#frt-fahrstrasse-zuruecknehmen).

## Weichentaste

Schwarz und klein, in der Mitte der Weiche. Allein zeigt sie die Lage:

![Lage ablesen](szene:weiche-lage)

Zusammen mit einer blauen Gruppentaste:

| Du willst | Taste |
|---|---|
| umstellen | [WGT](tasten-weichen.md#wgt-weiche-umstellen) |
| sperren | [WSpT](tasten-weichen.md#wspt-weiche-sperren) |
| entsperren | [WESpT](tasten-weichen.md#wespt-weiche-entsperren) |
| umstellen, obwohl besetzt | [WHT](tasten-weichen.md#wht-besetzte-weiche-umstellen) |

## Dreiwegweiche

Sie hat drei Lagen, aber nur eine Taste. Jedes <kbd>WGT</kbd> stellt sie eine Lage weiter.

![Dreimal WGT](szene:dreiweg)

## Schlüsselweiche

Eine Handweiche. Am Tisch gibst du nur den Schlüssel frei, der Rangierer stellt sie vor Ort. Bei uns spielst du beide Rollen.

![Schlüssel freigeben und Weiche stellen](szene:schluesselweiche)

Zum Schluss muss der Schlüssel zurück: Weiche in die Grundstellung, dann die Weichentaste allein. Solange er fehlt, geht kein Signal über diese Weiche auf Fahrt.

## Kreuzungsweiche

Zwei Gleise kreuzen sich, und ein Zug kann von einem auf das andere wechseln.

![Kreuzungsweiche umstellen](szene:dkw)

## Kreuzung und Überführung

Auf einer Kreuzung treffen sich zwei Gleise. Darum geht immer nur eine Fahrstraße.

![Nur einer darf](szene:kreuzung)

Bei einer Überführung liegt ein Gleis über dem anderen. Beide Züge dürfen gleichzeitig fahren.

![Beide dürfen](szene:ueberfuehrung)

## Gleissperre

Aufgelegt hält sie Wagen auf, die wegrollen. Abgelegt ist das Gleis befahrbar. Du bedienst sie wie eine Weiche.

![Auflegen und ablegen](szene:gleissperre)

Eine Fahrstraße durch das Gleis legt sie selbst ab.

## Gleistaste

Sie steht für einen Gleisabschnitt. Du brauchst sie, wenn eine Fahrstraße nur dort hängen geblieben ist.

![Nur einen Abschnitt freigeben](szene:gleistaste)

## Bahnübergang

Er schließt mit jeder Fahrstraße, die darüber führt. Solange er schließt, blinkt er und das Signal bleibt auf Halt.

![Bahnübergang](szene:bahnuebergang)

Von Hand geht es auch, mit den [gelben Tasten](tasten-weitere.md#et-und-hat-schliessen-und-oeffnen).

Ein Feld nur mit Straße verlängert das Zeichen. Die Gruppenfelder für ferne Bahnübergänge sind bei uns nur zur Ansicht da.

## Gleis und Farben

| Farbe | Bedeutung |
|---|---|
| dunkel | frei, keine Fahrstraße |
| gelb | Zugstraße |
| weiß | Rangierstraße |
| rot | besetzt |
| rot blinkend | der Melder antwortet nicht, das Gleis gilt als besetzt |

![Rot heißt besetzt](szene:besetzt)

Rot blinkt es ohne Zug? Siehe [Störungen](stoerungen.md#rot-blinkend-bedeutet-unbekannt).

## Richtungspfeile

Sie sind aufgedruckt und zeigen, wie ein Streckengleis befahren wird. Bedient wird hier nichts. Das Stellwerk erkennt an ihnen das [Gegengleis](#zusatzanzeiger).

| Feld | Bedeutung |
|---|---|
| ![](kachel:pfeil-ab_W-O) | Ausfahrt: Züge fahren von dir weg |
| ![](kachel:pfeil-zu_W-O) | Einfahrt: Züge kommen zu dir |
| ![](kachel:pfeil-eingleisig_W-O) | eingleisig: beide Richtungen, geregelt durch die [Erlaubnis](tasten-modellbahn.md#eagt-erlaubnis-abgeben) |

Manche tragen zusätzlich ein Signalzeichen. Das ist auch nur aufgedruckt.

## Brücke und Tunnel

Zeichen zur Orientierung. Im Tunnel ist der Gleismelder besonders wichtig, denn den Zug siehst du nicht.

![Brücke](kachel:bruecke_W-O)
![Tunnel](kachel:tunnel_W-O)
![Tunnelmund](kachel:tunnelmund_W-O)

## Schutzgleissperre

Sie gehört zu einer Schlüsselweiche und wird vor Ort bedient. Am Tisch ist sie nur ein Zeichen.

![Schutzgleissperre](kachel:schutzgleissperre_W-O)

## Gleisbezeichnung und Zugnummer

![Gleisbezeichnung mit Sperrmelder](kachel:gleisbezeichnung_W-O)
![Zugnummernfeld](kachel:zugnummer_W-O)

Die Gleisbezeichnung nennt den Namen des Gleises. Ihr Sperrmelder bleibt bei uns dunkel. Ein Gleis sperrst du mit [FSpT](tasten-fahrstrassen.md#fspt-und-fespt-fahrstrassen-sperren).

Das Zugnummernfeld bleibt leer. Die Gleismelder erkennen einen Zug, aber nicht welchen.

## Relaisblock

Im Vorbild sichert er ein Streckengleis zwischen zwei Bahnhöfen: Der Nachbar meldet, dass ein Zug kommt oder angekommen ist. Bei uns gibt es keinen Nachbarn, darum sind die Felder nur zur Ansicht da.

![Relaisblock eingleisig](kachel:relaisblock-eingleisig_W-O)

## Zusatzanzeiger

Sie gehören zum Hauptsignal daneben und leuchten nur, wenn sie dem Lokführer etwas zu sagen haben. Du bedienst sie nicht.

| Feld | Name | Was der Lokführer erfährt | Leuchtet |
|---|---|---|---|
| ![](kachel:anzeiger-zs2_O) | Zs 2 | Richtung, als Buchstabe | mit jeder Zugstraße |
| ![](kachel:anzeiger-zs3_O) | Zs 3 | Geschwindigkeit ab hier, 4 heißt 40 km/h | wenn der Weg über den Bogen einer Weiche führt oder an einem Zugdeckungssignal endet |
| ![](kachel:anzeiger-zs3v_O) | Zs 3v | Geschwindigkeit ab dem nächsten Signal | wenn das nächste Signal Langsamfahrt zeigt |
| ![](kachel:anzeiger-zs45_O) | Zs 4/5 | langsamer oder schneller fahren | mit jeder Zugstraße |
| ![](kachel:anzeiger-zs6_O) | Zs 6 | Der Zug fährt auf das Gegengleis | wenn die Zugstraße dorthin führt |

![Regelgleis und Gegengleis](szene:gleiswechsel)

Woher weiß das Stellwerk, welches das Gegengleis ist? Züge fahren rechts. Liegen zwei Streckenenden nebeneinander, ist in Fahrtrichtung das rechte das Regelgleis. Ist es bei dir anders, tipp im Editor auf das Streckenende und wähle unter **Betrieb** das Regelgleis oder das Gegengleis. Auch [Richtungspfeile](#richtungspfeile) auf der Strecke gehen vor.
