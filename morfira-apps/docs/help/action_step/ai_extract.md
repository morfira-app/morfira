# KI-Extrahieren (`ai_extract`)

> Zieht strukturierte Felder aus Freitext je Zeile → `${vars.resultKey}`.

## Überblick

Liest `textColumn` und extrahiert die in `schema` (Feldname→Typ-Hinweis) beschriebenen Felder je Zeile.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Zeilen-Array. |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Ergebnis. |
| `textColumn` | `textColumn` | string | ja | – | Spalte mit dem Freitext. |
| `schema` | `schema` | Objekt<string> | ja | – | Feldname → Typ-Hinweis (z. B. `{ betrag: "number" }`). |
| `model` | `model` | string | – | – | Modell; leer ⇒ Standardmodell. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Beträge aus Mails ziehen

```json
{ "type": "ai_extract", "sourceKey": "mails", "resultKey": "out", "textColumn": "body", "schema": { "betrag": "number", "faellig_am": "date" } }
```

## Verwandte Elemente

- ai_classify – kategorisieren
- ai_vision_extract – aus Scans
