# Tabelle (`table`)

> Eine datengetriebene Tabelle aus einer Datenquelle oder aus Action-Variablen.

## Überblick

Der zentrale Datenblock. Die Zeilen kommen entweder aus einer eigenen `dataSource` (SQL/Connector, beim Rendern read-only aufgelöst) oder aus `${vars.<sourceKey>}` (von einer Aktion übergeben). `columns` legt Reihenfolge, Header, Breite, Ausrichtung, Zellformat und optionale Summen fest.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `dataSource` | `dataSource` | Objekt | – | – | Eigene Datenquelle (SQL/Connector). Alternativ `sourceKey`. |
| `sourceKey` | `sourceKey` | Text | – | – | Variablen-Schlüssel mit Zeilen-Array (aus Action-`vars`). |
| `columns` | `columns` | Liste | – | `[]` | Spalten `{ field, header, width?, align, format, summary }`. |
| `columns[].format` | `columns[].format` | Auswahl | – | `text` | `text` · `number` · `currency` · `date`. |
| `columns[].summary` | `columns[].summary` | Auswahl | – | `none` | `none` · `sum` · `avg` · `count` (Summenzeile). |
| `fontSize` | `fontSize` | Zahl | – | `9` | Schriftgröße (5–24). |
| `striped` | `striped` | Ja/Nein | – | `true` | Abwechselnde Zeilenfarbe. |
| `showSummary` | `showSummary` | Ja/Nein | – | `false` | Summenzeile am Tabellenende anzeigen. |

## Beispiele

### Beispiel 1: Positionen aus Action-Variable

Eine Aktion legt die Positionen unter `vars.positionen` ab; die Tabelle zeigt sie mit Summenzeile:

```json
{
  "id": "b1",
  "type": "table",
  "sourceKey": "positionen",
  "showSummary": true,
  "columns": [
    { "field": "bezeichnung", "header": "Position" },
    { "field": "menge", "header": "Menge", "align": "right", "format": "number" },
    { "field": "betrag", "header": "Betrag", "align": "right", "format": "currency", "summary": "sum" }
  ]
}
```

## Tipps & Stolperfallen

- Nur `dataSource` ODER `sourceKey` setzen — `sourceKey` ist der Weg, wenn die Daten aus dem auslösenden Aktions-Lauf stammen.
- `format: "currency"`/`"date"` formatiert nur die Anzeige; der Rohwert bleibt für Summen erhalten.

## Verwandte Elemente

- chart – dieselben Daten als Diagramm
- kpi – einzelne Kennzahl
