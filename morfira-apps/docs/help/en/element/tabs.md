# Tabs (`tabs`)

> A layout with several tabs, each containing a group of elements.

## Overview

Organizes a lot of content compactly in switchable tabs. Pure layout: each tab is `{ label, children }` with the element IDs of its content. Each tab optionally has `key` (identifier in the address) and `count` (counter next to the label). With `urlKey`, the selected tab can be **chosen from outside**: it appears in the anchor of the address (`#reiter=maengel`) — a link or button with this target selects it on the same page, a link `/app/seite#reiter=maengel` opens the page with it selected, and reloading keeps it. In the current look (look generation 2), the tab on a scrolling page grows to the height of its displayed content, and the bar scrolls sideways on a tablet instead of wrapping and can be operated with the arrow keys.

## Requirements & limits

- Side by side: set `slotSpan` (1–12, twelfths of the slot width) **on the child**, e.g., ISBN 8 + button 4, author 6 + publisher 4 + year 2. Without `slotSpan`, each child takes the full width of its row; in a narrow slot, the children move below each other automatically (ADR 0370).
- `children` per tab is an array of numeric element IDs — as with `container`, do not additionally place the children in the page layout.
- `count: true` counts the rows of the **first** child with a data source — the same rows it shows before anyone filters in it; a text such as `${page.elements.kennzahlen.value.offen}` shows a value from the page. The counter also shows 0 and appears only in the current look (look generation 2). A tab that has not been opened loads nothing extra for it: the page brings the data of all tabs along when it loads. `countTone` (`kritisch`, `warnung`, `gut`, `info`) colors the counter in the tones of the tiles as long as it shows more than 0 — “0” stays neutral.
- Choosing from outside: set `urlKey` on the tabs element (letters, digits, `-`, `_`), then a `link` with `url: "#reiter=maengel"`, a `button` with `action: { type: "navigate", url: "#reiter=maengel" }` or a UI rule `navigate` with `params.url: "#reiter=maengel"` points to the tab with `key: "maengel"`. Without `key`, the position counting from 1 applies (`#reiter=2`). An unknown value leaves the tab as it is. Works in every look generation.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Tabs | `config.tabs` | JSON | – | – | Tabs with their elements. Maintain them in the editor via the cards, or drag elements on the canvas into a tab. Stored as [{"label":"Übersicht","children":[12,13]}] — children are element IDs, in display order. Optional per tab: "key" — the identifier in the address (if not set, the position starting at 1, see "Name in the address"); "count" — a counter next to the label, true = rows of the first element with a data source in this tab, a text = value from the page such as ${page.elements.kennzahlen.value.offen}; "countTone" — the tone of the counter (kritisch, warnung, gut, info) as long as it shows more than 0. The counter appears in the current look (look generation 2), also shows 0 and loads nothing for a tab that is not open. (Group: Content) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element appears on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| Name in the address | `config.urlKey` | Text | – | – | With a name (letters, digits, - and _), the selected tab appears in the anchor of the address, e.g. #reiter=maengel. A link or button with the target #reiter=maengel selects it on the same page without reloading the page; a link /app/seite#reiter=maengel opens the page with this tab, and reloading keeps it. The value is the tab's identifier ("key"), otherwise its position starting at 1. Without a name, the selection stays on the page. (Group: Behavior) |

## Examples

### Example 1: Overview/detail

```json
{ "type": "tabs", "config": { "tabs": [ { "label": "Overview", "children": [12, 13] }, { "label": "Detail", "children": [14] } ] } }
```

### Example 2: Overdue items with counters, selectable from outside

A link `{ "type": "link", "config": { "label": "Mängel ansehen", "url": "#reiter=maengel" } }` on the same page opens the second tab.

```json
{ "type": "tabs", "config": { "urlKey": "reiter", "tabs": [ { "label": "Deadlines", "key": "fristen", "count": true, "children": [21] }, { "label": "Overdue defects", "key": "maengel", "count": true, "countTone": "kritisch", "children": [22] }, { "label": "Open invoices", "key": "rechnungen", "count": "${page.elements.kennzahlen.value.rechnungen_anzahl}", "countTone": "warnung", "children": [23] } ] } }
```

## Related elements

- container – grouping
- detail-card – record card
- link – link
