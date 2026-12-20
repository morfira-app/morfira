# Chart (`chart`)

> Visualizes data series as a bar, line, pie, or donut chart.

## Overview

Reads a label per data row (`labelColumn`) and a value per data series (`datasetColumns`, an array of `{ field, label, color? }`) from the data source. The chart type and appearance are chosen in the configuration.

## Requirements & limits

- The data source delivers **one row per label** (e.g., per month) — aggregation belongs in the query, not in the element.
- Every `datasetColumns[].field` must be a column of the data source.
- `options.stacked` only takes effect with `chartType: "bar"`.
- **Do not set colors:** Without a value, from look generation 2 on the chart uses the app's accent color for the first series, a neutral tone for the second (so plan next to actual needs no color), and matching colors for further ones. A color you set (`color` per series, `options.colors`) always wins, stays put when the accent changes, and the surface linter reports it (`design.feinschliff`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text | – | – | Appears above the chart. Saves a separate text element next to it. (Group: Content) |
| Label column | `config.labelColumn` | Text | – | – | Column that supplies the axis labels — usually a date or a category. (Group: Data, core field) |
| Datasets | `config.datasetColumns` | JSON | – | – | Array: [{"field":"wert","label":"Wert","color":"#6366f1"}] (Group: Data, core field) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2) the element sits on a card with a title row — the same surface as tables, charts, tiles and forms on the page. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| Chart type | `config.chartType` | Selection | – | `bar` | Bar and line handle several datasets; pie and doughnut show shares of a whole. Options: `bar`, `line`, `pie`, `doughnut` (Group: Appearance, core field) |
| Stacked | `config.options.stacked` | Yes/No | – | `false` | only if `chartType` has one of these values: `bar`, `line` (Group: Appearance) |
| Legend | `config.options.legend` | Yes/No | – | `true` | (Group: Appearance) |
| Colors | `config.options.colors` | JSON | – | – | Array of hex colors (Group: Appearance, advanced) |
| Axis label | `config.options.labelFormat` | Selection | – | `auto` | How the values of the label column appear on the axis and in the tooltip. "Automatic" (default) formats only if every value is a point in time in ISO notation (e.g. 2026-11-13T20:00:00Z): if all are at midnight, the axis shows the date; if all are within two days, the time; otherwise date and time — in the language of the interface. For times, the first value and every change of day also carry the date, and the tooltip gives date and time for every point in time. Categories such as "2024" or "Model 1" and numbers stay unchanged. "Date", "Date and time" and "Time" fix the form; "Unchanged" shows the values raw. Options: `auto`, `date`, `datetime`, `time`, `none` (Group: Appearance) |

## Examples

### Example 1: Revenue per month

```json
{ "type": "chart", "config": { "chartType": "bar", "labelColumn": "monat", "datasetColumns": [ { "field": "umsatz", "label": "Revenue" } ] } }
```

### Example 2: Two series as lines — actual in the accent color, plan automatically neutral

```json
{ "type": "chart", "config": { "chartType": "line", "labelColumn": "monat", "datasetColumns": [ { "field": "ist", "label": "Actual" }, { "field": "plan", "label": "Plan" } ] } }
```

## In depth

<details>
<summary>Anti-example: valueColumn</summary>

**Not** like this — there is no `valueColumn`; series are always defined via `datasetColumns`:

```jsonc
{ "type": "chart", "config": { "chartType": "bar", "labelColumn": "monat", "valueColumn": "umsatz" } }
```

</details>

## Related elements

- sparkline – mini trend
- comparison – target/actual
- kpi – single value
