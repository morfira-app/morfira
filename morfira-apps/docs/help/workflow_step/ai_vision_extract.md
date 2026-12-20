# KI-Vision-Extrahieren (Scan) (`ai_vision_extract`)

> Zieht strukturierte Felder direkt aus einem (Scan-)Dokument einer (Ziel-)App.

## Überblick

Vision-Modell liefert die in `schema` beschriebenen Felder (auch aus Scan-PDFs). `prompt` als optionale Zusatz-Anweisung.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App-Kontext. |
| `resourceId` | `resourceId` | string | – | – | Ressourcen-ID. |
| `sourceKey` | `sourceKey` | string | – | – | base64-Bytes (Alternative). |
| `mimeType` | `mimeType` | string | – | – | MIME-Typ bei `sourceKey`. |
| `schema` | `schema` | Objekt<string> | ja | – | Feld → Typ-Hinweis. |
| `prompt` | `prompt` | string | – | – | Optionale Zusatz-Anweisung. |
| `resultKey` | `resultKey` | string | ja | – | Variable für die Felder. |
| `model` | `model` | string | – | – | Vision-Modell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Rechnung auslesen

```json
{ "type": "ai_vision_extract", "targetAppId": 3, "resourceId": "${vars.id}", "schema": { "betrag": "number" }, "resultKey": "felder" }
```

## Verwandte Elemente

- e_invoice_read – zuerst: ist es eine E-Rechnung, wird gelesen statt geraten
- ocr_extract – nur Text
- upsert_record – speichern
