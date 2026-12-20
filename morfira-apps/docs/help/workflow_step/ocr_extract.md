# OCR-Text (Scan) (`ocr_extract`)

> Zieht reinen Text aus einem Dokument einer (Ziel-)App (OCR / PDF-Textebene).

## Überblick

Quelle ist `resourceId` (in `targetAppId`) **oder** `sourceKey` (base64) + `mimeType`. `languages` setzt die OCR-Sprachen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App-Kontext. |
| `resourceId` | `resourceId` | string | – | – | Ressourcen-ID. |
| `sourceKey` | `sourceKey` | string | – | – | base64-Bytes (Alternative). |
| `mimeType` | `mimeType` | string | – | – | MIME-Typ bei `sourceKey`. |
| `languages` | `languages` | string[] | – | – | OCR-Sprachen. |
| `resultKey` | `resultKey` | string | ja | – | Variable für den Text. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Scan lesen

```json
{ "type": "ocr_extract", "targetAppId": 3, "resourceId": "${vars.id}", "resultKey": "text" }
```

## Verwandte Elemente

- e_invoice_read – zuerst: ist es eine E-Rechnung, wird gelesen statt geraten
- ai_vision_extract – Felder
- load_resource – Bytes
