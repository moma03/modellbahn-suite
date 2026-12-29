---
titel: Anlagen und Versionen
gruppe: Technik
reihenfolge: 190
oben: einstellungen
kurz: Mehrere Anlagen vorbereiten, eine laden, Stände als Version mit Kommentar festhalten.
---

# Anlagen und Versionen

Auf dem Pi können mehrere Anlagen liegen, zum Beispiel die Anlage zu Hause, ein Modul für die Messe und ein Probeaufbau. Jede Anlage hat ihren eigenen **Gleisplan** und ihren eigenen **Stelltisch**. Die Einstellungen unter **Bedienung** gelten für alle.

Du findest alles unter **Einstellungen → Anlagen**.

## Die geladene Anlage

Es ist immer genau eine Anlage **geladen**. Mit ihr arbeiten der Stelltisch, der Editor und der Gleisplaner, auf allen Geräten. Die Startseite zeigt, welche es ist.

So wechselst du:

1. Tippe bei der Anlage, die du willst, auf **Laden**.
2. Bestätige.

Alle Stelltische zeigen danach den Stelltisch dieser Anlage. Eingestellte Fahrstraßen gehen dabei verloren. Weichen und Signale auf der Anlage bleiben, wie sie sind. Nimm danach am besten die **Grundstellung** (siehe [Störungen](stoerungen.md#grundstellung)).

> [!ACHTUNG]
> Hast du im Editor etwas geändert und nicht gespeichert, übernimmt er die neue Anlage nicht. Er meldet das. Sichere deine Änderungen dann als Datei, oder tippe auf **Vom Pi laden**. Speichern auf dem Pi lehnt er ab, damit der Stand nicht in der falschen Anlage landet.

## Neue Anlage

- **Neue Anlage** beginnt leer. Lade sie, dann zeichnest du im Gleisplaner und baust im Editor den Stelltisch.
- **Kopie anlegen** übernimmt Gleisplan und Stelltisch einer Anlage, wie sie gerade sind. Die Versionen kommen nicht mit. Gut, um etwas auszuprobieren, ohne die echte Anlage anzufassen.

Tippe auf eine Anlage, um sie aufzuklappen. Dort kannst du sie auch **umbenennen** oder **löschen**. Die geladene Anlage lässt sich nicht löschen. Löschen ist endgültig: Gleisplan, Stelltisch, Versionen und frühere Stände sind danach weg.

## Versionen

Eine Version ist ein Stand, den du dir bewusst merkst, mit einem Kommentar wie „Bahnhof Süd fertig verdrahtet“. Sie enthält den Stelltisch und den Gleisplan, wie sie in dem Moment sind.

Eine Version legst du so an:

- im Editor unter **⋯ → Speichern als Version…**: speichert und fragt nach dem Kommentar.
- im Editor nach dem normalen **Speichern**: In der Meldung steht **Als Version…**.
- unter **Einstellungen → Anlagen**, bei der Anlage: **Version festhalten…**

Die Liste zeigt alle Versionen einer Anlage, die neueste oben, mit Nummer, Kommentar und Zeit. **Wiederherstellen** macht eine Version wieder zum aktuellen Stand. Der bisherige Stand landet vorher unter den [früheren Ständen](sicherung.md). Du kannst also zurück.

> [!TIPP]
> Halte eine Version fest, bevor du viel umbaust. Versionen bleiben, bis du die Anlage löschst. Frühere Stände dagegen legt der Pi selbst an, und nur die letzten 20 bleiben.

## Versionen und frühere Stände

| | Version | Früherer Stand |
|---|---|---|
| Wer legt sie an? | du, mit Kommentar | der Pi, vor jedem Überschreiben |
| Wie oft? | wann du willst | höchstens alle zehn Minuten |
| Wie lange? | bis du die Anlage löschst | die letzten 20 je Art |
| Was ist drin? | Stelltisch und Gleisplan zusammen | Stelltisch oder Gleisplan |
