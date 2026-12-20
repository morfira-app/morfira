# Sparkline (`sparkline`)

> A compact mini trend (line) without axes — ideal in cards/tables.

## Overview

Shows the trend of `valueColumn` (default `value`) across **all** data rows as a small line or area (`variant`); `showLast` adds the last value as a number.

## Requirements & limits

- The data source already delivers the series in the desired order (e.g. `ORDER BY datum`) — the element does not sort.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | (Group: Content) |
| Value column | `config.valueColumn` | Text | – | `value` | e.g. value (Group: Data) |
| Style | `config.variant` | Selection | – | `line` | Options: `line`, `area` (Group: Appearance) |
| Color | `config.color` | Color | – | – | (Group: Appearance) |
| Show last value | `config.showLast` | Yes/No | – | `true` | (Group: Appearance) |

## Examples

### Example 1: Revenue trend (last 30 days)

Data source: `SELECT datum, umsatz AS wert FROM umsaetze ORDER BY datum`

```json
{ "type": "sparkline", "config": { "valueColumn": "wert", "variant": "area", "label": "30-day trend" } }
```

## Related elements

- chart – full chart
- kpi – single value
- metric-group – KPIs
