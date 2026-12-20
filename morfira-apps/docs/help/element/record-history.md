# Datensatz-Verlauf (`record-history`)

> Zeigt den Änderungsverlauf eines App-Datensatzes (Record-Store).

## Überblick

Listet die Änderungen eines Records (wer/wann/was) aus `collection`. Der Datensatz kommt aus `recordKey` (token-fähig, z. B. `${params.record_key}`) — oder, wenn leer, aus der ersten Zeile der Datenquelle. `showData` blendet zusätzlich den Daten-Snapshot je Änderung ein.

## Voraussetzungen & Grenzen

- Funktioniert nur für Record-Store-Datensätze — externe Quellen haben keinen Verlauf.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | (Fach: Inhalt) |
| Tabelle | `config.collection` | Text | – | – | Tabelle des angezeigten Datensatzes. (Fach: Daten) |
| Datensatz-Schlüssel | `config.recordKey` | Text/Token | – | – | Token für den record_key. Leer → erste Zeile der Datenquelle. (Fach: Daten) |
| Daten-Snapshot zeigen | `config.showData` | Ja/Nein | – | `false` | (Fach: Darstellung) |
| Max. Einträge | `config.maxEntries` | Zahl | – | `20` | (Fach: Ordnung) |

## Beispiele

### Beispiel 1: Verlauf auf der Detailseite

```json
{ "type": "record-history", "config": { "collection": "kontakte", "recordKey": "${params.record_key}", "maxEntries": 20 } }
```

## Verwandte Elemente

- record-form – Bearbeiten
- timeline – Zeitachse
