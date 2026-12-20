# Status (`status`)

> Maps a value via `mappings` to a colored status indicator (traffic light/badge).

## Overview

Translates the raw value from `valueColumn` (first data row) via `mappings` (`[{ value, label, tone }]`) into a state with a dot; without a match, `defaultLabel` and `defaultTone` (or `defaultColor`) apply. **In the current look (look generation 2)**, the state sits on a section card (“Show as card”), and `tone` (`neutral`, `gut`, `warnung`, `kritisch`, `info`) gives the dot the tone's color — a colored tone also carries its symbol and a screen-reader text, so the meaning never depends on color alone. `color` (hex value) is the older form: it works in every look and wins when no tone is set.

## Requirements & limits

- The comparison uses the exact raw value — case matters.
- Prefer `tone` over `color` — the tone follows the app's light and dark mode; use a color only as a hex value (e.g., `#22c55e`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | (Group: Content) |
| Value column | `config.valueColumn` | Text | – | `value` | e.g. value (Group: Data) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element sits on a card with a title row — the same surface as the tables, charts, tiles and forms on the page. Off: no surface, as in the previous look. If the element sits in a tab, dialog or form container, that container carries the card and the element has none of its own. No effect in the previous look. (Group: Appearance) |
| Mappings | `config.mappings` | JSON | – | – | Array: [{"value":"ok","label":"Running","tone":"gut"},{"value":"fehler","label":"Faulty","tone":"kritisch"}]. Per mapping "tone" (neutral, gut, warnung, kritisch, info) — in the current look (look generation 2) a dot in the tone color, symbol and screen reader text; "color" (hex value) is the older form and wins if no tone is set. (Group: Appearance) |
| Default text | `config.defaultLabel` | Text | – | – | (Group: Appearance, advanced) |
| Default color | `config.defaultColor` | Color | – | – | (Group: Appearance, advanced) |
| Default tone | `config.defaultTone` | Selection | – | – | Tone when no mapping applies. If not set, neutral (or the default color, if it is set). Visible in the current look (look generation 2). Options: `neutral`, `gut`, `warnung`, `kritisch`, `info` (Group: Appearance, advanced) |

## Examples

### Example 1: Payment status

```json
{ "type": "status", "config": { "valueColumn": "status", "mappings": [ { "value": "offen", "label": "Open", "tone": "warnung" }, { "value": "bezahlt", "label": "Paid", "tone": "gut" } ], "defaultLabel": "Unknown" } }
```

## Related elements

- gauge – scale
- table – status column (badge formatter)
