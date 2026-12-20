# Warten (`delay`)

> Wartet (abbrechbar) eine Anzahl Millisekunden.

## Überblick

Pausiert den Lauf. Maximal 60.000 ms (60 s) in einer Aktion.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `ms` | `ms` | number | ja | – | Wartezeit in Millisekunden (0–60000). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: 2 Sekunden warten

```json
{ "type": "delay", "ms": 2000 }
```

## Verwandte Elemente

- Workflow-`delay` – längere Wartezeiten (bis 300 s)
