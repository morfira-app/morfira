# Datei laden (`load_resource`)

> Legt `{ base64, mimeType, filename }` einer App-Ressource unter `${vars.resultKey}` ab.

## Überblick

Lädt die Bytes einer `application_resource` (z. B. ein hochgeladenes Scan-Dokument) in den Lauf — Vorstufe für `ocr_extract`/`ai_vision_extract` oder einen Upload.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `resourceId` | `resourceId` | string | ja | – | Token-aufgelöste Ressourcen-ID. |
| `resultKey` | `resultKey` | string | ja | – | Variable für `{ base64, mimeType, filename }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Scan laden

```json
{ "type": "load_resource", "resourceId": "${vars.belegId}", "resultKey": "beleg" }
```

## Verwandte Elemente

- ocr_extract – Text ziehen
- ai_vision_extract – Felder ziehen
