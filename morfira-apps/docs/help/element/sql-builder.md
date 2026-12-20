# SQL-Builder (`sql-builder`)

> Stellt eine Abfrage grafisch zusammen (Tabellen/Spalten/Filter) statt per Hand-SQL.

## Überblick

Niedrigschwellige Alternative zum SQL-Editor: Tabellen, Joins, Spalten und Filter werden per Klick gewählt (`model` hält das visuelle Abfrage-Modell, entsteht üblicherweise zur Laufzeit); das generierte SQL läuft read-only wie beim SQL-Editor.

## Voraussetzungen & Grenzen

- `model` von Hand zu schreiben ist nicht vorgesehen — das Element leer platzieren, die Nutzer bauen die Abfrage im UI.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| SQL-Dialekt | `config.dialect` | Auswahl | – | `postgres` | Optionen: `postgres`, `mysql`, `mariadb`, `mssql` (Fach: Daten) |
| Connector-ID | `config.connectorId` | Zahl | – | – | Optional: ID eines externen Connectors. Leer = lokale Datenbank. (Fach: Daten, fortgeschritten) |
| Abfrage-Modell | `config.model` | JSON | – | – | Visuelles Query-Modell (Tabellen, Joins, Spalten, Filter). Wird üblicherweise im Builder zur Laufzeit erstellt. (Fach: Daten, fortgeschritten) |
| Zeilen-Limit | `config.resultLimit` | Zahl | – | `200` | Maximale Anzahl zurückgegebener Zeilen (max. 1000). (Fach: Daten, fortgeschritten) |

## Beispiele

### Beispiel 1: Grafische Abfrage

```json
{ "type": "sql-builder", "config": {} }
```

## Verwandte Elemente

- sql-editor – freies SQL
- table – feste Abfrage
