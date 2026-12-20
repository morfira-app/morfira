# Detail-Karte (`detail-card`)

> Stellt einen einzelnen Datensatz als beschriftete Feldliste dar.

## Überblick

Zeigt eine Datenzeile (`rowIndex`, Standard 0) als Feld-Wert-Karte. `fields` wählt und beschriftet die Felder (`[{ column, label }]`); leer = alle Spalten der Zeile.

## Voraussetzungen & Grenzen

- Der Feld-Schlüssel je Eintrag heißt `column` (nicht `field`).
- Typischer Detail-Flow: Datenquelle filtert über `${params.…}` auf genau einen Datensatz.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | (Fach: Inhalt) |
| Felder | `config.fields` | JSON | – | – | Array: [{"column":"name","label":"Name"}]. Leer = alle Spalten der Zeile. (Fach: Daten) |
| Datenzeile | `config.rowIndex` | Zahl | – | `0` | (Fach: Daten, fortgeschritten) |

## Beispiele

### Beispiel 1: Kundendetails

```json
{ "type": "detail-card", "config": { "title": "Kunde", "fields": [ { "column": "name", "label": "Name" }, { "column": "email", "label": "E-Mail" } ] } }
```

## Verwandte Elemente

- table – Liste
- record-form – Bearbeiten
- json – Rohansicht
