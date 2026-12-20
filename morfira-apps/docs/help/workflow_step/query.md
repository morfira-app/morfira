# Abfrage (`query`)

> SELECT gegen eine (Ziel-)App; Zeilen → `${vars.resultKey}`.

## Überblick

Liest Daten in den Workflow. Ohne `connectorId` read-only auf dem lokalen Pool, sonst über den externen Connector der Ziel-App.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App-Kontext der Abfrage. |
| `query` | `query` | string | ja | – | SELECT-SQL (token-aufgelöst, parametrisiert). |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Zeilen-Array. |
| `connectorId` | `connectorId` | number | – | – | Externe Quelle; leer ⇒ lokaler Pool. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Offene Vorgänge

```json
{ "type": "query", "targetAppId": 3, "query": "SELECT * FROM vorgaenge WHERE offen", "resultKey": "rows" }
```

## Verwandte Elemente

- transform – umformen
- aggregate – verdichten
