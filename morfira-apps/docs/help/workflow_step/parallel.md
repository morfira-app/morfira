# Parallel (Fan-out) (`parallel`)

> Führt mehrere Aktions-Zweige nebenläufig aus und wartet auf alle (Join).

## Überblick

Fan-out: jeder Zweig (`{ targetAppId, actionId, resultKey? }`) bekommt eine eigene Kopie der Variablen; nach dem Join werden die Ergebnisse unter dem jeweiligen `resultKey` zusammengeführt. `maxConcurrency` begrenzt die gleichzeitigen Läufe.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `branches` | `branches` | Liste | ja | – | Zweige `{ targetAppId, actionId, resultKey? }` (1–20). |
| `maxConcurrency` | `maxConcurrency` | number | – | – | Max. gleichzeitige Zweige (bis 20). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Zwei Systeme gleichzeitig

```json
{ "type": "parallel", "branches": [ { "targetAppId": 3, "actionId": 8, "resultKey": "a" }, { "targetAppId": 4, "actionId": 2, "resultKey": "b" } ] }
```

## Tipps & Stolperfallen

- Ein scheiternder Zweig lässt den Step scheitern (je nach `onError`).

## Verwandte Elemente

- for_each – sequenziell
- invoke_action – einzeln
