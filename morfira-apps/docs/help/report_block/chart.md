# Diagramm (`chart`)

> Ein Balken-, Linien- oder Tortendiagramm (als SVG gerendert).

## Überblick

Visualisiert Reihen aus `dataSource`/`sourceKey`. Je Datenzeile werden `labelField` (Beschriftung) und `valueField` (Wert) gelesen. `chartType` wählt die Darstellung.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `chartType` | `chartType` | Auswahl | – | `bar` | `bar` · `line` · `pie`. |
| `dataSource` | `dataSource` | Objekt | – | – | Eigene Datenquelle. Alternativ `sourceKey`. |
| `sourceKey` | `sourceKey` | Text | – | – | Variablen-Schlüssel mit Zeilen-Array. |
| `labelField` | `labelField` | Text | – | `label` | Spalte für die Beschriftung je Reihe. |
| `valueField` | `valueField` | Text | – | `value` | Spalte für den numerischen Wert. |
| `color` | `color` | Farbe | – | `#2563eb` | Primärfarbe der Reihen. |
| `height` | `height` | Zahl | – | `180` | Höhe in pt (60–500). |
| `title` | `title` | Text/Token | – | – | Diagrammtitel (token-fähig). |

## Beispiele

### Beispiel 1: Umsatz pro Monat

```json
{ "id": "b1", "type": "chart", "chartType": "bar", "sourceKey": "umsatzReihe", "labelField": "monat", "valueField": "umsatz", "title": "Umsatz 2026" }
```

## Verwandte Elemente

- table – dieselben Daten als Tabelle
