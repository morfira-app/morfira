# Verzweigung (switch) (`switch`)

> Mehrfache Verzweigung anhand eines token-aufgelösten Werts (N benannte Ausgänge).

## Überblick

Verzweigt anhand `field`; jeder `case` (`{ value, handle }`) ist eine Ausgangskante, sonst `defaultHandle`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `field` | `field` | string | ja | – | Zu prüfender Wert (token-aufgelöst). |
| `cases` | `cases` | Liste | ja | – | Fälle `{ value, handle }` (mind. 1). |
| `defaultHandle` | `defaultHandle` | string | – | `default` | Ausgang ohne Treffer. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Nach Priorität

```json
{ "type": "switch", "field": "${vars.prio}", "cases": [ { "value": "hoch", "handle": "a" } ] }
```

## Verwandte Elemente

- condition – Ja/Nein
