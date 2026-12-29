---
titel: Adressen eintragen
gruppe: Bauen
reihenfolge: 145
oben: editor
kurz: Die Betriebsart Adressen zeigt an jedem Gerät seine Decoderadresse. Fehlende und doppelte fallen sofort auf.
---

# Adressen eintragen

Oben links im Editor gibt es die Betriebsart **Adressen**. Dort steht an jeder Weiche, jedem Signal, jeder Gleissperre und jedem Bahnübergang ein Schild mit seiner Adresse. Verschieben kannst du in dieser Betriebsart nichts. Ein Tippen wählt nur aus.

## Was die Schilder bedeuten

| Schild | Bedeutung |
|---|---|
| dunkel, mit Zahl | Adresse ist eingetragen |
| rot, **?** | noch keine Adresse |
| orange | dieselbe Adresse hat noch ein anderes Gerät |
| blau-grau gestrichelt, **virtuell** | Adresse -1: das Gerät gibt es nur im Stellwerk |
| gelb gestrichelt | ein Teil fehlt, zum Beispiel bei einer Dreiwegweiche die zweite Adresse |

Steht vor der Zahl **MM** oder **DCC**, weicht das Gerät vom Standardprotokoll ab. Mehrere Adressen stehen mit Punkt dazwischen, eine lückenlose Reihe als Bereich, etwa **9–11**.

## Schnell eintragen

1. Tippe auf **Erstes ohne Adresse**. Das Gerät wird gelb umrandet, das Eingabefeld ist bereit.
2. Gib die Adresse ein und drücke **Enter**. Der Editor springt zum nächsten Gerät ohne Adresse.
3. **Nächste freie** setzt die kleinste Adresse, die noch niemand benutzt. Bei einem Gerät mit mehreren Adressen sucht er so viele freie hintereinander.

Ein Signal mit mehr als zwei Begriffen und eine Dreiwegweiche brauchen mehrere Adressen. Gib nur die erste ein, die weiteren zählen hoch. Willst du sie einzeln festlegen, trenne sie mit Komma: `9, 14`.

Unter **Decoder und Test** findest du die Belegung und auf dem Pi die Testknöpfe. Damit prüfst du gleich, ob die Adresse stimmt.

## Die Übersicht

Ist nichts ausgewählt, zeigt das Seitenfeld alle Geräte: zuerst die doppelten, dann die ohne Adresse, dann alle belegten nach Adresse sortiert. Hier stellst du auch das **Standardprotokoll** um. Ein Tippen auf eine Zeile wählt das Gerät.

Benutze für alle Geräte dasselbe Format. Die Mobile Station kann MM und DCC bei Magnetartikeln nicht mischen, siehe [MM oder DCC](decoder.md). Ist etwas gemischt, erscheint hier eine Warnung mit dem Knopf **Alle auf MM**.

Doppelte Adressen stehen auch in der **Prüfung** (Warndreieck oben).

## Adressen im Gleisplan

Die Adressen landen auch im Gleisplan (.omrp). Der Planer zeigt sie dann im Reiter **Digital**. Beim Speichern auf dem Pi schreibt der Editor sie von selbst in den Gleisplan dort. Ist der Gleisplan auf dem Pi inzwischen neuer als der im Editor, meldet er das und lässt ihn unberührt: erst **Gleisplan übernehmen**, dann speichern. Ohne Pi legt **⋯ → Gleisplan mit Adressen herunterladen** die ergänzte .omrp-Datei ab, sofern du den Gleisplan in dieser Sitzung importiert hast. Bei einer Dreiwegweiche geht nur die erste Adresse in den Gleisplan. Protokoll, Umpolung und Decoder-Belegung bleiben im Stellwerk.

## Virtuelle Geräte (Adresse -1)

Im echten Bahnbetrieb braucht man viel mehr Signale, als auf einer Modellbahn eingebaut sind. Platziere sie trotzdem und gib ihnen die Adresse **-1** (oder tippe **v** oder **virtuell**; im Inspektor gibt es dafür den Knopf **Virtuell**). Das Gerät ist dann nur im Stellwerk da: Es hat Fahrstraßen, Begriffe, Verschluss und Anzeige wie jedes andere, aber ohne Decoder. Der Stelltisch sendet nie einen Befehl dafür. Eine virtuelle Weiche liegt sofort in ihrer Lage, ohne Laufzeit.

Virtuelle Geräte zählen als eingetragen: kein rotes Schild, keine Warnung in der Prüfung, nie doppelt, und **Nächste freie** überspringt sie. In der Übersicht stehen sie in der Gruppe **Virtuell**. Am Stelltisch sehen sie aus wie echte Signale.

Auch in den Gleisplan (.omrp) schreibt der Editor sie nicht. Der Planer kennt nur positive Adressen; was dort schon an dem Gerät steht, bleibt unberührt.

## Gleissperren und Bahnübergänge

Eine Gleissperre oder ein Bahnübergang auf einem geraden Gleisfeld bekommt hier ebenfalls eine Adresse. Grün heißt Gleissperre **ab** und Bahnübergang **geschlossen**, Rot das Gegenteil.

Wie du den Decoder dann auf diese Adresse einstellst, zeigt dir der Abschnitt **Decoder einstellen** am Gerät, siehe [Decoder einstellen](decoder.md).
