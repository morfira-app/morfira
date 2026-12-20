# Als Ressource speichern (`save_resource`)

> Legt eine Datei aus `${vars.sourceKey}` dauerhaft als Ressource einer (Ziel-)App ab.

## Überblick

Quelle ist eine Datei-Hülle `{ base64, mimeType, filename }` — das PDF aus `render_report`, eine Datei aus `load_resource` oder ein `http_request` mit `responseAs: base64`. Abgelegt wird nur, was auch ein Upload oder Export liefern darf (Bilder, PDF, Office, CSV, Text, JSON, XML) und höchstens 10 MB groß ist; eine fremde HTML-Antwort wird abgewiesen. `${vars.resultKey}` erhält `{ id, url, filename }` — die `id` versendet `send_email` (`source: "resource"`), die `url` lässt sich in einem Datensatz ablegen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App, in der die Datei abgelegt wird. |
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit der Datei-Hülle (Punkt-Pfade erlaubt). |
| `filename` | `filename` | string | – | – | Anzeige-Dateiname (token-aufgelöst); leer ⇒ der Name der Quelle. |
| `retainYears` | `retainYears` | number | – | – | Aufbewahren (1–30 Jahre): Die Datei bleibt bis zum Ende des Kalenderjahres „heute + Jahre“ — die Datenbank lässt sie vorher weder löschen noch austauschen, und ohne Anmeldung gibt es sie nicht (auch nicht über ihre Adresse). Rechnungen: 8. `resultKey` erhält dann zusätzlich `retainUntil`. |
| `resultKey` | `resultKey` | string | – | – | Erhält `{ id, url, filename }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Bericht ablegen

Nach `render_report` mit `resultKey: "pdf"`:

```json
{ "type": "save_resource", "targetAppId": 3, "sourceKey": "pdf", "filename": "bericht-${vars.monat}.pdf", "resultKey": "ablage" }
```

### Beispiel 2: Eingangsrechnung aufbewahren

Nach `e_invoice_read` mit `resultKey: "eingang"` — die Ansicht als Beleg:

```json
{ "type": "save_resource", "targetAppId": 3, "sourceKey": "eingang.view", "retainYears": 8, "resultKey": "beleg" }
```

## Verwandte Elemente

- render_report – PDF erzeugen
- load_resource – Datei laden
- send_email – Datei versenden
