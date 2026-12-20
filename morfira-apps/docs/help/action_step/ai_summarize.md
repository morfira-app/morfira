# KI-Zusammenfassen (`ai_summarize`)

> Fasst alle Zeilen aus `${vars.sourceKey}` zu einem Text zusammen → `${vars.resultKey}`.

## Überblick

Verdichtet ein Zeilen-Array zu einem Fließtext anhand des `promptTemplate`. `maxTokens` begrenzt die Länge.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Zeilen-Array. |
| `resultKey` | `resultKey` | string | ja | – | Variable für den Text. |
| `promptTemplate` | `promptTemplate` | string | ja | – | Anweisung an das Modell (token-aufgelöst). |
| `maxTokens` | `maxTokens` | number | – | – | Längenbegrenzung (bis 4096). |
| `model` | `model` | string | – | – | Modell; leer ⇒ Standardmodell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Wochenbericht

```json
{ "type": "ai_summarize", "sourceKey": "events", "resultKey": "bericht", "promptTemplate": "Fasse die Ereignisse als Bullet-Liste zusammen." }
```

## Verwandte Elemente

- ai_generate – freie Generierung
- aggregate – numerisch verdichten
