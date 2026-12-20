# KI-Vision-Extrahieren (Scan) (`ai_vision_extract`)

> Zieht strukturierte Felder direkt aus einem (Scan-)Dokument über das Vision-Modell.

## Überblick

Wie `ocr_extract`, aber das Vision-Modell liefert direkt die in `schema` beschriebenen Felder (auch aus reinen Scan-PDFs). `prompt` gibt eine optionale Zusatz-Anweisung.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `resourceId` | `resourceId` | string | – | – | Ressourcen-ID (Alternative zu `sourceKey`). |
| `sourceKey` | `sourceKey` | string | – | – | Variable mit base64-Bytes. |
| `mimeType` | `mimeType` | string | – | – | MIME-Typ bei `sourceKey`. |
| `schema` | `schema` | Objekt<string> | ja | – | Feldname → Typ-Hinweis. |
| `prompt` | `prompt` | string | – | – | Optionale Zusatz-Anweisung. |
| `resultKey` | `resultKey` | string | ja | – | Variable für die Felder. |
| `model` | `model` | string | – | – | Vision-Modell; leer ⇒ Standardmodell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Rechnungsdaten aus Scan

```json
{ "type": "ai_vision_extract", "resourceId": "${vars.belegId}", "schema": { "rechnungsnummer": "string", "betrag": "number" }, "resultKey": "felder" }
```

## Verwandte Elemente

- e_invoice_read – zuerst: ist es eine E-Rechnung, wird gelesen statt geraten
- ocr_extract – nur Text
- ai_extract – aus vorhandenem Text
- upsert_record – Felder speichern
