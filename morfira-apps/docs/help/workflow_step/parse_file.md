# Datei lesen (`parse_file`)

> Liest eine Datei über die Parser-Registry zu **Zeilen** unter `${vars.resultKey}` — ohne zu schreiben.

## Überblick

Der Schritt, mit dem ein zeit- oder ereignisgesteuerter Import ohne Umweg über eine Aktion beginnt: Ein Eingangskanal legt die Datei als Ressource ab und löst `resource:uploaded` aus, dieser Schritt macht Zeilen daraus. Quelle ist `sourceKey` (Text, base64 oder das `{ base64 }`-Objekt aus `load_resource`) **oder** `resourceId` — dann wird `targetAppId` gebraucht, denn die Ressource gehört einer App. `options` reicht die Einstellungen des Formats durch.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `format` | `format` | string | ja | – | Parser-Schlüssel (`csv`, `json`, `xlsx`). |
| `sourceKey` | `sourceKey` | string | – | – | Variable mit dem Inhalt (Alternative zu `resourceId`). |
| `targetAppId` | `targetAppId` | number | – | – | App der Ressource — nur bei `resourceId`. |
| `resourceId` | `resourceId` | string | – | – | Gespeicherte Ressource (token-aufgelöst). |
| `options` | `options` | object | – | – | Einstellungen des Formats (z. B. `{ "sheet": "Bestand" }`). |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Zeilen-Array. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Angehängte Tabelle aus dem Postfach lesen

```json
{ "type": "parse_file", "format": "xlsx", "targetAppId": 3, "resourceId": "${vars.resourceId}", "resultKey": "zeilen" }
```

## Tipps & Stolperfallen

- Der Trigger `resource:uploaded` liefert `resourceId` und `mimeType` — ein Filter darauf trennt Tabellen von Belegen.

## Verwandte Elemente

- load_resource – Bytes
- transform – Zeilen umformen
- http_request – übergeben
