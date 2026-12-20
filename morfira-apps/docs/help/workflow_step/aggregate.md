# Aggregieren (`aggregate`)

> Berechnet Kennzahlen über `${vars.sourceKey}` (optional `groupBy`) → `${vars.resultKey}`.

## Überblick

Wie die Action-`aggregate`: Aggregate (count/sum/avg/min/max/…) je Gruppe oder gesamt.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Eingangs-Array. |
| `resultKey` | `resultKey` | string | ja | – | Ergebnis. |
| `groupBy` | `groupBy` | string | – | – | Gruppierungsfeld. |
| `operations` | `operations` | Liste | ja | – | Aggregate (mind. 1). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Anzahl je Status

```json
{ "type": "aggregate", "sourceKey": "rows", "resultKey": "k", "groupBy": "status", "operations": [ { "op": "count" } ] }
```

## Verwandte Elemente

- transform – umformen
