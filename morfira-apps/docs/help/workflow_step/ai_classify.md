# KI: Klassifizieren (`ai_classify`)

> Ordnet jeder Zeile aus `${vars.sourceKey}` eine Kategorie zu → `${vars.resultKey}`.

## Überblick

Wie der Action-Step: Text aus `textColumn`, Kategorie aus `categories` in `resultColumn`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Zeilen-Array. |
| `resultKey` | `resultKey` | string | ja | – | Ergebnis. |
| `textColumn` | `textColumn` | string | ja | – | Textspalte. |
| `categories` | `categories` | string[] | ja | – | Erlaubte Kategorien. |
| `resultColumn` | `resultColumn` | string | – | `category` | Zielspalte. |
| `model` | `model` | string | – | – | Modell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Eingänge sortieren

```json
{ "type": "ai_classify", "sourceKey": "rows", "resultKey": "out", "textColumn": "text", "categories": ["A", "B"] }
```

## Verwandte Elemente

- ai_extract – Felder
- ai_summarize – verdichten
