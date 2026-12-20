# Element choice (`element-wahl`)

> Which building block for which purpose — for each block when to use it and when not (page header, tile, metric group, tabs, detail card, timeline, status, progress) and which chart type fits which question.

## Overview

Wrong building blocks are the most common reason a page looks “generated”. The choice follows the question the element answers. **What belongs on a page** — a header or none, tiles only with a target, one main list — is governed by `design.seiten-anatomie`; this page covers **which building block** implements it.

**Structure, metrics and detail — when to use, when not to:**

| Building block | When to use | When not to use |
|---|---|---|
| `page-header` | The page has a main action or something to say that its name does not: title, one sentence of purpose (`description`), at most two buttons. | As a heading above a table — that is the element's `title`. No `text` element as a page header; without a header the platform shows the page title in the current look (rule 1 in `design.seiten-anatomie`). |
| `kpi` | One number with its own query that leads to an action: label, subtitle line (`subtitle`), tone (`tone` or `thresholds` with `tone`), click target (`url`). Whether a tile belongs at all: rule 2 in `design.seiten-anatomie`. | Several numbers from one query (→ `metric-group`); a state in words (→ `status`); a number that leads to no action — leave it out. |
| `metric-group` | Several metrics from **one** data row — one query, one column per metric; per metric the same settings as on the tile, plus `formatter`. In the current look the row wraps by width (4 → 2 → 1). In `layout_page` the group takes the full width — in the `full` section as in `kpi-row`, there as a row of its own before or after individual tiles. | Numbers from different sources or at different places on the page (→ individual `kpi`); more than four numbers — that is an analysis (`dashboard`) or a table. |
| `tabs` | Two or more lists on one page: one tab per list with a counter (`count: true`); tiles jump in with `#<urlKey>=<key>`. | Lists that must be read at the same time (then one below the other, section `lists`); as a substitute for menu items pointing to pages of their own. |
| `detail-card` | **One** record to read: the selected row next to the list (page type `liste-detail`), the response of a service; per field a `formatter` as in the table. | The record is to be changed (→ `record-form`); many records (→ `table`); a single number (→ `kpi`). |
| `timeline` | The history of **one** case: a few dated entries in time order, such as the steps of a complaint — in a tab or next to the detail card. | Scheduling appointments (→ `calendar`); many entries that are filtered or sorted (→ `table` with a date column). |
| `status` | **One** state of a whole, in words, from one data row: “Interface: disrupted”; the label per value via `mappings`. | The state per record (→ badge in the table, format `badge`); a number with an assessment (→ `kpi` with `tone`). |
| `progress` | **One** progress toward a fixed target, where the bar is the message: “Budget: 72 % used” (`max` set). | Progress per record (→ table format `progress`); a percentage without a target (→ `kpi`). |

**Not yet on the section card:** in the current look (look generation 2), `detail-card` keeps its previous surface instead of the card that table, chart, tabs and tile use.

**Status, progress, timeline:** `timeline`, `status` and `progress` sit on the card, take the app's accent by default and know the tones (`tone`, as on the tile). Even so, the “when to use” column applies to them: whatever the table can do (badge, format `progress`), the table does.

**Other single values:** `gauge` only when a value is read within a tolerance band (utilization, temperature) — never as decoration for ordinary numbers. `computed` for values derived from other elements on the page.

**Charts — the form follows the question** (`chart`, field `chartType`):
- Development over time → **line** (`line`). Many points, trends, seasonal patterns.
- Shares of a whole → **donut/pie** (`doughnut`/`pie`) — only with FEW parts (≤ 5); from six parts on it becomes a bar chart.
- Comparison between categories → **bar** (`bar`). Also for rankings.
- Distribution/outliers → a table with sorting beats any chart.
- **Do not set colors:** without `datasetColumns[].color` and `options.colors` the series follow the app's accent in the current look; colors that are set win and stay blue in an amber app. The UI linter reports them.

**Collections:** `table` is the default (filter, sorting, inline editing, standard actions built in); further lists on the same page go in `tabs` (above). `kanban` ONLY when entries MOVE between a few status columns and dragging is the work step. `calendar` when the date is the dominant dimension; for **scheduling** (who works when where) a calendar with a period (`endColumn`) in the resources view (`view: "resources"`) that fills the page (page type `planung`) — not one row per day and not a table with date columns. `record-form` for data entry — the fields come from the collection schema, never as a copy in the element.

**Counter, warehouse, construction site:** If the list is operated with a finger on a tablet, it is a `table` with `options.cards: true` — each row a card with title, status badge and large buttons for the next step (`cardTitle`, `cardBadges`, `cardFields`). If it stays a table with columns, then at least `options.touch: true` for finger-sized row buttons.

## Requirements & limits

- First the question, then the building block: “What does the user want to read or do here?” — an element that answers no question goes.
- A donut with more than five segments is unreadable — use a bar chart instead.
- No `gauge`/`iframe`/`html` as decoration: every element must carry data or an action.

## Examples

### Example 1: The same number, three correct forms

“How many requests are open?” → `kpi` with a target. “How has that developed over the year?” → chart with a line. “How is that distributed across the departments?” → chart with bars:

```jsonc
// kpi: the number, put in context and with a target
{ "type": "kpi", "config": { "label": "Open requests", "valueColumn": "offen", "subtitle": "oldest for ${row.tage} days", "url": "/app/antraege?status=offen" } }
// chart: trend → line, comparison → bar, share (≤ 5 parts) → doughnut — without colors
{ "type": "chart", "config": { "chartType": "line", "labelColumn": "monat" } }
```

### Example 2: The building blocks in brief

For each building block the core of the configuration (data sources omitted; complete examples in `element.<typ>`):

```jsonc
{ "type": "page-header", "config": { "title": "Open defects", "description": "Fix them or hand them to the subcontractor — oldest first.", "primaryAction": { "label": "Record defect", "type": "emit_event", "eventName": "mangel_neu" } } }
{ "type": "kpi", "config": { "label": "Overdue defects", "valueColumn": "offen", "subtitle": "in ${row.projekte} projects", "thresholds": [{ "value": 1, "tone": "kritisch" }], "url": "#liste=maengel" } }
{ "type": "metric-group", "config": { "metrics": [{ "label": "Open quotes", "column": "angebote", "url": "#liste=angebote" }, { "label": "Open invoices", "column": "summe", "formatter": { "type": "money" }, "tone": "warnung", "url": "#liste=rechnungen" }] } }
{ "type": "tabs", "config": { "urlKey": "liste", "tabs": [{ "label": "Defects", "key": "maengel", "count": true, "children": [21] }, { "label": "Invoices", "key": "rechnungen", "count": true, "children": [22] }] } }
{ "type": "detail-card", "config": { "title": "Order", "fields": [{ "column": "kunde", "label": "Customer" }, { "column": "betrag", "label": "Amount", "formatter": { "type": "money" } }] } }
{ "type": "timeline", "config": { "dateColumn": "datum", "titleColumn": "schritt", "descriptionColumn": "notiz" } }
{ "type": "status", "config": { "label": "Interface", "valueColumn": "zustand", "mappings": [{ "value": "ok", "label": "Running", "tone": "gut" }, { "value": "fehler", "label": "Disrupted", "tone": "kritisch" }] } }
{ "type": "progress", "config": { "label": "Budget used", "valueColumn": "verbraucht", "max": 25000, "unit": " €" } }
```

## Tips & pitfalls

- Build the tiles of a row the same way — all with or all without a subtitle, one type per row — then the numbers line up. How many and whether at all: `design.seiten-anatomie`.
- If a table would have only 2–3 columns and few rows, check whether it belongs in a tab next to the main list or whether a detail card for the selected record answers the question.
- Unsure before choosing? Read `get_config_help` with `element.<typ>` — every building block's help names limits and anti-patterns.

## Related elements

- design/seiten-anatomie
- design/feinschliff
- element/page-header
- element/kpi
- element/metric-group
- element/tabs
- element/detail-card
- element/chart
- element/table
