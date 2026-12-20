# KI-Text erzeugen (`ai_generate`)

> Freie LLM-Textgenerierung; die Antwort landet als Text unter `${vars.resultKey}`.

## Überblick

Generiert Text aus `prompt` (+ optional `systemPrompt`), beide token-aufgelöst. `temperature` (0–2) steuert die Kreativität.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `prompt` | `prompt` | string | ja | – | Nutzer-Prompt (token-aufgelöst). |
| `systemPrompt` | `systemPrompt` | string | – | – | Optionale System-Anweisung. |
| `resultKey` | `resultKey` | string | ja | – | Variable für den erzeugten Text. |
| `maxTokens` | `maxTokens` | number | – | – | Längenbegrenzung (bis 4096). |
| `temperature` | `temperature` | number | – | – | Kreativität 0–2. |
| `model` | `model` | string | – | – | Modell; leer ⇒ Standardmodell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Antwortentwurf

```json
{ "type": "ai_generate", "prompt": "Schreibe eine freundliche Antwort auf: ${vars.frage}", "resultKey": "antwort" }
```

## Verwandte Elemente

- ai_summarize – über Zeilen
- notify/send_email – Ergebnis zustellen
