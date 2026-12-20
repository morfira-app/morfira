# KI: Extrahieren (`ai_extract`)

> Zieht strukturierte Felder aus Freitext je Zeile → `${vars.resultKey}`.

## Überblick

Wie der Action-Step: `schema` (Feld→Typ) je `textColumn`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Zeilen-Array. |
| `resultKey` | `resultKey` | string | ja | – | Ergebnis. |
| `textColumn` | `textColumn` | string | ja | – | Textspalte. |
| `schema` | `schema` | Objekt<string> | ja | – | Feld → Typ-Hinweis. |
| `model` | `model` | string | – | – | Modell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Daten ziehen

```json
{ "type": "ai_extract", "sourceKey": "rows", "resultKey": "out", "textColumn": "text", "schema": { "datum": "date" } }
```

## Verwandte Elemente

- ai_classify – Kategorie
- ai_vision_extract – aus Scans
