---
titel: Einrichten
gruppe: Erste Schritte
reihenfolge: 10
kurz: Vom Pi an der Steckdose bis zum ersten Zug am Stelltisch. Du brauchst nur ein iPad.
---

# Einrichten

Auf dieser Seite gehst du den ganzen Weg einmal durch. Jeder Schritt hat eine eigene Seite, wenn du mehr wissen willst.

## Was du brauchst

- den Raspberry Pi, angeschlossen an die Gleisbox (siehe [Hardware](hardware.md))
- ein WLAN am Pi: eingebaut oder per USB-Adapter. Das gehört zur Hardware und ist hier nicht Thema.
- ein iPad mit Safari

> [!HINWEIS]
> Den Zug selbst fährst du weiter mit der MS2. Der Pi stellt Weichen und Signale und liest mit, was die MS2 schaltet.

## Den Pi erreichen

Am einfachsten geht es über den Hotspot. Der Pi macht ihn selbst auf, wenn er kein Netz findet.

1. Schalte den Pi ein.
2. Warte etwa anderthalb Minuten. Hat der Pi bis dahin kein Netzwerk, öffnet er das WLAN **Stellwerk**.
3. Verbinde das iPad unter Einstellungen → WLAN mit **Stellwerk** und gib das Hotspot-Passwort ein.
4. Die Netzwerkseite öffnet sich meist von selbst. Sonst öffne in Safari `http://10.60.60.1`.
5. Schalte dort **Mit einem WLAN verbinden** ein, wähle dein WLAN und gib dessen Passwort ein. Tippe auf **Speichern**. Danach ist der Pi in deinem Netz.

> [!ACHTUNG]
> Schreib dir das Hotspot-Passwort auf, solange der Pi erreichbar ist, zum Beispiel auf einen Zettel am Gehäuse. Es wird am Ende der Installation angezeigt und steht unter **Einstellungen → Netzwerk**. Dort kannst du es auch ändern.

Ist der Pi schon in deinem Netz, öffnest du `http://stellwerk.local`.

Findet dein iPad den Pi nicht, hilft die Seite [Netzwerk](netzwerk.md#der-pi-ist-nicht-zu-finden).

## Als App auf den Home-Bildschirm

1. Tippe in Safari auf **Teilen**.
2. Wähle **Zum Home-Bildschirm**.
3. Tippe auf **Hinzufügen**.

Das Symbol öffnet das Stellwerk ohne Adressleiste, das Bild bleibt groß.

## Den Gleisplan zeichnen

Der Stelltisch entsteht aus deinem Gleisplan.

1. Öffne oben **Gleisplan**.
2. Lege deine Gleise und Weichen, setze Signale, trage die Adressen der Decoder ein. Mehr dazu auf der Seite [Gleisplan](gleisplan.md).
3. Du musst nichts speichern. Der Gleisplan liegt automatisch auf dem Pi.

## Den Stelltisch bauen

1. Öffne den **Editor** und tippe auf **Gleisplan übernehmen**.
2. Schneide ringförmige Strecken auf ([Schnitte](editor-schnitte.md)).
3. Tippe auf **Alles anordnen** und schiebe Weichen und Signale zurecht ([Verlegen](editor-verlegen.md)).
4. Ergänze Beschriftungen, Bahnsteige und Gruppentasten ([Felder](editor-felder.md)).
5. Tippe auf **Probebetrieb**. Dort läuft der Tisch wie später, du siehst jeden Befehl im Protokoll.

## Die Anlage testen

1. Öffne den **Stelltisch**.
2. Schalte die Gleisspannung ein: Taste <kbd>GO</kbd>. Ohne Gleisspannung ist der Tisch gesperrt.
3. Stelle eine Weiche um: <kbd>WGT</kbd> und danach die Weichentaste. Sieh nach, ob sie an der Anlage wirklich umläuft ([Weichen](weichen.md)).
4. Stelle eine Zugstraße: Starttaste, dann Zieltaste ([Fahrstraßen](fahrstrassen.md)).
5. Fahre mit einem Zug los, sobald das Signal auf Fahrt steht.

Läuft eine Weiche falsch herum, polst du sie im Editor um. Das steht in [Editor](editor.md).

## Gleismelder dazunehmen

Das ist freiwillig. Mit Gleismeldern fällt das Signal hinter dem Zug auf Halt, und die Fahrstraße löst sich Abschnitt für Abschnitt auf. Wie du sie anlernst, steht unter [Melder anlernen](melder.md).
