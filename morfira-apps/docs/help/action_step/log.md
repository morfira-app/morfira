# Log (`log`)

> Schreibt eine token-aufgelöste Diagnosezeile ins Server-Log (kein DB-Effekt).

## Überblick

Reiner Debug-/Audit-Helfer. `level` steuert die Log-Stufe (`info`/`warn`/`error`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `level` | `level` | Auswahl | – | `info` | `info` · `warn` · `error`. |
| `message` | `message` | string | ja | – | Log-Text (token-aufgelöst). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Zwischenstand loggen

```json
{ "type": "log", "message": "Verarbeite ${vars.anzahl} Zeilen" }
```

## Verwandte Elemente

- notify – sichtbare Meldung
