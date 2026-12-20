# Datei importieren (`import_file`)

> Parst Dateitext aus `${vars.sourceKey}` und ersetzt damit eine Tabelle im Record-Store.

## Überblick

Massen-Import über die Datei-Parser-Registry. `format` ist ein Registry-Schlüssel (z. B. `csv`, `json`). Mit `keyField` wird ein Datenfeld als natürlicher `record_key` genutzt (statt UUID). Geschrieben auf dem Transaktions-Client.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `collection` | `collection` | string | ja | – | Ziel-Tabelle (wird ersetzt). |
| `format` | `format` | string | ja | – | Parser-Schlüssel (z. B. `csv`, `json`). |
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Dateitext. |
| `keyField` | `keyField` | string | – | – | Feld, dessen Wert als record_key dient. |
| `options` | `options` | object | – | – | Einstellungen des Formats (z. B. `{ "sheet": "Bestand" }`). |
| `resultKey` | `resultKey` | string | – | – | Anzahl importierter Records. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: CSV importieren

```json
{ "type": "import_file", "collection": "kontakte", "format": "csv", "sourceKey": "datei", "keyField": "email" }
```

## Tipps & Stolperfallen

- `import_file` **ersetzt** die Tabelle — für additives Schreiben `upsert_record` (ggf. in `for_each`).

## Verwandte Elemente

- parse_file – nur lesen, ohne zu schreiben
- upsert_record – einzeln schreiben
- load_resource – Datei-Bytes laden
