---
titel: Netzwerk
gruppe: Technik
reihenfolge: 180
oben: einstellungen
kurz: Wie der Pi ins Netz kommt: Hotspot, WLAN, Kabel, feste Adresse.
---

# Netzwerk

Der Pi soll immer erreichbar sein, auch ohne Router und ohne Internet. Dafür hat er drei Wege: ein Kabel, ein WLAN-Netz oder seinen eigenen Hotspot. Alles stellst du unter **Einstellungen → Netzwerk** ein.

## Der Hotspot

Findet der Pi kein Netz, macht er selbst eins auf.

1. Er wartet etwa eine Minute (nach dem Einschalten anderthalb), ob ein Kabel oder ein WLAN funktioniert.
2. Dann öffnet er das WLAN **Stellwerk**.
3. Verbinde dein iPad damit.
4. Öffne `http://10.60.60.1`.

Das Passwort des Hotspots steht unter **Einstellungen → Netzwerk**. Schreib es dir auf, solange der Pi erreichbar ist: Im Notfall brauchst du es, bevor du die Seite öffnen kannst.

Im Hotspot hast du kein Internet. Das Stellwerk braucht es nicht.

Du wählst, wann der Hotspot an ist:

| Einstellung | Bedeutung |
|---|---|
| Notfall | nur wenn der Pi sonst kein Netz hat (Standard) |
| Immer | der Hotspot läuft dauernd |
| Aus | nie |

Im Notfall-Modus schaltet sich der Hotspot wieder ab, wenn der Pi über Kabel oder WLAN wieder im Netz ist und eine Weile kein Gerät am Hotspot hängt.

> [!HINWEIS]
> Der Hotspot braucht ein WLAN am Pi, das einen Hotspot aufbauen kann. Sonst zeigt die Seite „Dieser WLAN-Adapter kann keinen Hotspot aufbauen“ oder „Ohne WLAN-Adapter gibt es keinen Hotspot“.

## Heim-WLAN

1. Öffne **Einstellungen → Netzwerk** (über Kabel oder Hotspot).
2. Schalte **Mit einem WLAN verbinden** ein und wähle dein WLAN.
3. Gib sein Passwort ein und tippe auf **Speichern**.

Fehlt dein WLAN in der Liste? Viele kleine USB-Adapter sehen nur Netze mit 2,4 GHz.

Der Pi verbindet sich. Verbinde danach das iPad wieder mit deinem Heim-WLAN und öffne `http://stellwerk.local`.

Stimmt das Passwort nicht, sagt das die Seite: „Das Passwort für das WLAN … stimmt nicht“. Im Notfall-Modus geht der Hotspot danach nach kurzer Zeit wieder auf.

## Kabel

Am Kabel bekommt der Pi seine Adresse normalerweise vom Router (**DHCP**). Du musst nichts einstellen.

### Feste Adresse

Für eine feste Adresse stellst du das Kabel auf **Feste Adresse** und trägst ein:

- die Adresse mit Netzmaske, zum Beispiel in der Form `192.168.1.50/24`
- das Gateway, das ist der Router
- die DNS-Server

Vor dem Setzen prüft der Pi, ob die Adresse frei ist und der Router antwortet. Ist sie schon vergeben oder passt sie nicht zum Netz, sagt er das und nimmt stattdessen DHCP.

> [!ACHTUNG]
> Das Netz 10.60.60.x ist für den Hotspot reserviert. Eine feste Adresse darin geht nicht, solange der Hotspot nicht auf **Aus** steht.

### Kabel direkt zum Laptop

Ohne Router gibt es keinen DHCP-Server. Bekommt der Pi nach etwa 30 Sekunden keine Adresse, nimmt er zusätzlich eine **Link-Local-Adresse** (169.254.x.x) an. Stelle den Laptop auf automatische Adresse. Dann findet er den Pi unter `http://stellwerk.local`.

## Der Pi ist nicht zu finden

Probiere der Reihe nach:

1. **Im Hotspot?** Verbinde das iPad mit **Stellwerk** und öffne `http://10.60.60.1`. Das geht immer, wenn der Hotspot läuft.
2. **Eine Minute gewartet?** Der Hotspot startet erst nach etwa einer Minute ohne Netz.
3. **Im selben Netz?** `http://stellwerk.local` geht nur, wenn iPad und Pi im selben Netz sind.
4. **Kabel richtig?** Prüfe, ob das Kabel fest steckt.
5. **Adresse vom Router?** Manche Router zeigen die Geräte mit Namen und Adresse. Öffne diese Adresse in Safari.
6. **Leuchtet der Pi richtig?** Rot muss dauerhaft leuchten, sonst fehlt Strom. Grün muss beim Start unregelmäßig flackern. Bleibt es dunkel, liest der Pi die SD-Karte nicht: Strom aus, Karte herausnehmen und fest wieder einstecken.
7. **Alles vergeblich?** Schalte den Pi aus, trenne das Kabel und schalte ihn wieder ein. Nach etwa anderthalb Minuten geht der Hotspot auf.

Jeder Start und jede Änderung am Netz steht im Tagebuch auf der SD-Karte des Pi: `/var/lib/stellwerk-netz/tagebuch.log`. Es bleibt auch nach dem Ausschalten erhalten.
