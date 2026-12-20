# Chart (`chart`)

> A bar, line or pie chart (rendered as SVG).

## Overview

Visualizes series from `dataSource`/`sourceKey`. For each data row, `labelField` (label) and `valueField` (value) are read. `chartType` selects the representation.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `chartType` | `chartType` | Dropdown | – | `bar` | `bar` · `line` · `pie`. |
| `dataSource` | `dataSource` | Object | – | – | Own data source. Alternatively `sourceKey`. |
| `sourceKey` | `sourceKey` | Text | – | – | Variable key holding a rows array. |
| `labelField` | `labelField` | Text | – | `label` | Column for the label of each series entry. |
| `valueField` | `valueField` | Text | – | `value` | Column for the numeric value. |
| `color` | `color` | Color | – | `#2563eb` | Primary color of the series. |
| `height` | `height` | Number | – | `180` | Height in pt (60–500). |
| `title` | `title` | Text/token | – | – | Chart title (supports tokens). |

## Examples

### Example 1: Revenue per month

```json
{ "id": "b1", "type": "chart", "chartType": "bar", "sourceKey": "umsatzReihe", "labelField": "monat", "valueField": "umsatz", "title": "Revenue 2026" }
```

## Related elements

- table – the same data as a table
