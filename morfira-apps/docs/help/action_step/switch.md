# Switch (`switch`)

> Mehrfache Verzweigung anhand eines token-aufgelösten Werts (N benannte Ausgänge).

## Überblick

Verzweigt anhand von `field`. Jeder `case` (`{ value, handle }`) entspricht einer Ausgangskante im Flow; trifft kein Fall, geht es über `defaultHandle` weiter.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `field` | `field` | string | ja | – | Zu prüfender Wert (token-aufgelöst). |
| `cases` | `cases` | Liste | ja | – | Fälle `{ value, handle }` (mind. 1). |
| `defaultHandle` | `defaultHandle` | string | – | `default` | Ausgang, wenn kein Fall passt. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Nach Status verzweigen

```json
{ "type": "switch", "field": "${vars.status}", "cases": [ { "value": "offen", "handle": "a" }, { "value": "bezahlt", "handle": "b" } ] }
```

## Verwandte Elemente

- condition – Ja/Nein
- for_each – über Zeilen iterieren
