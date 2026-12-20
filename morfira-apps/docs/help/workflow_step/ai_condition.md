# KI-Entscheidung (`ai_condition`)

> Ein LLM trifft eine Ja/Nein-Entscheidung und verzweigt über true/false.

## Überblick

Stellt dem Modell eine `question`; je nach Antwort folgt der Graph der true- bzw. false-Kante. Das Ergebnis kann unter `resultKey` festgehalten werden.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `question` | `question` | string | ja | – | Ja/Nein-Frage (token-aufgelöst). |
| `systemPrompt` | `systemPrompt` | string | – | – | System-Anweisung. |
| `resultKey` | `resultKey` | string | – | – | Entscheidung hier ablegen. |
| `model` | `model` | string | – | – | Modell; leer ⇒ Standardmodell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Beschwerde?

```json
{ "type": "ai_condition", "question": "Ist ${vars.text} eine Beschwerde?" }
```

## Verwandte Elemente

- condition – regelbasiert
- ai_classify – mehrere Kategorien
