# Bericht rendern (`render_report`)

> Rendert eine Berichtsvorlage einer (Ziel-)App zu einem PDF unter `${vars.resultKey}`.

## Überblick

Workflows haben keinen Download-Kanal — das PDF (filename/base64/mimeType) landet als Variable: `send_email` hängt es an (`source: "var"`), `save_resource` legt es dauerhaft ab, `http_request` lädt es hoch, `e_invoice` macht daraus eine ZUGFeRD-Rechnung (`pdf: { "source": "var", "sourceKey": … }`; die Schrift ist eingebettet).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App der Berichtsvorlage. |
| `reportId` | `reportId` | number | ja | – | ID der Vorlage. |
| `filename` | `filename` | string | – | `report.pdf` | Dateiname. |
| `resultKey` | `resultKey` | string | – | – | PDF-Artefakt hier ablegen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Report für Versand

```json
{ "type": "render_report", "targetAppId": 3, "reportId": 12, "resultKey": "pdf" }
```

## Verwandte Elemente

- send_email – versenden
- save_resource – ablegen
- http_request – hochladen
- e_invoice – ZUGFeRD-Rechnung daraus machen
