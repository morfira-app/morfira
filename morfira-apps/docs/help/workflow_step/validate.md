# Validieren (`validate`)

> Prüft Zeilen aus `${vars.sourceKey}` gegen deklarative Regeln → `${vars.resultKey}`.

## Überblick

Wie die Action-`validate`: Regeln (required/min/max/regex/in_list/unique …) je Feld; das Ergebnis enthält die Verstöße.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Zeilen-Array. |
| `resultKey` | `resultKey` | string | ja | – | Prüf-Ergebnis. |
| `rules` | `rules` | Liste | ja | – | Regeln (mind. 1). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Pflichtfeld

```json
{ "type": "validate", "sourceKey": "rows", "resultKey": "fehler", "rules": [ { "field": "kunde", "check": "required" } ] }
```

## Verwandte Elemente

- condition – auf Fehler reagieren
