# Aufnahme mit zwei MS2

**Ziel:** sehen, wie eine MS2 mit Software 5.6 ihre Lokliste an die zweite übergibt. Danach kann der Hub diese Rolle nachbauen. Dauer etwa 15 Minuten.

**Der Pi sendet dabei nichts.** `can0` steht auf listen-only, der CAN-Baustein kann dann nicht senden. Das Stellwerk ist so lange aus und startet danach von selbst wieder.

## Vorher

- Gleisbox an, beide MS2 eingesteckt, alle Züge stehen.
- Handy zum Fotografieren, Laptop in der Nähe der Anlage.
- Eine unwichtige MM- oder DCC-Lok aussuchen, **keine mfx-Lok**.

## Starten

Auf dem Mac im Terminal, im Ordner dieses Projekts:

```bash
docker/aufnahme-vom-mac.sh
```

Danach liegt der Mitschnitt auch auf dem Mac, in `daten/aufnahmen/` (kommt nie ins Repo).

Das Programm sagt jeden Schritt an. Erst tun, dann Enter. Es prüft sofort, ob die Daten vollständig sind, und bietet sonst eine Wiederholung an. Strg-C bricht jederzeit ab und stellt alles zurück.

## Die Schritte

| | Was du tust | Wozu |
|---|---|---|
| 1 | Beide Loklisten fotografieren, dann nichts drücken | zeigt, welche MS2 das Hauptgerät ist |
| 2 | Die andere MS2 abziehen (vermutlich die neue) | das Programm sagt, ob es die richtige war |
| 3 | Am Hauptgerät ein Funktionssymbol der Lok ändern | nur dann gilt die Lokliste als neu |
| 4 | Die zweite MS2 wieder einstecken | **hier müsste sie die Lokliste holen** |
| 5 | Das alte Symbol wieder einstellen | meldet das Hauptgerät Änderungen sofort? |
| 6 | An der zweiten MS2 zwei Loks auswählen | holt sie dabei die Einstellungen der Lok? |
| 7 | Freiwillig: Hauptgerät abziehen, Lokliste der anderen fotografieren | hat sie noch eine eigene Liste? |
| 8 | Hauptgerät wieder einstecken | Endzustand |

Schritt 3 ist nötig: Am 28.12.2026 fragte die zweite MS2 beim Start nur nach dem Stand der Liste (`.lldv=1010`). Den kannte sie schon und holte die Liste nicht.

## Gut zu wissen

- Schritt 4 ist der normale Abgleich zweier MS2. Laut Märklin übernimmt die zweite dabei die Loks des Hauptgeräts. Hat sie eigene Loks, die nur dort stehen, vorher auf Lokkarten sichern oder nicht anfangen.
- Fällt der Pi mittendrin aus, bleibt das Stellwerk nach dem Neustart aus. Dann einmal `sudo docker start stellwerk-gw-maerklin stellwerk-stelltisch`.
- Der Mitschnitt liegt auf dem Pi in `~/ms2-aufnahme/daten/aufnahmen/`.

## Zweite Aufnahme: der Pi als dritte MS2

```bash
docker/aufnahme-vom-mac.sh --dritte
```

Erst nach der ersten Aufnahme. **Hier sendet der Pi**, aber nur Leseanfragen. Er fragt vor jeder Stufe nach „ja“.

| Stufe | Was passiert | Ergebnis |
|---|---|---|
| 1 fragen | Der Pi fragt das Hauptgerät nach Stand, Lokliste und jeder Lok einmal | genaues Format der 5.6 und eine Kopie der Lokliste |
| 2 mitmachen | Er meldet sich 90 Sekunden als dritte MS2 mit hoher Seriennummer, also als Erweiterung | zeigt, was das Hauptgerät von selbst schickt |

- Er wird nie Hauptgerät, fährt, schaltet und schreibt nichts und beantwortet nur die Frage nach seiner Dateiliste.
- Unklar ist, ob das Hauptgerät einer dritten MS2 antwortet. Märklin sieht zwei vor.
- Bietet eine MS2 ein Update an: **ablehnen**, dann Strg-C.
- Auf Stop bricht das Programm ab: Lesen kann die MS2 dann stören.
