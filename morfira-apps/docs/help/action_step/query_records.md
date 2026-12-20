# Records lesen (`query_records`)

> Liest Datensätze aus dem App-Record-Store als Array unter `${vars.resultKey}`.

## Überblick

Der lesende Gegenpart zu `upsert_record` — ohne Umweg über eine Seiten-Datenquelle. Optionaler exakter Filter `whereField = whereValue` (token-aufgelöst) und `limit`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `collection` | `collection` | string | ja | – | Tabelle im Record-Store. |
| `resultKey` | `resultKey` | string | ja | – | Variablenname für das Zeilen-Array. |
| `whereField` | `whereField` | string | – | – | Optionales Filterfeld. |
| `whereValue` | `whereValue` | string | – | – | Filterwert (token-aufgelöst). |
| `limit` | `limit` | number | – | – | Maximale Zeilenzahl. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Aktive Kontakte

```json
{ "type": "query_records", "collection": "kontakte", "whereField": "status", "whereValue": "aktiv", "resultKey": "aktive" }
```

## Verwandte Elemente

- query – freie SQL
- transform – Ergebnis umformen
