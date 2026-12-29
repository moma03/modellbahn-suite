# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Ein Modellbahner mit Märklin-Anlage (C-Gleis, Gleisbox 60116, MS2). Er bedient und richtet alles am iPad direkt an der Anlage ein – ohne Computer daneben.

## Product Purpose
Vom Gleisplan bis zur fahrenden Anlage in einer App auf dem Raspberry Pi: Gleisplan zeichnen, daraus einen Stelltisch im Stil Siemens SpDrS60 bauen, Gleismelder anlernen, Fahrstraßen stellen. Erfolg: Der Pi ist nur mit einem iPad einzurichten und immer erreichbar.

## Positioning
Bedient sich wie das Vorbild (Zwei-Tasten-Prinzip, Fahrstraßen, Hilfshandlungen) und stellt dabei eine echte Anlage. Der Stelltisch entsteht aus dem Gleisplan, nicht von Hand.

## Operating Context
iPad (Safari, oft als App auf dem Home-Bildschirm) im Quer- und Hochformat, stehend an der Anlage, tagsüber bei Licht und abends im Halbdunkel. Der Pi läuft im Heimnetz oder im eigenen Hotspot ohne Internet.

## Capabilities and Constraints
- Reines HTML/CSS/JS ohne Fremdbibliotheken, gebaut mit app/baue.py. Kein Internet zur Laufzeit: nichts von außen laden.
- Nur http:// – keine Funktionen, die HTTPS verlangen (crypto.randomUUID, Clipboard-API, Service Worker).
- iPad: kein Schweben, keine Tastatur vorausgesetzt. Eingaben übernehmen bei `input`, weil Safari das Feld beim Tippen auf den Plan nicht verlässt.
- Die Kacheln (kacheln/) sind maßstäbliche Nachbildungen der SMF-Felder. Sie ändern sich mit dem Seitendesign nicht.
- Gleisplaner ist ein eigenes Projekt (OpenModelRailwayPlanner, englische Oberfläche), als Modul Gleisplan der Suite dabei.
- Sprache: Deutsch, Fachbegriffe des Vorbilds.

## Product Principles
1. Der Spurplan ist die Hauptsache; alles andere macht ihm Platz.
2. Zeigen, was wirklich ist: Unbekanntes heißt unbekannt, nie frei.
3. Alles geht mit einem Finger auf dem iPad.
4. Erklärungen stehen in der Hilfe, nicht zwischen den Bedienelementen.

## Accessibility & Inclusion
Tippflächen mindestens 44 px, Text mindestens 4,5:1. Zustände nie nur über Farbe.
