# Pivot-Tabelle (`pivot-table`)

> Eine Kreuztabelle, die Daten nach Zeilen-/Spaltenfeldern aggregiert.

## Überblick

Verdichtet Rohdaten clientseitig zu einer Matrix: `rowField` × `colField`, Werte aus `valueField` aggregiert per `agg` (`sum`/`count`/`avg`/`min`/`max`) — Auswertungen ohne SQL-GROUP-BY.

## Voraussetzungen & Grenzen

- Bei `agg: "count"` bleibt `valueField` leer.
- Die Datenquelle liefert **Rohzeilen** (eine je Ereignis) — die Verdichtung macht das Element; sehr große Mengen besser vorab per SQL aggregieren.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Zeilenfeld | `config.rowField` | Text | – | – | z. B. region (Fach: Daten) |
| Spaltenfeld | `config.colField` | Text | – | – | z. B. month (Fach: Daten) |
| Wertfeld | `config.valueField` | Text | – | – | Leer bei Aggregat 'Anzahl'. (Fach: Daten) |
| Aggregat | `config.agg` | Auswahl | – | `sum` | Optionen: `sum`, `count`, `avg`, `min`, `max` (Fach: Daten) |
| Summenspalte | `config.showTotal` | Ja/Nein | – | `true` | (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Umsatz Region × Monat

```json
{ "type": "pivot-table", "config": { "rowField": "region", "colField": "monat", "valueField": "umsatz", "agg": "sum", "showTotal": true } }
```

## Verwandte Elemente

- table – flache Liste
- chart – grafisch
- aggregate (Aktion) – vorab verdichten
