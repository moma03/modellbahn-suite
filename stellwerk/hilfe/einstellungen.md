---
titel: Einstellungen
gruppe: Technik
reihenfolge: 175
kurz: Was die Schalter unter Einstellungen → Bedienung bewirken.
---

# Einstellungen

Was du unter **Einstellungen → Bedienung** änderst, gilt für alle Geräte am Pi.

## Bedienung

| Einstellung | Was sie bewirkt |
|---|---|
| Ohne Gleisspannung gesperrt | Steht die Anlage auf STOP, gehen am Stelltisch nur noch STOP und GO, <kbd>LM</kbd> und das Zeigen der Weichenlage. |
| Vor FRT und FHT muss das Signal Halt zeigen | Wie im Vorbild: erst <kbd>HaGT</kbd>, dann auflösen. Ausgeschaltet stellen <kbd>FRT</kbd> und <kbd>FHT</kbd> das Signal selbst auf Halt. |
| Auflösen ohne Melder nach | Ohne Gleismelder weiß das Stellwerk nicht, wo der Zug ist. Die Fahrstraße löst dann nach dieser Zeit auf. Bei 0 bleibt sie, bis du sie selbst auflöst. |
| Durchrutschweg auflösen nach | So lange bleibt der [Durchrutschweg](fahrstrassen.md#durchrutschweg) nach der Ankunft gesichert. Bei 0 löst du ihn selbst auf. |
| Zeitfenster für die zweite Taste | So lange wartet der Tisch nach der ersten Taste auf die zweite. |
| Ersatzsignal Zs 1 leuchtet | So lange bleibt das [Ersatzsignal](ersatzsignal.md) an. |
| Flankenschutz | Bei Zugstraßen stellt das Stellwerk Weichen und Gleissperren daneben so, dass sie von der Fahrstraße wegführen, und verschließt sie. Fehlt der Schutz, bleibt das Signal Halt ([Fahrstraßen](fahrstrassen.md#flankenschutz)). |
| Gruppentasten oben in einer Leiste | Die [Gruppentasten](gruppentasten.md) stehen oben in einer eigenen Leiste und nicht mehr im Spurplan. Die Leiste ist gut eine Reihe hoch; weitere Tasten erreichst du, indem du die Leiste schiebst. Mit zwei Fingern oder mit **−** und **+** rechts daneben machst du die Tasten kleiner oder größer. |

**Standard wiederherstellen** setzt alle diese Werte zurück.

## Die anderen Bereiche

- **Anlagen:** mehrere Anlagen, die geladene und ihre Versionen. Siehe [Anlagen und Versionen](anlagen.md).
- **Netzwerk:** Kabel, WLAN und Hotspot. Siehe [Netzwerk](netzwerk.md).
- **Darstellung:** hell, dunkel oder wie das iPad. Das gilt nur für dieses Gerät.
- **Gleisbox:** zeigt, ob der Pi mit der Gleisbox und den Gleismeldern verbunden ist.
- **Sicherung:** alte Stände und alles in einer Datei. Siehe [Sicherung](sicherung.md).
