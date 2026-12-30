# Schreiben (`write`)

> Führt ein INSERT/UPDATE/DELETE aus; die betroffene Zeilenzahl landet unter `${vars.resultKey}`.

## Überblick

Der schreibende SQL-Step. Wie `query` token-aufgelöst und parametrisiert, läuft aber auf dem Transaktions-Client des Laufs — bei einem späteren Fehler wird alles zurückgerollt (Atomarität).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `query` | `query` | string | ja | – | INSERT/UPDATE/DELETE (token-aufgelöst, parametrisiert). |
| `resultKey` | `resultKey` | string | – | – | Optionaler Variablenname für die betroffene Zeilenzahl. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Status setzen

```json
{ "type": "write", "query": "UPDATE rechnungen SET status = 'bezahlt' WHERE id = ${vars.id}" }
```

## Tipps & Stolperfallen

- Für App-eigene Daten besser `upsert_record`/`delete_record` (Record-Store) statt roher SQL.
- Der Testlauf führt `write` nicht aus. Ein Fehler im SQL steht deshalb unter „Probleme“ — die Datenbank liest die Anweisung dort, ohne sie auszuführen (siehe `query`).

## Verwandte Elemente

- query – lesen
- upsert_record – Record-Store schreiben
