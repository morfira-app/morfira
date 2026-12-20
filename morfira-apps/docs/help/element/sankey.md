# Sankey (`sankey`)

> Ein Flussdiagramm, das Mengenflüsse zwischen Knoten als Bänder darstellt.

## Überblick

Visualisiert Quelle→Ziel-Flüsse mit Breite proportional zur Menge (z. B. Budget-/Materialflüsse). Jede Datenzeile ist ein Fluss: `sourceColumn` (Standard `source`) → `targetColumn` (Standard `target`) mit `valueColumn` als Menge.

## Voraussetzungen & Grenzen

- Ohne `valueColumn` zählt jeder Fluss als 1 (reine Häufigkeit).
- Ohne gesetzte/vorhandene Quell- und Ziel-Spalte bleibt das Diagramm leer.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Quell-Spalte | `config.sourceColumn` | Text | – | `source` | z. B. source (Fach: Daten) |
| Ziel-Spalte | `config.targetColumn` | Text | – | `target` | z. B. target (Fach: Daten) |
| Wert-Spalte | `config.valueColumn` | Text | – | – | Leer = jeder Fluss zählt als 1. (Fach: Daten) |
| Farbe | `config.color` | Farbe | – | – | (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Mittelfluss

```json
{ "type": "sankey", "config": { "sourceColumn": "von", "targetColumn": "nach", "valueColumn": "menge" } }
```

## Verwandte Elemente

- chart – klassisch
- tree – Hierarchie
