# Table (`table`)

> A data-driven table from a data source or from action variables.

## Overview

The central data block. The rows come either from its own `dataSource` (SQL/connector, resolved read-only at render time) or from `${vars.<sourceKey>}` (passed in by an action). `columns` defines order, header, width, alignment, cell format and optional totals.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `dataSource` | `dataSource` | Object | – | – | Own data source (SQL/connector). Alternatively `sourceKey`. |
| `sourceKey` | `sourceKey` | Text | – | – | Variable key holding a rows array (from the action `vars`). |
| `columns` | `columns` | List | – | `[]` | Columns `{ field, header, width?, align, format, summary }`. |
| `columns[].format` | `columns[].format` | Dropdown | – | `text` | `text` · `number` · `currency` · `date`. |
| `columns[].summary` | `columns[].summary` | Dropdown | – | `none` | `none` · `sum` · `avg` · `count` (summary row). |
| `fontSize` | `fontSize` | Number | – | `9` | Font size (5–24). |
| `striped` | `striped` | Yes/No | – | `true` | Alternating row color. |
| `showSummary` | `showSummary` | Yes/No | – | `false` | Show a summary row at the end of the table. |

## Examples

### Example 1: Line items from an action variable

An action stores the line items under `vars.positionen`; the table shows them with a summary row:

```json
{
  "id": "b1",
  "type": "table",
  "sourceKey": "positionen",
  "showSummary": true,
  "columns": [
    { "field": "bezeichnung", "header": "Item" },
    { "field": "menge", "header": "Quantity", "align": "right", "format": "number" },
    { "field": "betrag", "header": "Amount", "align": "right", "format": "currency", "summary": "sum" }
  ]
}
```

## Tips & pitfalls

- Set only `dataSource` OR `sourceKey` — `sourceKey` is the way to go when the data comes from the triggering action run.
- `format: "currency"`/`"date"` formats only the display; the raw value is kept for totals.

## Related elements

- chart – the same data as a chart
- kpi – a single metric
