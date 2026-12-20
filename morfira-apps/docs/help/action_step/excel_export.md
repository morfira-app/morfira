# Excel-Export (`excel_export`)

> Serialisiert ein Zeilen-Array aus `${vars.sourceKey}` als .xlsx-Download.

## Überblick

Erzeugt ein Download-Artefakt im Lauf. Quelle ist ein Zeilen-Array (z. B. aus `query`). Mit `save_resource` lässt sich das Artefakt zusätzlich dauerhaft ablegen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Zeilen-Array. |
| `filename` | `filename` | string | – | `export.xlsx` | Dateiname. |
| `sheetName` | `sheetName` | string | – | – | Optionaler Tabellenblatt-Name. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Offene Posten exportieren

```json
{ "type": "excel_export", "sourceKey": "offene", "filename": "offene-posten.xlsx" }
```

## Verwandte Elemente

- pdf_export – PDF-Tabelle
- render_report – formatiertes PDF
- save_resource – dauerhaft speichern
