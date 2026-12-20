# Pivot table (`pivot-table`)

> A cross table that aggregates data by row/column fields.

## Overview

Condenses raw data on the client into a matrix: `rowField` × `colField`, values from `valueField` aggregated by `agg` (`sum`/`count`/`avg`/`min`/`max`) — analyses without SQL GROUP BY.

## Requirements & limits

- With `agg: "count"`, `valueField` stays empty.
- The data source delivers **raw rows** (one per event) — the element does the condensing; for very large volumes, better to aggregate beforehand with SQL.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Row field | `config.rowField` | Text | – | – | e.g. region (Group: Data) |
| Column field | `config.colField` | Text | – | – | e.g. month (Group: Data) |
| Value field | `config.valueField` | Text | – | – | Empty when the aggregate is "Count". (Group: Data) |
| Aggregate | `config.agg` | Selection | – | `sum` | Options: `sum`, `count`, `avg`, `min`, `max` (Group: Data) |
| Total column | `config.showTotal` | Yes/No | – | `true` | (Group: Appearance) |

## Examples

### Example 1: Revenue region × month

```json
{ "type": "pivot-table", "config": { "rowField": "region", "colField": "monat", "valueField": "umsatz", "agg": "sum", "showTotal": true } }
```

## Related elements

- table – flat list
- chart – graphical
- aggregate (action) – condense beforehand
