# Tacho (`gauge`)

> Zeigt einen Wert als Tacho/Skala zwischen `min` und `max`.

## Überblick

Stellt `valueColumn` (Standard `value`) der **ersten** Datenzeile als Zeiger auf einer Skala dar — gut für Auslastung/Zielerreichung. `thresholds` färbt nach Schwellen (höchste Schwelle mit `wert ≥ value` gewinnt).

## Voraussetzungen & Grenzen

- Die Datenquelle sollte genau eine Zeile liefern — gelesen wird nur die erste.
- Die Skala wächst nicht mit — `min`/`max` passend zum Wertebereich wählen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Benennt, was die Anzeige misst. (Fach: Inhalt, Kernfeld) |
| Wertespalte | `config.valueColumn` | Text | – | `value` | Spalte der Datenquelle, deren erster Wert den Zeiger stellt. (Fach: Daten, Kernfeld) |
| Minimum | `config.min` | Zahl | – | `0` | (Fach: Darstellung) |
| Maximum | `config.max` | Zahl | – | `100` | Oberes Ende der Skala. Werte darüber schlagen voll aus. (Fach: Darstellung, Kernfeld) |
| Einheit | `config.unit` | Text | – | – | z. B. % (Fach: Darstellung) |
| Schwellenwerte | `config.thresholds` | JSON | – | – | Array: [{"value":80,"color":"#22c55e"}] (Fach: Darstellung, fortgeschritten) |

## Beispiele

### Beispiel 1: Auslastung mit Ampelzonen

```json
{ "type": "gauge", "config": { "valueColumn": "auslastung", "min": 0, "max": 100, "unit": "%", "label": "Auslastung", "thresholds": [ { "value": 0, "color": "#22c55e" }, { "value": 80, "color": "#ef4444" } ] } }
```

## Verwandte Elemente

- progress – Balken
- kpi – nackte Zahl
- status – Ampel
