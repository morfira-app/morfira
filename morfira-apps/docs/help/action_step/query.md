# Abfrage (`query`)

> Führt ein parametrisiertes SELECT aus; die Zeilen landen unter `${vars.resultKey}`.

## Überblick

Liest Daten in den Lauf. Die `query` ist read-only und token-aufgelöst (Platzhalter werden als gebundene Parameter eingesetzt, nicht string-konkateniert). Ohne `connectorId` läuft sie auf der Plattform-DB, sonst über eine externe Datenquelle (Connector).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `query` | `query` | string | ja | – | SELECT-SQL (read-only, token-aufgelöst → gebundene Parameter). |
| `resultKey` | `resultKey` | string | ja | – | Variablenname, unter dem das Zeilen-Array abgelegt wird. |
| `connectorId` | `connectorId` | number | – | – | Externe Datenquelle; leer ⇒ lokaler Pool. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Offene Posten lesen

```json
{ "type": "query", "query": "SELECT * FROM rechnungen WHERE status = ${vars.status}", "resultKey": "offene" }
```

## Tipps & Stolperfallen

- Nur SELECT — für Schreibzugriffe `write` oder `upsert_record` nutzen.
- Niemals Werte in den SQL-String einsetzen; immer `${…}`-Token verwenden (injektionssicher).

## Verwandte Elemente

- write – schreibende SQL
- query_records – App-Record-Store lesen
- transform – Ergebnis umformen
