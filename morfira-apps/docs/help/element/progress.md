# Fortschritt (`progress`)

> Stellt einen Wert als Fortschrittsbalken relativ zu `max` dar.

## Überblick

Liest `valueColumn` (Standard `value`) der ersten Datenzeile und zeigt den Anteil an `max`; `showValue` blendet den Zahlenwert ein, `thresholds` färbt den Balken nach Schwellen. **In der aktuellen Optik (Optik-Generation 2):** Der Fortschritt steht auf einer Abschnittskarte („Als Karte zeigen“), der Balken ohne Angabe in der Akzentfarbe der App; `tone` (`neutral`, `gut`, `warnung`, `kritisch`, `info`) oder Schwellen mit `tone` (`[{ "value": 80, "tone": "warnung" }]`) färben ihn in der Farbe des Tons, ein bunter Ton trägt dazu ein Zeichen neben dem Wert. Schwellen mit `color` (Hexwert) sind die ältere Form und wirken weiter.

## Voraussetzungen & Grenzen

- Die Datenquelle sollte genau eine Zeile liefern — gelesen wird nur die erste.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Benennt, wovon der Fortschritt gezeigt wird. (Fach: Inhalt, Kernfeld) |
| Wertespalte | `config.valueColumn` | Text | – | `value` | Spalte der Datenquelle, deren erster Wert den Balken füllt. (Fach: Daten, Kernfeld) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Maximum | `config.max` | Zahl | – | `100` | Wert, bei dem der Balken voll ist (Vorgabe 100). (Fach: Darstellung, Kernfeld) |
| Wert anzeigen | `config.showValue` | Ja/Nein | – | `true` | (Fach: Darstellung) |
| Einheit | `config.unit` | Text | – | – | z. B. % (Fach: Darstellung) |
| Schwellenwerte | `config.thresholds` | JSON | – | – | Array: [{"value":80,"tone":"warnung"},{"value":100,"tone":"kritisch"}] — es gilt die höchste Schwelle, die der Wert erreicht. »tone« (neutral, gut, warnung, kritisch, info) färbt den Balken in der aktuellen Optik (Optik-Generation 2); »color« (Hexwert) ist die ältere Form. (Fach: Darstellung, fortgeschritten) |
| Ton | `config.tone` | Auswahl | – | – | Wie der Fortschritt zu lesen ist: Der Balken nimmt die Farbe des Tons, ein bunter Ton trägt dazu ein Zeichen neben dem Wert. Schwellenwerte mit »tone« gehen vor. Ohne Ton und ohne Schwellenfarbe zeigt der Balken die Akzentfarbe der App. Sichtbar in der aktuellen Optik (Optik-Generation 2). Optionen: `neutral`, `gut`, `warnung`, `kritisch`, `info` (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Projektfortschritt

```json
{ "type": "progress", "config": { "valueColumn": "fertig", "max": 100, "showValue": true, "unit": "%" } }
```

### Beispiel 2: Budget mit Ton ab 80 %

```json
{ "type": "progress", "config": { "label": "Budget verbraucht", "valueColumn": "verbraucht", "max": 25000, "unit": " €", "thresholds": [{ "value": 20000, "tone": "warnung" }, { "value": 25000, "tone": "kritisch" }] } }
```

## Verwandte Elemente

- gauge – Skala
- kpi – Kennzahl
