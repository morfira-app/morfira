# Progress (`progress`)

> Shows a value as a progress bar relative to `max`.

## Overview

Reads `valueColumn` (default `value`) of the first data row and shows the share of `max`; `showValue` shows the numeric value, `thresholds` colors the bar by thresholds. **In the current look (look generation 2):** The progress sits on a section card (“Show as card”), the bar uses the app's accent color by default; `tone` (`neutral`, `gut`, `warnung`, `kritisch`, `info`) or thresholds with `tone` (`[{ "value": 80, "tone": "warnung" }]`) color it in the tone's color, and a colored tone also carries a symbol next to the value. Thresholds with `color` (hex value) are the older form and continue to work.

## Requirements & limits

- The data source should deliver exactly one row — only the first is read.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Names what the progress is shown for. (Group: Content, core field) |
| Value column | `config.valueColumn` | Text | – | `value` | Column of the data source whose first value fills the bar. (Group: Data, core field) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element sits on a card with a title row — the same surface as the tables, charts, tiles and forms on the page. Off: no surface, as in the previous look. If the element sits in a tab, dialog or form container, that container carries the card and the element has none of its own. No effect in the previous look. (Group: Appearance) |
| Maximum | `config.max` | Number | – | `100` | Value at which the bar is full (default 100). (Group: Appearance, core field) |
| Show value | `config.showValue` | Yes/No | – | `true` | (Group: Appearance) |
| Unit | `config.unit` | Text | – | – | e.g. % (Group: Appearance) |
| Thresholds | `config.thresholds` | JSON | – | – | Array: [{"value":80,"tone":"warnung"},{"value":100,"tone":"kritisch"}] — the highest threshold the value reaches applies. "tone" (neutral, gut, warnung, kritisch, info) colors the bar in the current look (look generation 2); "color" (hex value) is the older form. (Group: Appearance, advanced) |
| Tone | `config.tone` | Selection | – | – | How the progress is to be read: the bar takes the color of the tone, and a colored tone also adds a symbol next to the value. Thresholds with "tone" take precedence. With no tone and no threshold color, the bar shows the app's accent color. Visible in the current look (look generation 2). Options: `neutral`, `gut`, `warnung`, `kritisch`, `info` (Group: Appearance) |

## Examples

### Example 1: Project progress

```json
{ "type": "progress", "config": { "valueColumn": "fertig", "max": 100, "showValue": true, "unit": "%" } }
```

### Example 2: Budget with tone from 80 %

```json
{ "type": "progress", "config": { "label": "Budget used", "valueColumn": "verbraucht", "max": 25000, "unit": " €", "thresholds": [{ "value": 20000, "tone": "warnung" }, { "value": 25000, "tone": "kritisch" }] } }
```

## Related elements

- gauge – scale
- kpi – metric
