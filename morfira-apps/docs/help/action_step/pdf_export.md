# PDF-Export (`pdf_export`)

> Serialisiert ein Zeilen-Array aus `${vars.sourceKey}` als .pdf-Tabelle.

## Überblick

Schnelle, einfache PDF-Tabelle (kein Layout-Editor). Für gestaltete Dokumente `render_report` nutzen. Die Schrift (Liberation Sans) ist eingebettet: €, typografische Anführungszeichen und Namen wie „Łukasz“ oder „Şükrü“ erscheinen, wie sie sind. Eine Zeile endet nach 120 Zeichen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Zeilen-Array. |
| `filename` | `filename` | string | – | `export.pdf` | Dateiname. |
| `title` | `title` | string | – | – | Optionaler Titel über der Tabelle. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Liste als PDF

```json
{ "type": "pdf_export", "sourceKey": "offene", "title": "Offene Posten" }
```

## Verwandte Elemente

- excel_export – Excel
- render_report – gestaltetes PDF
