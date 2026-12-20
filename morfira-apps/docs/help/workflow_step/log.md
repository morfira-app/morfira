# Protokoll (`log`)

> Schreibt eine token-aufgelöste Meldung ins Step-Protokoll (Diagnose).

## Überblick

Reiner Diagnose-Helfer; `level` = `info`/`warn`/`error`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `message` | `message` | string | ja | – | Meldung (token-aufgelöst). |
| `level` | `level` | Auswahl | – | `info` | `info` · `warn` · `error`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Marker

```json
{ "type": "log", "message": "Schritt 3 erreicht" }
```

## Verwandte Elemente

- notify – sichtbar machen
