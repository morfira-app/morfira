# SQL-Editor (`sql-editor`)

> Eine read-only SQL-Konsole, die eine Abfrage ausführt und das Ergebnis als Tabelle zeigt.

## Überblick

Erlaubt Power-Usern, zur Laufzeit eine SELECT-Abfrage einzugeben und auszuführen — read-only, serverseitig erzwungen. `query` belegt das Start-SQL vor, `connectorId` wechselt auf eine externe Datenbank (leer = lokale DB), `dialect` steuert Highlighting/Generierung.

## Voraussetzungen & Grenzen

- Nur SELECT/WITH — Schreib-Statements weist der Server ab; `resultLimit` kappt bei maximal 1000 Zeilen.
- Das Start-SQL-Feld heißt `query` (nicht `defaultQuery`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| SQL-Dialekt | `config.dialect` | Auswahl | – | `postgres` | Optionen: `postgres`, `mysql`, `mariadb`, `mssql` (Fach: Daten) |
| Start-SQL | `config.query` | Text | – | – | Vorbelegtes SELECT. Nutzer können es zur Laufzeit anpassen (read-only). (Fach: Daten) |
| Connector-ID | `config.connectorId` | Zahl | – | – | Optional: ID eines externen Connectors. Leer = lokale Datenbank. (Fach: Daten, fortgeschritten) |
| Zeilen-Limit | `config.resultLimit` | Zahl | – | `200` | Maximale Anzahl zurückgegebener Zeilen (max. 1000). (Fach: Daten, fortgeschritten) |
| Automatisch ausführen | `config.autoRun` | Ja/Nein | – | `false` | Führt das Start-SQL beim Laden aus. (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Ad-hoc-Auswertung

```json
{ "type": "sql-editor", "config": { "query": "SELECT * FROM rechnungen LIMIT 50", "autoRun": true } }
```

## Verwandte Elemente

- sql-builder – grafische Abfrage
- table – feste Abfrage
