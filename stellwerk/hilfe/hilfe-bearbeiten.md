---
titel: Hilfe bearbeiten
gruppe: Technik
reihenfolge: 210
kurz: Diese Seiten sind Textdateien. So änderst du sie.
---

# Hilfe bearbeiten

Jede Seite dieser Hilfe ist eine Textdatei im Markdown-Format. Du änderst sie mit jedem Texteditor.

## Wo die Dateien liegen

- Im Projekt: der Ordner `hilfe/`. Der Dateiname ohne `.md` ist der Name der Seite und ihre Adresse: `weichen.md` heißt `Hilfe.html#weichen`.
- Auf dem Pi: `~/stellwerk/hilfe`.

Auf dem Pi laden die Seiten beim Öffnen der Hilfe frisch von dort. Du musst nichts neu bauen. Lade die Hilfe neu, nachdem du eine Datei geändert hast.

Im Projekt baut `python3 app/baue.py` die Seiten in `Hilfe.html` ein. Das brauchst du für die Version ohne Pi.

## Kopfzeilen

Jede Datei beginnt mit einem Block zwischen zwei Strichen.

```
---
titel: Weichen
gruppe: Bedienen
reihenfolge: 50
kurz: Weichen umstellen und sperren.
---
```

| Zeile | Bedeutung |
|---|---|
| titel | die Überschrift der Seite |
| gruppe | die Gruppe in der Seitenleiste |
| reihenfolge | eine Zahl, die die Reihenfolge bestimmt (über alle Seiten) |
| kurz | ein Satz unter der Überschrift, wahlweise |

## Text

| Du schreibst | Es wird |
|---|---|
| `# Titel`, `## Abschnitt`, `### Unterabschnitt` | Überschriften |
| `**fett**`, `*kursiv*` | Hervorhebungen |
| `- Punkt`, `1. Schritt` | Listen. Mit zwei Leerzeichen einrücken gibt Unterpunkte. |
| `<kbd>WGT</kbd>` | eine Taste |
| `---` | eine Linie |
| Tabellen mit senkrechten Strichen | Tabellen, die auf dem iPad wischen |

Rohes HTML ist nicht erlaubt. Was wie HTML aussieht, wird als Text gezeigt.

## Kästen

Mit einer Zeile in eckigen Klammern wird ein Zitat zum Kasten.

```
> [!TIPP]
> Ein Rat.

> [!ACHTUNG]
> Eine Gefahr.

> [!VORBILD]
> So macht es die Bahn.

> [!BEI UNS]
> So machen wir es.
```

Es gibt `TIPP`, `HINWEIS`, `ACHTUNG`, `VORBILD` und `BEI UNS`.

## Links

| Du schreibst | Ziel |
|---|---|
| `[Weichen](weichen.md)` | eine andere Seite |
| `[Sperren](weichen.md#sperren)` | ein Abschnitt dieser Seite |
| `[Oben](#die-begriffe)` | ein Abschnitt auf der gleichen Seite |
| `[[weichen]]` | eine Seite, mit ihrem Titel als Text |
| `[Text](https://beispiel.de)` | eine Seite im Netz |

Der Anker eines Abschnitts ist seine Überschrift in Kleinbuchstaben, Umlaute ausgeschrieben, Lücken als Strich: „Zwei-Tasten-Prinzip“ wird `zwei-tasten-prinzip`.

## Kacheln

Kacheln stehen wie Bilder. Das Wort in den Klammern ist die Unterschrift.

```
![Weiche nach rechts](kachel:weiche_W-O-SO)
```

Mehrere Kacheln als ein zusammenhängender Streifen schreibst du mit `kacheln:` und Kommas:

```
![Zugstraße](kacheln:signal-hp_O,gleis_W-O,weiche_W-O-SO?fahrstrasse=gelb)
```

Alle Namen findest du auf der Seite [Kacheln](kacheln.md).

Hinter dem Fragezeichen stehen Optionen, getrennt durch `&`:

| Option | Werte | Zeigt |
|---|---|---|
| `zustand` | `ruhe`, `lage`, `zug` (auch `fahrt`), `rangier`, `besetzt`, `umlauf`, `halt`, `ersatz`, `taste` | einen Zustand wie am Tisch, mehrere mit Komma |
| `fahrstrasse` | `gelb`, `weiss` | Zugstraße oder Rangierstraße |
| `besetzt` | `ja` | rotes Band |
| `lage` | `gerade`, `abzweig` | die Lage einer Weiche |
| `bahnsteig` | `oben`, `unten`, `beide`, `links`, `rechts` | einen Bahnsteig |
| `pfeil`, `pfeillage` | `W`, `O`, `WO` und `oben`, `mitte`, `unten` | einen Richtungspfeil |
| `text` | beliebig | den Text einer Beschriftung |

Mit `katalog:` zeigst du alle Kacheln einer Gruppe:

```
![](katalog:Signale)
```

Mit `szene:` spielst du eine Vorführung ab. Ein kleiner Stelltisch zeigt die Schritte, der Text dazu steht darunter:

```
![Umstellen](szene:weiche-umstellen)
```

Die Szenen stehen in `app/szenen.js`. Eine neue Szene braucht einen Spurplan und eine Liste von Schritten. Der Test `app/test/szenen.test.js` spielt sie mit dem echten Stellwerk durch.

Zwischen den Namen dürfen keine Leerzeichen stehen, schreibe `%20` dafür. Ein Kachelname, den es nicht gibt, erscheint als roter Hinweis auf der Seite.

## Prüfen

Im Projekt prüft ein Test, dass jede Kachel und jeder Link in `hilfe/*.md` existiert:

```
node --test app/test/hilfe.test.js
```

Er meldet die Datei und das Problem.
