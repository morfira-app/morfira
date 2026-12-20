# Timeline (`timeline`)

> Shows events chronologically on a time axis.

## Overview

Shows dated entries as a history: `dateColumn` (required for a meaningful display), `titleColumn` (default `title`), optionally `descriptionColumn` and `colorColumn` (per entry a tone name such as `kritisch` or a CSS color) — good for histories/activities. **In the current look (look generation 2)** the history sits on a section card (“Show as card”), dots without a color carry the app's accent color (blue in the previous look), tone names the color of the tone.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Date column | `config.dateColumn` | Text | – | – | e.g. created_at (Group: Data) |
| Title column | `config.titleColumn` | Text | – | `title` | e.g. title (Group: Data) |
| Description column | `config.descriptionColumn` | Text | – | – | (Group: Data, advanced) |
| Color column | `config.colorColumn` | Text | – | – | Column with a color per entry: a tone name (kritisch, warnung, gut, info, neutral) or a CSS color. If not set, the dot is in the app's accent color in the current look (look generation 2), and blue in the previous one. (Group: Data, advanced) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element appears on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |

## Examples

### Example 1: Case history

```json
{ "type": "timeline", "config": { "dateColumn": "datum", "titleColumn": "ereignis", "descriptionColumn": "notiz" } }
```

## Related elements

- record-history – record history
- calendar – calendar view
