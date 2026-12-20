# Bericht rendern (`render_report`)

> Rendert eine Berichtsvorlage der App zu einem PDF-Download-Artefakt.

## Überblick

Verwendet eine im Berichts-Editor gestaltete Vorlage (`reportId`). Die Vorlagen-Datenquellen werden beim Rendern aufgelöst; Action-Variablen stehen als `${vars.*}` zur Verfügung.

Die Schrift (Liberation Sans, alle vier Schnitte) ist eingebettet: Der Bericht taugt so als lesbarer Teil einer **ZUGFeRD-Rechnung** — `e_invoice` mit `format: "zugferd"` und `pdf: { "source": "artifact" }` direkt danach macht aus ihm ein PDF/A-3 mit eingebetteter XML.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `reportId` | `reportId` | number | ja | – | ID der Berichtsvorlage. |
| `filename` | `filename` | string | – | `report.pdf` | Dateiname des PDFs. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Rechnung erzeugen

```json
{ "type": "render_report", "reportId": 12, "filename": "rechnung-${vars.nr}.pdf" }
```

## Verwandte Elemente

- save_resource – PDF dauerhaft ablegen
- send_email – PDF versenden
- e_invoice – aus dem Bericht eine ZUGFeRD-Rechnung machen
- pdf_export – einfache Tabelle
