---
titel: Signaltasten (rot)
gruppe: Bedienen
reihenfolge: 73
oben: gruppentasten
kurz: HaGT, ErsGT und die Signale, die von selbst arbeiten, mit Vorführung.
---

# Signaltasten (rot)

Auf Fahrt stellst du ein Signal nur mit einer [Fahrstraße](fahrstrassen.md). Die roten Tasten brauchst du für Halt und für den Notfall.

## HaGT: Signal auf Halt

![HaGT ist die rechte Taste](kachel:gt_SGT-HaGT)

![Signal auf Halt](szene:signal-halt)

Das geht immer, auch wenn die Gleisspannung aus ist.

### Doch wieder fahren

Die Fahrstraße steht noch. Wiederhole Start und Ziel.

![Wieder auf Fahrt](szene:signal-wieder-fahrt)

### Fahrstraße ganz loswerden

<kbd>HaGT</kbd> ist nur der erste Schritt. Danach kommt [FRT](tasten-fahrstrassen.md#frt-fahrstrasse-zuruecknehmen) oder [FHT](tasten-fahrstrassen.md#fht-fahrstrasse-hilfsweise-aufloesen).

## ErsGT: Ersatzsignal

![ErsGT mit Zählwerk](kachel:gt_ErsGT)

Ein Zug soll fahren, aber das Signal geht nicht auf Fahrt, zum Beispiel wegen eines gestörten Melders.

> [!ACHTUNG]
> Das Stellwerk prüft den Weg nicht. Sieh selbst nach, ob er frei ist und die Weichen richtig liegen.

![Ersatzsignal geben](szene:ersatzsignal)

### Doch nicht fahren lassen

![Ersatzsignal löschen](szene:ersatzsignal-loeschen)

Es geht nur an Signalen mit Ersatzsignalmelder, und nur bei Halt. Mehr dazu: [Ersatzsignal](ersatzsignal.md).

## SGT: Signal wieder arbeiten lassen

![SGT ist die linke Taste](kachel:gt_SGT-HaGT)

Das Gegenstück zu <kbd>HaGT</kbd> für Signale, die von selbst arbeiten.

![Wieder arbeiten lassen](szene:sgt)

Ein Zugdeckungssignal geht mit <kbd>SGT</kbd> zurück auf Kennlicht. Ein normales Hauptsignal stellst du damit **nicht** auf Fahrt, das macht nur die Fahrstraße.

## LsSpT und LsESpT: Signal sperren

![LsSpT und LsESpT](kachel:gt_LsSpT-LsESpT)

An einem gesperrten Signal beginnt keine Fahrstraße, und keine führt daran vorbei. Das hilft, wenn dahinter jemand am Gleis arbeitet.

![Signal sperren](szene:signal-sperren)

Zeigt das Signal noch Fahrt, stell es zuerst mit <kbd>HaGT</kbd> auf Halt.

![Signal entsperren](szene:signal-entsperren)

## KeGT: Kennlicht

![KeGT](kachel:gt_KeGT)

Ein Signal mit Kennlicht ist abgeschaltet. Es gilt nicht, der Zug fährt daran vorbei.

![Kennlicht einschalten](szene:kennlicht)

Es geht nur an Sperrsignalen mit Kennlicht. Stellst du dort eine Rangierstraße ein, schaltet sich das Signal von selbst wieder ein.

> [!BEI UNS]
> Ist für das Kennlicht keine Adresse eingetragen, zeigt es nur der Stelltisch. Das Signal auf der Anlage bleibt, wie es ist.

## FfGT: Fahrt auf dem Gegengleis

![FfGT mit Zählwerk](kachel:gt_FfGT)

Ist ein Gleis gesperrt, fährt der Zug ausnahmsweise auf dem anderen, also gegen die übliche Richtung. Dafür gibst du das Signal Zs 8.

> [!ACHTUNG]
> Wie beim Ersatzsignal prüft das Stellwerk den Weg nicht.

![Zs 8 geben](szene:gegengleis)

## HUT: Hupe abstellen

![HUT](kachel:gt_HUT)

Fällt ein Signal unerwartet auf Halt, blinkt der Melder **S**. Dazu tönt die Hupe. Ohne diese Taste am Tisch nimmst du **Hupe aus** unten in der Statuszeile. Mehr dazu unter [Töne](stoerungen.md#wecker-und-hupe).

![Signal fällt auf Halt](szene:hupe)

## Vorsignal

Es hat keine Taste. Es sagt dem Lokführer, was am nächsten Hauptsignal kommt.

![Vorsignal folgt dem Hauptsignal](szene:vorsignal)

## Selbstblocksignal

Es steht auf der freien Strecke und sichert den Abstand zwischen zwei Zügen, ganz ohne dich.

![Arbeitet von selbst](szene:selbstblock)

### Einen Zug aufhalten

![Auf Halt festhalten](szene:selbstblock-festhalten)

Vergiss nicht, es wieder freizugeben. Sonst bleibt es auf Halt.

## BlSpT, BlESpT und BlGrT: Streckenblock

![BlSpT und BlESpT](kachel:gt_BlSpT-BlESpT)
![BlGrT](kachel:gt_BlGrT)

<kbd>BlSpT</kbd> hält ein Selbstblocksignal auf Halt, <kbd>BlESpT</kbd> gibt es frei.

![Blocksignal sperren und entsperren](szene:block-sperren)

### Es bleibt auf Halt, obwohl die Strecke leer ist

Das Blocksignal wartet darauf, dass das nächste Signal hinter dem Zug auf Halt fällt. Kam der Zug anders weg, wartet es ewig. Dann hilft <kbd>BlGrT</kbd>.

![Block hängt](szene:block-grundstellung)

## Zugdeckungssignal

Es teilt ein langes Bahnsteiggleis, damit zwei Züge hintereinander Platz haben. Solange es Kennlicht zeigt, gilt es nicht.

![Auf Halt und zurück](szene:zugdeckung)

Wie es von selbst arbeitet, steht unter [Signale](signale.md#signale-die-von-selbst-arbeiten).
