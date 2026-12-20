# Datei-Upload (`file-upload`)

> Lädt eine Datei hoch und stellt sie als Ressource/Wert für Aktionen bereit.

## Überblick

Nimmt eine Datei entgegen (Größenlimit via `maxSizeMb`, Typen via `accept`). `storage` entscheidet den publizierten Wert: `"server"` legt die Datei dauerhaft als App-Ressource ab (`${page.elements.<ref>.value}` = Ressourcen-URL, `…meta.id` = Ressourcen-ID); `"inline"` (Standard) hält sie nur im Browser (`value` = Dateiname, Base64 unter `…meta.dataUrl`).

## Voraussetzungen & Grenzen

- Für dauerhafte Anhänge und die OCR-/Vision-Kette `storage: "server"` verwenden — nur dann existiert eine Ressource.
- Die Weiterverarbeitung übernimmt eine Aktion (`import_file`/`load_resource`/`ocr_extract`) — das Element verarbeitet selbst nichts.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | (Fach: Inhalt) |
| Hilfetext | `config.helpText` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Akzeptierte Typen | `config.accept` | Text | – | – | z. B. .csv,image/* (Fach: Verhalten) |
| Max. Größe (MB) | `config.maxSizeMb` | Zahl | – | `5` | (Fach: Verhalten) |
| Speicherort | `config.storage` | Auswahl | – | `inline` | Server: Datei wird dauerhaft abgelegt, der Wert ist die Ressourcen-URL (für Anhänge an Datensätze). Optionen: `inline`, `server` (Fach: Ausgabe) |

## Beispiele

### Beispiel 1: Beleg hochladen (dauerhaft)

```json
{ "type": "file-upload", "config": { "label": "Beleg", "storage": "server", "accept": ".pdf,image/*", "maxSizeMb": 10 } }
```

## Verwandte Elemente

- record-form – Formular mit Datei
- image – Bildanzeige
