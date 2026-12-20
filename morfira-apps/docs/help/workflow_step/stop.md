# Stopp (`stop`)

> Beendet den Lauf an dieser Stelle (terminaler Marker).

## Überblick

Terminiert den Workflow kontrolliert; optionaler `message`-Abschlusstext.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `message` | `message` | string | – | – | Optionaler Abschlusstext. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Abbruch bei Fehler

```json
{ "type": "stop", "message": "Abgebrochen: keine Daten" }
```

## Verwandte Elemente

- condition – vor dem Stopp prüfen
