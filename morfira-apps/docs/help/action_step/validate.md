# Validieren (`validate`)

> Prüft die Zeilen aus `${vars.sourceKey}` gegen deklarative Regeln → `${vars.resultKey}`.

## Überblick

Datenqualitäts-Check ohne Code. `rules` listet Prüfungen (`required`, `min`, `max`, `min_length`, `max_length`, `regex`, `in_list`, `unique`) je Feld; das Ergebnis enthält die gefundenen Verstöße.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Zeilen-Array. |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Prüf-Ergebnis. |
| `rules` | `rules` | Liste | ja | – | Regeln `{ field, check, value?/pattern?/list?, message? }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Pflichtfelder prüfen

```json
{ "type": "validate", "sourceKey": "rows", "resultKey": "fehler", "rules": [ { "field": "email", "check": "regex", "pattern": ".+@.+" } ] }
```

## Verwandte Elemente

- condition – auf das Ergebnis reagieren
- transform – ungültige Zeilen filtern
