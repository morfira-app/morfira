# Datei laden (`load_resource`)

> Legt `{ base64, mimeType, filename }` einer Ressource einer (Ziel-)App unter `${vars.resultKey}` ab.

## Überblick

Cross-app-Variante: lädt die Bytes einer `application_resource` der `targetAppId` — Vorstufe für OCR/Vision.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App der Ressource. |
| `resourceId` | `resourceId` | string | ja | – | Ressourcen-ID (token-aufgelöst). |
| `resultKey` | `resultKey` | string | ja | – | Variable für die Bytes. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Beleg laden

```json
{ "type": "load_resource", "targetAppId": 3, "resourceId": "${vars.id}", "resultKey": "beleg" }
```

## Verwandte Elemente

- ocr_extract – Text
- ai_vision_extract – Felder
