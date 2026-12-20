# Versuchen (Fehler abfangen) (`try`)

> Führt eine Sub-Aktion im SAVEPOINT aus; Fehler folgen dem `error`-Zweig statt den Lauf abzubrechen.

## Überblick

Fehlergrenze innerhalb der Transaktion. Erfolg ⇒ Zweig `success`; ein Fehler rollt nur bis zum SAVEPOINT zurück, legt die Meldung unter `${vars.errorKey}` ab und folgt dem Zweig `error`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `actionId` | `actionId` | number | ja | – | Abzusichernde Sub-Aktion. |
| `errorKey` | `errorKey` | string | – | `error` | Variable für die Fehlermeldung. |
| `resultKey` | `resultKey` | string | – | – | Ergebnis bei Erfolg. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Externen Call absichern

```json
{ "type": "try", "actionId": 14, "errorKey": "callError" }
```

## Verwandte Elemente

- invoke_action – ohne Absicherung
- condition – auf errorKey reagieren
