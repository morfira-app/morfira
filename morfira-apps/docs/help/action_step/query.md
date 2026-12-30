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
- Ein Platzhalter mitten in einem Text in Anführungszeichen wird **nicht** ersetzt, und der Schritt bricht ab — verketten: `'%' || ${params.suche} || '%'`. Füllt der Platzhalter die Anführungszeichen ganz aus, ist das in Ordnung.
- „Probleme“ im Editor und `check_app` lassen die Datenbank das SQL von `query` und `write` lesen, **ohne es auszuführen**: Unbekannte Spalten, unbekannte Funktionen und unpassende Typen stehen dort, bevor jemand den Knopf drückt (ADR 0641). Ob ein Wert zur Laufzeit passt, zeigt erst der Testlauf.

## Verwandte Elemente

- write – schreibende SQL
- query_records – App-Record-Store lesen
- transform – Ergebnis umformen
