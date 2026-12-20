# KPI card (`kpi`)

> A large metric with a label — optionally with an icon, subtitle, tone, trend, and click target.

## Overview

Shows a single value from the first data row (`valueColumn`, default `value`). `formatter` formats it like a table column (`{ "type": "money" }`, `percent`, `number`); `prefix`/`suffix` frame the value; `trendColumn` adds a trend. The second version of the tile (ADR 0484) can do more, every setting optional: `subtitle` puts the number in context in one line (`${row.<spalte>}` inserts values, `subtitleColumn` takes a column), `tone` says how to read the number (`neutral`, `gut`, `warnung`, `kritisch`, `info` — also derived from `thresholds` with `tone`), `icon` precedes the label, and `url` turns the whole tile into a link: to a page with a filter (`/app/rechnungen?status=offen`) or to a tab on the same page (`#reiter=maengel`, see `tabs` → `urlKey`). In the current look (look generation 2), critical and warning tint the surface and add an edge, and every tone carries a symbol; subtitle and click target work in every look.

## Requirements & limits

- The data source should return exactly **one** row — only the first is read. The values for the subtitle come from the same row (`SELECT count(*) AS offen, count(DISTINCT projekt) AS projekte …`).
- `thresholds` semantics: the highest threshold with `wert ≥ value` wins — `[{"value":0,"tone":"gut"},{"value":1,"tone":"kritisch"}]`: 0 is good, from 1 on critical. `tone` takes precedence over a fixed `tone` of the tile; `color` (hex value) is the older form and colors only the digits.
- **A tile never shows a value twice:** if the subtitle reads the tile number's column (`subtitleColumn` or `${row.<valueColumn>}`), it is omitted. The subtitle says **what is behind** the number (“in 4 projects · oldest for 27 days”), not the number again.
- Label and subtitle stay **single-line** and end with “…”; the full text is in the tooltip — this keeps the tiles in a row the same height. Keep them short; build the tiles in a row alike (all with or all without a subtitle) so the numbers line up.
- Click target `url`: page and filter as with the button using `navigate` — `?status=offen` appends parameters to the same page, `/app/seite?…` opens a different one. `#<urlKey>=<key>` selects a tab on the **same** page without a reload and without a data fetch; other entries in the anchor stay. Without `url`, the tile remains a block with no pointer.
- The trend appears only if `trendColumn` is set **and** the column exists in the data row.
- **Money and percent on the tile:** `formatter` as in the table — `{ "type": "money" }` writes “€12,340.50” (in English; “12.340,50 €” in German) (currency `params.currency`, decimal places `params.precision`), `{ "type": "percent" }` turns 0.42 into “42.0%” (`params.factor: false` if the number is already 42). Without a format, the number appears in the interface language, grouped and without decimal places from a thousand up (“12,340”); `suffix: " €"` only appends a character and is the worse choice for money.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Names the KPI (e.g. "Open orders"). (Group: Content, core field) |
| Icon | `config.icon` | Icon | – | – | Icon before the label, on a square in the tone's color. Visible in the current look (look generation 2). (Group: Content) |
| Subtitle | `config.subtitle` | Text/token | – | – | A line below the number that puts it in context — e.g. "in ${row.projekte} projects · oldest for ${row.tage} days". ${row.<spalte>} inserts values from the data row. Long texts end with "…", the full text is in the tooltip. If the subtitle repeats the column of the tile's number, it is omitted — a tile never shows the same value twice. (Group: Content) |
| Value column | `config.valueColumn` | Text | – | `value` | Column of the data source whose first value appears as the KPI. (Group: Data, core field) |
| Trend column | `config.trendColumn` | Text | – | – | e.g. trend_value (Group: Data, advanced) |
| Subtitle column | `config.subtitleColumn` | Column | – | – | Column of the data source whose value appears as the subtitle — after a set subtitle text. The column of the tile's number itself has no effect here. (Group: Data) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2) the element sits on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is in a tab, dialog or form container, that container carries the card and the element has none of its own. No effect in the previous look. (Group: Appearance) |
| Prefix | `config.prefix` | Text | – | – | e.g. € (Group: Appearance) |
| Suffix | `config.suffix` | Text | – | – | Text directly after the number, e.g. " pcs" or " h". For money and percent, choose the format instead — a suffix " €" only appends a character and knows no cents. (Group: Appearance) |
| Format | `config.formatter.type` | Selection | – | – | How the number is written — the same format as in table columns. Money: "12,340.50 €" with currency and cents. Percent: 0.42 becomes "42.0%" (if you store whole percentages, set params.factor: false in the assistant or in JSON). Number: the language's separators. Without a format, the number appears as before, with no decimal places from a thousand up. Options: `number`, `money`, `percent` (Group: Appearance) |
| Decimal places | `config.formatter.params.precision` | Number | – | – | Fixed number of decimal places for the chosen format — e.g. 0 for money without cents. If not specified, the format's default applies. (Group: Appearance, advanced) |
| Currency | `config.formatter.params.currency` | Text | – | – | Only for the Money format: the currency as a three-letter code (EUR, CHF, USD). Euro if not specified. (Group: Appearance, advanced) |
| Trend format | `config.trendFormat` | Selection | – | – | Options: `absolute`, `percent` only if `trendColumn` = `` (Group: Appearance, advanced) |
| Thresholds | `config.thresholds` | JSON | – | – | Array: [{"value":0,"tone":"gut"},{"value":1,"tone":"kritisch"}] — the highest threshold the value reaches applies. "tone" (neutral, gut, warnung, kritisch, info) sets the tile's tone; "color" (hex value) colors only the digits and is the older form. (Group: Appearance, advanced) |
| Tone | `config.tone` | Selection | – | – | How the number is to be read. Critical and Warning tint the tile and add an edge on the left, Good and Info color the icon square; every tone carries a symbol, never just a color. Thresholds with "tone" take precedence. Visible in the current look (look generation 2). Options: `neutral`, `gut`, `warnung`, `kritisch`, `info` (Group: Appearance) |
| Open on click | `config.url` | Address | – | – | Makes the whole tile a link (keyboard-accessible, with an arrow). A page with a filter: /app/seite?status=offen. A tab of the same page: #<name in the address>=<ID>, e.g. #reiter=maengel — selects it without reloading. ${row.<spalte>} and ${params.<name>} are substituted. Without a target the tile stays a plain block. (Group: Behavior) |

## Examples

### Example 1: Revenue today — with subtitle and target

The data source returns `summe` and `anzahl` in one row; a click opens the list of today's orders:

```json
{ "type": "kpi", "config": { "label": "Revenue today", "valueColumn": "summe", "formatter": { "type": "money" }, "subtitle": "from ${row.anzahl} orders", "url": "/app/auftraege?datum=heute" } }
```

### Example 2: With trend and tone from thresholds

The data source returns `summe` and `delta` in one row:

```json
{ "type": "kpi", "config": { "label": "New customers", "valueColumn": "summe", "trendColumn": "delta", "trendFormat": "percent", "thresholds": [ { "value": 0, "tone": "warnung" }, { "value": 10, "tone": "gut" } ], "url": "/app/kunden?neu=1" } }
```

### Example 3: Tile with icon, subtitle, tone, and click target

The data source returns `offen`, `projekte`, and `tage` in one row; a click opens the “Defects” tab of a `tabs` element on the same page with `urlKey: "reiter"`. A second tile leads to a different page with a filter.

```json
{ "type": "kpi", "config": { "label": "Overdue defects", "valueColumn": "offen", "icon": "boxicons:bx-error", "subtitle": "in ${row.projekte} projects · oldest for ${row.tage} days", "thresholds": [ { "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" } ], "url": "#reiter=maengel" } }
```

```json
{ "type": "kpi", "config": { "label": "Open invoices", "valueColumn": "summe", "formatter": { "type": "money", "params": { "precision": 0 } }, "icon": "boxicons:bx-receipt", "subtitleColumn": "anzahl_text", "tone": "warnung", "url": "/arch/abschlagsrechnungen?status=offen" } }
```

## Related elements

- gauge – value on a scale
- metric-group – several KPIs
- sparkline – mini trend
