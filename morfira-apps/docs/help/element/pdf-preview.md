# PDF-Vorschau (`pdf-preview`)

> Rendert eine Berichtsvorlage live als PDF auf der Seite.

## Überblick

Erzeugt das PDF der Berichtsvorlage `reportId` serverseitig und zeigt es eingebettet; mit `autoLoad` (Standard) neu bei jedem Öffnen und bei Parameteränderung. `showDownload` bietet den Download an.

## Voraussetzungen & Grenzen

- `reportId` ist Pflicht und muss auf eine **aktive** Berichtsvorlage der App zeigen (Admin → Berichte).
- Die Vorlage bekommt die aktuellen Seiten-Parameter — Berichte mit `${vars.…}`-Bezug brauchen entsprechende Werte.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Berichtsvorlage | `config.reportId` | Zahl | – | – | ID einer aktiven application_report (Admin → Berichte). Pflicht. (Fach: Daten, Kernfeld) |
| Höhe | `config.height` | Text | – | `600px` | z. B. 600px (Fach: Darstellung) |
| Maximale Höhe | `config.maxHeight` | Text | – | – | (Fach: Darstellung, fortgeschritten) |
| Automatisch laden | `config.autoLoad` | Ja/Nein | – | `true` | PDF beim Öffnen und bei Parameteränderung (debounced) erzeugen. (Fach: Verhalten, Kernfeld) |
| Herunterladen-Knopf zeigen | `config.showDownload` | Ja/Nein | – | `true` | (Fach: Ausgabe) |
| Dateiname beim Herunterladen | `config.downloadFilename` | Text | – | – | z. B. dokument.pdf nur wenn `showDownload` = `true` (Fach: Ausgabe, fortgeschritten) |
| Beschriftung des Herunterladen-Knopfs | `config.downloadLabel` | Text/Token | – | – | nur wenn `showDownload` = `true` (Fach: Ausgabe, fortgeschritten) |

## Beispiele

### Beispiel 1: Berichtsvorschau mit Download

```json
{ "type": "pdf-preview", "config": { "reportId": 12, "downloadFilename": "rechnung-${params.nummer}.pdf" } }
```

## Verwandte Elemente

- image – Bild
- iframe – externe Seite
- render_report (Aktion) – PDF erzeugen
