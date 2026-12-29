---
titel: Decoder einstellen
gruppe: Bauen
reihenfolge: 146
oben: editor
kurz: Der Decoder-Helfer zeigt, wie du einen Zubehördecoder auf eine Adresse stellst, mit gezeichnetem Schalterblock.
---

# Decoder einstellen

Du hast eine Adresse vergeben und musst sie jetzt am Decoder einstellen. Der Decoder-Helfer rechnet das für dich aus. Wähle den Decoder und gib die Adresse ein. Das Ergebnis zeigt dir:

- bei Decodern mit Schaltern einen **gezeichneten Schalterblock**. Oben ist ON, unten ist OFF.
- **Ausgang und Decoder**, zum Beispiel „Ausgang 2 von Decoder 3 · Adressen 9–12“.
- die **Schritte** in der richtigen Reihenfolge.
- bei Decodern mit CV die Werte für **CV1** und **CV9**.

Der k83, k84, m83 und m84 haben je vier Adressen. Die Adressen 9 bis 12 liegen also auf demselben Decoder, jede auf einem eigenen Ausgang. Die Einbau-Decoder für C-Gleis-Weichen haben nur eine Adresse, der für die Dreiwegweiche zwei. Der Helfer merkt sich den zuletzt gewählten Decoder.

## Schalter sind nicht immer binär

Beim k83 und k84 gehören je zwei Schalter zusammen und ergeben drei Zustände statt zwei. Die Schalterstellung ist deshalb **nicht** die Binärzahl der Adresse. Der Helfer rechnet nach der Märklin-Tabelle, du musst nichts umrechnen.

Auch bei binären Schaltern gibt es zwei Arten:

- **m83 und m84:** Die Schalter zählen **Vierergruppen**. Adresse 45 ist die erste der Gruppe 12, also Schalter 3 und 4.
- **C-Gleis 74461, 74462, 74466, 74467:** Die Schalter sind **direkt die Adresse**. Adresse 45 heißt Schalter 1, 3, 4 und 6.

## MM oder DCC

An der Mobile Station gehen MM und DCC bei Magnetartikeln **nicht gleichzeitig**. Alle Weichen und Signale müssen dasselbe Format benutzen.

Der **k83, k84 und 74460 können nur MM**. Hast du auch nur einen davon, stelle alle anderen Decoder ebenfalls auf MM: beim m83, m84 und bei den C-Gleis-Decodern 74461, 74462, 74466 und 74467 steht dafür **Schalter 10 auf OFF**. Mit MM gehen die Adressen 1 bis 320.

Mischst du die Formate im Editor, warnen die Prüfung und die Übersicht der Betriebsart **Adressen**. **Alle auf MM** stellt dort alles auf einmal um. Die Schalter an den Decodern musst du selbst umstellen.

## Diese Decoder sind erfasst

| Decoder | Schalter | Stand |
|---|---|---|
| Märklin k83 (6083, 60830), k84 (6084, 60840) | 8, in Paaren | Tabelle von Märklin belegt bis Adresse 256 |
| Märklin m83 (60831, 60832), m84 (60841, 60842) | 10, binär | am m84 belegt, m83 gleiches Schema |
| Märklin C-Gleis 74461, 74462, 74467 | 10, Adresse binär | alle 511 Zeilen der Anleitungen geprüft |
| Märklin C-Gleis 74466 (Dreiwegweiche) | 10, Adresse binär | alle 511 Zeilen geprüft, belegt auch die Folgeadresse |
| Märklin C-Gleis 74460 | 8 + 2 | belegt, Schalter 9 und 10 wählen den Ausgang |
| Decoder mit Lerntaste | keine | allgemeiner Ablauf |
| DCC-Decoder per CV | keine | Schema von Märklin, bei anderen Herstellern prüfen |

Andere Hersteller sind absichtlich nicht aufgeführt. Ihre Tabellen sind nicht geprüft.

## Was nicht sicher ist

- Ab Adresse 257 gilt beim k83 eine **berechnete** Schalterstellung. Märklin hat sie nicht bestätigt. Der Helfer weist darauf hin.
- Bei CV-Decodern zählen manche Hersteller mit einem Versatz von 4 Adressen. Dafür gibt es den Haken **Hersteller zählt mit Versatz 4**. Welche Variante dein Decoder braucht, steht in seiner Anleitung.
- Beim m83, m84 und bei C-Gleis-Decodern gelten neue Schalterstellungen erst, nachdem du den Decoder kurz spannungslos gemacht hast.

## Quellen

- [Märklin Elektrik-Ratgeber, Tabelle 3 und 5, Technik-Tipp 304](https://www.maerklin.de/fileadmin/media/service/downloads/support/07420_Grundlagen-zusammengefuegt.pdf)
- Anleitung des Märklin m84 (60841)
- [Anleitung des Märklin 74462](https://static.maerklin.de/damcontent/8d/b3/8db3e9b08de498c2fdd7038db35a0c1b1760429571.pdf), dazu 74461, 74466 und 74467
