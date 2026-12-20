# KI: Zusammenfassen (`ai_summarize`)

> Fasst alle Zeilen aus `${vars.sourceKey}` zu einem Text zusammen → `${vars.resultKey}`.

## Überblick

Wie der Action-Step: `promptTemplate` steuert die Zusammenfassung.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Zeilen-Array. |
| `resultKey` | `resultKey` | string | ja | – | Text. |
| `promptTemplate` | `promptTemplate` | string | ja | – | Anweisung. |
| `maxTokens` | `maxTokens` | number | – | – | Längenbegrenzung (bis 4096). |
| `model` | `model` | string | – | – | Modell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Tagesbericht

```json
{ "type": "ai_summarize", "sourceKey": "events", "resultKey": "bericht", "promptTemplate": "Fasse als Stichpunkte zusammen." }
```

## Verwandte Elemente

- ai_completion – einzelner Aufruf
