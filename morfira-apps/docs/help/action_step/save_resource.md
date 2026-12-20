# Als Ressource speichern (`save_resource`)

> Persistiert ein erzeugtes Export-Artefakt (Excel/PDF/Report) in `application_resource`.

## Überblick

Macht ein zuvor erzeugtes Download-Artefakt dauerhaft (z. B. ein PDF für späteren Abruf). Ohne `artifactIndex` wird das zuletzt erzeugte Artefakt gespeichert; `${vars.resultKey}` erhält `{ id, url, filename }`. Grenze wie beim Upload: höchstens 10 MB. Eine gespeicherte Datei lässt sich mit `send_email` (`source: "resource"`) versenden.

Mit `sourceKey` wird statt eines Artefakts eine Datei-Hülle `{ base64, mimeType, filename }` aus den Variablen abgelegt — etwa der Prüfbericht einer E-Rechnung (`erechnung.reportFile`), der kein Download werden soll.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | – | – | Datei-Hülle aus `${vars.*}` (Punkt-Pfade erlaubt) statt eines Artefakts; schlägt `artifactIndex`. |
| `artifactIndex` | `artifactIndex` | number | – | – | Index in der Artefaktliste; leer ⇒ letztes Artefakt. |
| `filename` | `filename` | string | – | – | Anzeige-Dateiname (überschreibt den des Artefakts). |
| `retainYears` | `retainYears` | number | – | – | Aufbewahren (1–30 Jahre): Die Datei bleibt bis zum Ende des Kalenderjahres „heute + Jahre“ — die Datenbank lässt sie vorher weder löschen noch austauschen, und ohne Anmeldung gibt es sie nicht (auch nicht über ihre Adresse). Rechnungen: 8. `resultKey` erhält dann zusätzlich `retainUntil`. |
| `resultKey` | `resultKey` | string | – | – | Erhält `{ id, url, filename }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: PDF ablegen

Nach einem `render_report`-Schritt:

```json
{ "type": "save_resource", "filename": "rechnung.pdf", "resultKey": "ablage" }
```

### Beispiel 2: Prüfbericht einer E-Rechnung aufbewahren

Nach `e_invoice` mit `resultKey: "erechnung"`:

```json
{ "type": "save_resource", "sourceKey": "erechnung.reportFile", "resultKey": "bericht" }
```

### Beispiel 3: Rechnung acht Jahre aufbewahren

Nach `e_invoice` mit `resultKey: "erechnung"`:

```json
{ "type": "save_resource", "sourceKey": "erechnung.file", "retainYears": 8, "resultKey": "beleg" }
```

## Verwandte Elemente

- render_report – PDF erzeugen
- excel_export / pdf_export – Artefakte
- send_email – gespeicherte Datei versenden
