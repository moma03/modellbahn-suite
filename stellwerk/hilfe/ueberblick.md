---
titel: Überblick
gruppe: Erste Schritte
reihenfolge: 20
kurz: Was das Stellwerk ist, was es kann und wo du was findest.
---

# Überblick

Das Stellwerk ist ein Stelltisch im Stil des Siemens-Drucktastenstellwerks SpDrS60, den du mit dem Finger bedienst. Er stellt die echte Anlage: Weichen, Signale, Fahrstraßen. Er läuft auf dem Raspberry Pi an der Märklin-Gleisbox.

## Die Bereiche

Oben in der Leiste (am Telefon unten) wechselst du den Bereich.

| Bereich | Wofür |
|---|---|
| Start | Der Einstieg, von hier kommst du überall hin. |
| Stelltisch | Hier bedienst du die Anlage. |
| Editor | Hier baust du aus dem Gleisplan den Stelltisch. |
| Gleisplan | Hier zeichnest du die Gleise und trägst die Adressen ein. |
| Hilfe | Diese Seiten |
| Einstellungen | Anlagen, Netzwerk, Bedienung, Darstellung, Gleisbox, Sicherung |

## Der Weg vom Plan zum Zug

1. Du zeichnest den **Gleisplan**.
2. Der **Editor** macht daraus den Stelltisch.
3. Am **Stelltisch** stellst du Fahrstraßen.
4. Die MS2 fährt den Zug.

## Der Stelltisch im Vorbild

Im Original sitzt ein Fahrdienstleiter, kurz Fdl, vor einem Tisch mit Drucktasten. Ein Stück Gleisbild besteht aus **Tischfeldern**. Jedes Feld hat Tasten und Melder (Leuchten). Hier siehst du ein paar davon.

![Gleis](kachel:gleis_W-O)
![Weiche](kachel:weiche_W-O-SO)
![Hauptsignal](kachel:signal-hp_O)
![Prellbock](kachel:prellbock_W)

Die Kacheln auf diesen Seiten sind echte Tischfelder in kleiner Form. Auf der Seite [Kacheln](kacheln.md) findest du alle.

## Die wichtigste Regel

Eine Taste allein bewirkt nichts. Jede Handlung braucht zwei Tasten. Das heißt **Zwei-Tasten-Prinzip**. Mehr steht unter [Fahrstraßen](fahrstrassen.md#das-zwei-tasten-prinzip).

## Im Vorbild und bei uns

Auf den Seiten findest du zwei Arten von Kästen.

> [!VORBILD]
> So macht es die Bahn.

> [!BEI UNS]
> So macht es dieses Stellwerk. Es vereinfacht manches.

## Wo das Stellwerk rechnet

> [!BEI UNS]
> Die Stellwerkslogik läuft auf dem Pi in einem eigenen Prozess (Node). Nur der Pi schickt Befehle an die Gleisbox. Ein Tablet meldet dem Pi seine Tastendrücke und zeichnet den Zustand, den der Pi zurückschickt. Fällt der Prozess aus, startet ihn der Pi neu und gibt ihm den bekannten Zustand der Anlage wieder. Ohne Node im Image rechnet weiter der Browser (Einstellung `--stellwerk` des Servers).

## Hilfe benutzen

- Am Stelltisch: Tippe unten rechts auf das Fragezeichen und dann auf eine Taste oder ein Feld. Ein Fenster führt vor, was es tut.
- Mit dem Suchfeld findest du jedes Wort in der Hilfe.
- Am iPad im Hochformat öffnest du mit **Inhalt** die Liste aller Seiten.
- Unten auf jeder Seite blätterst du zur nächsten.
- Die Seiten sind Textdateien. Du kannst sie selbst ändern: [Hilfe bearbeiten](hilfe-bearbeiten.md).
