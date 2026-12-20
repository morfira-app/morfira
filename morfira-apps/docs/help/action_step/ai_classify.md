# KI-Klassifizieren (`ai_classify`)

> Ordnet jeder Zeile aus `${vars.sourceKey}` eine Kategorie zu → `${vars.resultKey}`.

## Überblick

Batch-LLM (tool-los, env-gegatet). Liest den Text aus `textColumn`, ordnet eine der `categories` zu und schreibt sie in `resultColumn`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Zeilen-Array. |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Ergebnis. |
| `textColumn` | `textColumn` | string | ja | – | Spalte mit dem zu klassifizierenden Text. |
| `categories` | `categories` | string[] | ja | – | Erlaubte Kategorien. |
| `resultColumn` | `resultColumn` | string | – | `category` | Zielspalte für die Kategorie. |
| `model` | `model` | string | – | – | Modell aus Cores Registry; leer ⇒ Standardmodell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Tickets einordnen

```json
{ "type": "ai_classify", "sourceKey": "tickets", "resultKey": "out", "textColumn": "text", "categories": ["Frage", "Beschwerde", "Lob"] }
```

## Verwandte Elemente

- ai_extract – Felder ziehen
- ai_summarize – zusammenfassen
