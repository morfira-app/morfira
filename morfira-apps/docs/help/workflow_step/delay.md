# Warten (`delay`)

> Pausiert den Lauf für eine Anzahl Millisekunden (bis 300 s).

## Überblick

Wartet abbrechbar. Maximal 300.000 ms (5 Minuten) — länger als der Action-`delay`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `ms` | `ms` | number | ja | – | Wartezeit in ms (0–300000). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: 30 s warten

```json
{ "type": "delay", "ms": 30000 }
```

## Verwandte Elemente

- approval – auf Menschen warten
