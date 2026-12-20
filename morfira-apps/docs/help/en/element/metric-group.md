# Metric group (`metric-group`)

> Several metrics side by side in compact form — from one data row.

## Overview

Combines several KPIs in one row (typical dashboard header). All metrics read from the **same** data row (`rowIndex`, default 0); per metric: `{ label, column, prefix?, suffix?, formatter?, thresholds? }` and — as on the tile (`kpi`) — `icon`, `subtitle`, `subtitleColumn`, `tone` and `url`. In the current look (look generation 2), each metric is a tile of the second version, and the row wraps according to the width **of the element**: all side by side as long as each tile stays at least 200 px wide, otherwise half as many per row (4 → 2), otherwise one.

## Requirements & limits

- One data source for all tiles — the query returns one column per metric (e.g. `SELECT sum(a) AS umsatz, count(*) AS anzahl …`).
- The column key per metric is called `column` (not `valueColumn` as with `kpi`).
- `formatter` per metric is the cell format of the table (`{ "type": "money" }`, `{ "type": "percent" }` …) — better than `suffix: " €"` for monetary amounts: without a format, the number appears as on the tile (grouped, no decimal places from one thousand upward), whereas `money` writes it to the cent with currency.
- In `layout_page`, the group takes the full width of a row — in the `full` section as in `kpi-row` (ADR 0491).
- `thresholds` per metric as on the tile: `[{"value":1,"tone":"kritisch"}]` sets the tone, `color` (older form) only colors the digits. The highest threshold that the value reaches wins.
- `columns` is the number per row on wide space; in the current look the row wraps by itself on narrow space, and the element grows with its rows.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Metrics | `config.metrics` | JSON | – | – | Array, one tile per metric: [{"label":"Umsatz","column":"umsatz","formatter":{"type":"money"}},{"label":"Offen","column":"offen","tone":"warnung","url":"/app/rechnungen?status=offen"}]. Per metric: label, column (required); prefix, suffix; formatter (cell format as in the table, e.g. {"type":"money"}); thresholds ([{"value":1,"tone":"kritisch"}] or with "color"); plus, as on the tile, icon, subtitle (with ${row.<spalte>}), subtitleColumn, tone and url (click target). (Group: Data) |
| Data row | `config.rowIndex` | Number | – | `0` | (Group: Data, advanced) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2) the element sits on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is in a tab, dialog or form container, that container carries the card and the element has none of its own. No effect in the previous look. (Group: Appearance) |
| Columns per row | `config.columns` | Number | – | `4` | (Group: Appearance) |

## Examples

### Example 1: Dashboard header

```json
{ "type": "metric-group", "config": { "columns": 3, "metrics": [ { "label": "Revenue", "column": "umsatz", "formatter": { "type": "money" }, "url": "/app/rechnungen" }, { "label": "Orders", "column": "anzahl", "url": "/app/auftraege" }, { "label": "Avg. basket", "column": "avg_warenkorb", "formatter": { "type": "money" } } ] } }
```

### Example 2: With tone, subtitle and click target per metric

```json
{ "type": "metric-group", "config": { "columns": 4, "metrics": [ { "label": "Overdue", "column": "ueberfaellig", "icon": "boxicons:bx-error", "subtitle": "oldest for ${row.tage} days", "thresholds": [ { "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" } ], "url": "/app/rechnungen?status=ueberfaellig" }, { "label": "Open", "column": "offen", "tone": "warnung" }, { "label": "Paid", "column": "bezahlt", "tone": "gut" }, { "label": "Total", "column": "summe", "formatter": { "type": "money" } } ] } }
```

## Related elements

- kpi – single card
- comparison – target/actual
