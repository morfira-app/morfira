# KI-Antwort (`ai_completion`)

> Ein einzelner LLM-Aufruf; die Antwort landet in `${vars.resultKey}`.

## Überblick

Generiert Text aus `prompt` (+ optional `systemPrompt`). `temperature` (0–1) und `maxTokens` steuern die Ausgabe.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `prompt` | `prompt` | string | ja | – | Prompt (token-aufgelöst). |
| `systemPrompt` | `systemPrompt` | string | – | – | System-Anweisung. |
| `resultKey` | `resultKey` | string | ja | – | Variable für die Antwort. |
| `maxTokens` | `maxTokens` | number | – | – | Längenbegrenzung (bis 8000). |
| `temperature` | `temperature` | number | – | – | Kreativität 0–1. |
| `model` | `model` | string | – | – | Modell; leer ⇒ Standardmodell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Zusammenfassung

```json
{ "type": "ai_completion", "prompt": "Fasse zusammen: ${vars.text}", "resultKey": "kurz" }
```

## Verwandte Elemente

- ai_condition – Entscheidung
- ai_summarize – über Zeilen
