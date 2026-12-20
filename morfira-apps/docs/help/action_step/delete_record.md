# Record löschen (`delete_record`)

> Entfernt einen Datensatz aus dem App-Record-Store.

## Überblick

Löscht den Record mit dem token-aufgelösten `recordKey` aus der `collection`. Die Anzahl (0/1) kann unter `resultKey` abgelegt werden.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `collection` | `collection` | string | ja | – | Tabelle im Record-Store. |
| `recordKey` | `recordKey` | string | ja | – | Schlüssel des zu löschenden Datensatzes (token-aufgelöst). |
| `resultKey` | `resultKey` | string | – | – | Anzahl gelöschter Zeilen (0/1). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Kontakt löschen

```json
{ "type": "delete_record", "collection": "kontakte", "recordKey": "${params.key}" }
```

## Verwandte Elemente

- upsert_record – schreiben
- query_records – lesen
