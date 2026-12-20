# Aggregieren (`aggregate`)

> Berechnet Kennzahlen über `${vars.sourceKey}` (optional `groupBy`) → `${vars.resultKey}`.

## Überblick

Verdichtet Zeilen zu Kennzahlen. `operations` listet Aggregate (`count`, `count_distinct`, `sum`, `avg`, `min`, `max`, `first`, `last`, `collect`); mit `groupBy` je Gruppe eine Zeile.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Eingangs-Array. |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Ergebnis. |
| `groupBy` | `groupBy` | string | – | – | Gruppierungsfeld; leer ⇒ eine Gesamt-Zeile. |
| `operations` | `operations` | Liste | ja | – | Aggregate `{ op, field?, resultField? }` (mind. 1). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Umsatz je Kunde

```json
{ "type": "aggregate", "sourceKey": "rows", "resultKey": "summe", "groupBy": "kunde", "operations": [ { "op": "sum", "field": "betrag", "resultField": "umsatz" } ] }
```

## Verwandte Elemente

- transform – Zeilen umformen
- chart-/kpi-Elemente – Ergebnis anzeigen
