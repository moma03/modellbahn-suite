---
titel: Signale
gruppe: Bedienen
reihenfolge: 40
kurz: Was die Signale zeigen und wie du sie auf Halt stellst.
---

# Signale

Ein Signal geht nur auf Fahrt, wenn eine [Fahrstraße](fahrstrassen.md) festgelegt ist. Du stellst es nicht direkt auf Fahrt, sondern über Start und Ziel.

## Die Begriffe

| Kürzel | Bedeutung |
|---|---|
| Hp 0 | Halt |
| Hp 1 | Fahrt |
| Hp 2 | Langsamfahrt (der Weg zweigt ab) |
| Vr 0 / Vr 1 / Vr 2 | Vorsignal: Halt / Fahrt / Langsamfahrt erwarten |
| Sh 0 / Sh 1 | Sperrsignal: Halt / Rangierfahrt erlaubt |
| Zs 1 | Ersatzsignal, siehe [Ersatzsignal](ersatzsignal.md) |

## Die Melder am Tisch

- **Haltmelder** (rot) und **Fahrtmelder** (grün) zeigen Hp 0 und Hp 1. Hp 1 und Hp 2 sind am Tisch nicht zu unterscheiden.
- Blinkt ein Melder, ist das Signal gestört.
- Der **Sh 1-Melder** ist ein weißer schräger Balken.
- Der **Ersatzsignalmelder** ist ein Dreieck im Kreis.

Ein Signal im Zustand Halt und eines auf Fahrt:

![Hauptsignal auf Halt](kachel:signal-hp_O?zustand=halt)
![Hauptsignal auf Fahrt](kachel:signal-hp_O?zustand=zug)

Mit Sh 1 (Rangierfahrt):

![Hauptsignal mit Sh 1 auf Halt](kachel:signal-hp-sh_O?zustand=halt)
![Hauptsignal mit Sh 1 bei Rangierstraße](kachel:signal-hp-sh_O?zustand=rangier)

## Die Signalarten

![Hauptsignal](kachel:signal-hp_O)
![Hauptsignal mit Vorsignal](kachel:signal-hp-vr_O)
![Vorsignal](kachel:signal-vr_O)
![Sperrsignal](kachel:signal-ls_O)
![Blocksignal](kachel:signal-zb_O)

Alle Signalfelder zeigt die Seite [Kacheln](kacheln.md).

## Signale, die von selbst arbeiten

![Selbstblocksignal](kachel:signal-sb_O)
![Zugdeckungssignal](kachel:signal-zds)

- Ein **Selbstblocksignal** steht auf Fahrt. Es fällt mit dem Zug und kommt wieder, wenn der Abschnitt bis zum nächsten Hauptsignal frei ist und dieses Halt zeigt. <kbd>HaGT</kbd> hält es fest, noch einmal <kbd>HaGT</kbd> gibt es frei.
- Ein **Zugdeckungssignal** teilt ein langes Bahnsteiggleis. Es zeigt Kennlicht (weiß) und gilt dann nicht. Endet eine Einfahrt dort, geht es auf Halt, und das Einfahrsignal zeigt Langsamfahrt (Hp 2). Ist der Zug da und das Gleis dahinter frei, kommt nach 75 Sekunden wieder das Kennlicht. <kbd>HaGT</kbd> stellt es von Hand auf Halt.

An solchen Signalen beginnt keine Fahrstraße. Jedes Hauptsignal kannst du im Editor unter **Betrieb** dazu machen.

## Ein Signal auf Halt stellen

1. Tippe <kbd>HaGT</kbd>.
2. Tippe die Starttaste des Signals.

Die Fahrstraße bleibt eingestellt und festgelegt, nur das Signal fällt auf Halt. Das geht auch ohne Gleisspannung, der Befehl geht dann nach <kbd>GO</kbd> hinaus. Mit Start und Ziel stellst du es wieder auf Fahrt. <kbd>HaGT</kbd> löscht auch ein Ersatzsignal.

![Signalhaltgruppentaste](kachel:gt_SGT-HaGT)

## Vorsignale

Ein Vorsignal folgt seinem Hauptsignal. Du kannst es nicht einzeln bedienen. Versuchst du es, sagt das Stellwerk das.

## Hinter dem Zug

Ist ein Gleismelder im Weg, fällt das Signal auf Halt, sobald der Zug am Signal vorbei ist. Das heißt **Signalhaltfall**. Start und Ziel stellen es dann nicht wieder auf Fahrt, solange der Abschnitt besetzt ist.
