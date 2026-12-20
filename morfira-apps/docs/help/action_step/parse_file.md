# Datei lesen (`parse_file`)

> Liest eine Datei über die Parser-Registry zu **Zeilen** unter `${vars.resultKey}` — ohne zu schreiben.

## Überblick

Der Einstieg in jede Kette „Datei → umformen → übergeben". Quelle ist `sourceKey` (Text, base64 oder das `{ base64 }`-Objekt aus `load_resource`) **oder** `resourceId`; `format` ist ein Registry-Schlüssel (`csv`, `json`, `xlsx`), `options` reicht die vom Parser deklarierten Einstellungen durch — Trennzeichen, Anführungszeichen, Kopfzeile, Blatt, Kopfzeilen-Nummer. Anders als `import_file` landet nichts im Record-Store: Die Zeilen reisen durch den Lauf.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `format` | `format` | string | ja | – | Parser-Schlüssel (`csv`, `json`, `xlsx`). |
| `sourceKey` | `sourceKey` | string | – | – | Variable mit dem Inhalt (Alternative zu `resourceId`). |
| `resourceId` | `resourceId` | string | – | – | Gespeicherte Ressource (token-aufgelöst). |
| `options` | `options` | object | – | – | Einstellungen des Formats (z. B. `{ "header": false }`). |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Zeilen-Array. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Datei ohne Kopfzeile lesen

```json
{ "type": "parse_file", "format": "csv", "sourceKey": "datei", "options": { "header": false }, "resultKey": "zeilen" }
```

### Beispiel 2: Angehängte Arbeitsmappe lesen

```json
{ "type": "parse_file", "format": "xlsx", "resourceId": "${vars.resourceId}", "resultKey": "zeilen" }
```

## Tipps & Stolperfallen

- Ohne `options` gelten die Vorgaben des Formats: erste Zeile = Spaltennamen, erstes Blatt. Eine kopflose Datei verliert damit still ihre erste Zeile, eine Arbeitsmappe mit Deckblatt liefert Kopfzeilen-Trümmer. Das Trennzeichen rät der CSV-Parser selbst (`delimiter: auto`).
- Ein `xlsx` reist base64-kodiert; `load_resource` davor liefert genau die passende Gestalt.

## Verwandte Elemente

- import_file – in eine Tabelle schreiben
- transform – Zeilen umformen
