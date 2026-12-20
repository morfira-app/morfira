# Comparison (`comparison`)

> Contrasts two values (e.g. target/actual, previous year/current) including the difference.

## Overview

Reads `currentColumn` (default `current`) and `previousColumn` (default `previous`) from the first data row and shows the deviation as a percentage or absolute value (`deltaFormat`). `invert` reverses the assessment when lower is better (e.g. costs).

## Requirements & limits

- The comparison column is called `previousColumn` — not `baselineColumn`.
- The data source delivers both values in **one** row.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Names what is being compared (e.g. "Revenue vs. previous month"). (Group: Content, core field) |
| Current column | `config.currentColumn` | Text | – | `current` | Column with the current value. (Group: Data, core field) |
| Previous column | `config.previousColumn` | Text | – | `previous` | Column with the comparison value. The difference between the two gives the change. (Group: Data, core field) |
| Delta format | `config.deltaFormat` | Selection | – | `percent` | Options: `percent`, `absolute` (Group: Appearance) |
| Prefix | `config.prefix` | Text | – | – | (Group: Appearance, advanced) |
| Suffix | `config.suffix` | Text | – | – | e.g.  € (Group: Appearance, advanced) |
| Lower = better | `config.invert` | Yes/No | – | `false` | (Group: Appearance, advanced) |

## Examples

### Example 1: Revenue vs. previous year

```json
{ "type": "comparison", "config": { "label": "Revenue", "currentColumn": "ist", "previousColumn": "vorjahr", "suffix": " €", "deltaFormat": "percent" } }
```

### Example 2: Costs (lower = better)

```json
{ "type": "comparison", "config": { "label": "Costs", "currentColumn": "ist", "previousColumn": "plan", "invert": true, "deltaFormat": "absolute" } }
```

## Related elements

- kpi – single value
- chart – series comparison
