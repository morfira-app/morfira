# Page anatomy (`seiten-anatomie`)

> Page types instead of one recipe: every page follows the pattern of its task — and six rules for all: page header with a primary action, tiles only with a destination, one main list, master data with a dialog, no page made of links, fill or scroll.

## Overview

A good page answers three questions in three seconds: Where am I? What is the status? What can I do here? A fixed recipe for every page — text as a header, a row of tiles, tables below — answers them poorly: five apps from five industries looked the same with it, and tiles appeared even where no number led to an action. That is why there are **page types**, each with its own pattern, and **six rules** that apply to all.

**The page types** (`archetype` of `layout_page` — the tool description lists for each the sections, the variants, and whether the page fills or scrolls):

| Page type | Purpose | Core |
|---|---|---|
| `startseite` | Start, “to do today” | Page header with the main action of the day, 3–4 tiles with a jump target, **one** tabs element with the lists |
| `stammdaten` | Customers, articles, employees | one table that fills the screen; create in a dialog |
| `liste-detail` | Work through cases one by one | Table, next to it the selected row as a form or detail card |
| `erfassung` | a dedicated input page, such as time tracking on a tablet | one centered form, nothing else |
| `arbeitsvorrat` | Approvals, tasks | one board or inbox that fills the screen |
| `planung` | Assignments, appointments | one calendar that fills the screen |
| `dashboard` | Reporting | Charts, one per question; at most one table |
| `monitor` | Operations, inbound | Tiles with tone, a trend, the event table |

**The rules for every page type:**

1. **Header: the page header with the main action — or none at all.** The `page-header` element carries the title (empty: the name of the page), one sentence of purpose, and the page's **main action**, at most two buttons. An action is a link (`navigate`), a dialog (`emit_event` with the dialog's open event), or a flow (`run_action`). If the page has nothing to say that its name does not already say, it gets **no** header: in the current look (look generation 2, every new app), the platform then shows the page title. The assistant no longer builds a header from a `text` element — existing ones remain valid and, from generation 2, are treated the same as the page header. If the main action is to create an entry in a table on the same page, it sends the table's open event (`emit_event` with `options.editing.addRow.openEvent`); the table's own button can then go (`showButton: false`).
2. **Tiles only if they lead to an action.** Three, at most four; each with a click target (`url`: a page with a filter, or `#<urlKey>=<key>` for a tab of the same page), a subline that says what is behind it, and — where the value carries an assessment — a tone (`tone`). A number that leads to no action is not a tile: leave it out. A row of tiles nobody needs costs the row in which the list would be visible without scrolling.
3. **One main list.** Further lists go in **one** tabs element (`tabs`) with a counter per tab (`tabs[].count: true`), not stacked one below the other. Anyone who needs two main contents of equal rank needs two pages.
4. **Master data: one table, create in a dialog.** Customers, articles, employees are built by `generate_crud_page` in one call: one table that fills the screen, “New row” opens a dialog (`form: "dialog"`; for a few short fields `"list"` with a draft row), and editing happens in the row. Anyone who works through cases one by one takes `form: "master-detail"` (form next to the list) — that is the page type `liste-detail`.
5. **No page made of links.** A hub page with link buttons to other pages can do less than the menu: the target pages go in the menu under a folder (`set_navigation` with `parentId`). The UI linter reports pages that consist only of links.
6. **Fill or scroll.** If the core of the page is **one** long list, a board, or a calendar (`stammdaten`, `liste-detail`, `arbeitsvorrat`, `planung`), it fills the rest of the screen (`fill: true` on the section). If the page should never scroll, it is a **workspace** (`fit: "viewport"`) — master data, board, and calendar; the templates of `generate_crud_page` set it themselves on the desktop. If the page has several parts (`startseite`, `dashboard`, `monitor`, `erfassung`), it **scrolls**, and nothing fills.

A **capture page** stays sparse: a centered form, nothing else — every additional element competes with filling it in. Short fields sit **side by side**: a `record-form` without `layout` places them two per row by itself in the current look (look generation 2); in form containers and tabs, `slotSpan` on the child sets the width (e.g. 6 + 6 or 8 + 4). A button is not full width — a year field across the whole screen width reads like an error. The platform handles placement (type-aware slots + `layout_page` with page types); whoever builds controls it through the **order** and the **section assignment**, never through coordinates.

**Filling the screen.** If the main content is a long list, a board, or a calendar, it should not stay at a fixed height but use the rest of the screen. In the “Placement” facet, that means **Height: Fill the rest** (in the canvas, the button with the arrow pointing down or a double-click on the bottom handle), and for the build assistant `fill: true` on the section. The element then grows to the bottom edge; whatever is above it is subtracted, whatever is below it moves to the bottom edge. The set height remains the **minimum height** — on a small screen, the page scrolls as usual. **Width: To the edge** keeps an element at the right edge, even when the number of columns changes. The page height **Workspace** (grid settings, for the agent `fit: "viewport"`) goes one step further: the page never scrolls, filling elements shrink and scroll internally — intended for boards, calendars, and master data tables.

**Several lists: tabs instead of a stack.** A start page with “Appointments today”, “Open faults”, and “Inspections due” puts the lists in **one** tabs element: each tab shows its row count (`tabs[].count: true`), and the tiles above jump to the matching tab (`urlKey` on the tabs element, `key` per tab, click target `#<urlKey>=<key>`). In the current look (look generation 2), the tabs element grows with its content. Only when lists must be read **at the same time** do they stand one below the other — then each is **as tall as its rows**: in the “Placement” facet, that means **Height: Fit content**, and for the build assistant the section `"kind": "lists"`. An empty list stays small, a full one grows to about twelve rows and scrolls internally beyond that; the page size (`options.pageSize`, 5–10) determines how many rows a list shows before it paginates. Only on scrolling pages. In the current look, “Fit content” is the default for tables as soon as the page scrolls and nothing fills — a fixed height would otherwise hide rows in the inner scroll area, and the page would look complete.

**The page title comes from the platform when the header is missing.** In the current look (look generation 2), the page sets its title (`meta.title`, the same name as in the menu) as a heading above the content as soon as it does **not begin with a header**. A header is the **first element in screen order** (top row, within it the left one) — a page header (`page-header`) or a text whose content begins with a heading (`# …` in Markdown, `<h1>`…`<h6>` in HTML). A hint sentence without a heading, a table, or a tile at the top gets the title above it; a header in a container counts, one in a tab does not. Anyone who builds their own header does not get a second one. Turn it off per page: page setting **Show heading** (`meta.headingVisible: false`); a custom **Heading** (`meta.heading`) replaces the title. If the page fills the screen, the height of the title is subtracted. In apps without generation 2, there is no such title — there, a page with three or more elements needs a page header (the design linter reports it).

**Every data surface sits on a card.** In the current look (look generation 2), table, chart, tabs, tile, KPI group, form, calendar, task list, and the workflow building blocks carry the same section card: surface, fine border, title row with the buttons on the right — no list lies bare on the page background anymore. The title of an element (`title`) is the title row of the card; for the table, “Filter”, export, and “New row” are in the same row. Do not put a separate text element as a heading above a table — it costs a grid row and sits outside the card. Texts, buttons, links, and input fields do not get a card; a tabs element carries one for all its contents, and in dialogs and form containers there is no card in a card. Opt out per element: **Show as card** (`sectionCard: false`), for example for a tile that is deliberately meant to stand free.

## Requirements & limits

- One main content per page — separate concerns become separate pages (navigation is cheap, an overloaded screen is not).
- The conclusion of every page build is ONE `layout_page` call with the matching page type (`archetype`) — it produces desktop, tablet, and mobile at once and always places a page header at the top.
- Only the main content fills, and below it there is at most one slim footer — everything below moves to the bottom edge and takes space away from it (the design linter warns beyond three grid rows).
- The workspace needs a filling element; without one, it has no effect. On a phone, the agent never sets it — there, the page remains a scroll.

## Examples

### Example 1: Start page as a sequence of sections (layout_page)

Elements: 11 page header, 12–14 tiles (each with `url` `"#liste=<key>"`), 15 tabs element with `urlKey` `"liste"` and three tabs (`count: true`, each containing a table):

```jsonc
{
  "archetype": "startseite",
  "sections": [
    { "kind": "page-header", "elementIds": [11] },
    { "kind": "kpi-row",     "elementIds": [12, 13, 14] },
    { "kind": "full",        "elementIds": [15] }
  ]
}
```

The tables in the tabs are in no section — the tabs element places them. The tile “Overdue” with `"url": "#liste=ueberfaellig"` opens the tab with this `key`; the page scrolls, nothing fills.

### Example 2: Master data in one call (generate_crud_page)

```jsonc
{ "collection": "kunden", "form": "dialog", "title": "Customers" }
```

One table that fills the screen (workspace); “New row” opens a dialog, and editing happens in the row. No header element: the page title appears above.

## Tips & pitfalls

- The page header carries title AND purpose: title “Open requests”, purpose “Approve or reject — the oldest first.”, not just “Requests”.
- Half-width elements come in pairs — a single half-width element leaves half the row empty.
- Tables and boards need the full width (never below 8 columns); squeezing causes truncated columns instead of an overview. Exception: a table as cards (`options.cards`) — it may stand narrow next to the form, and the cards are then stacked.
- Do not forget the page help: `update_page` with `help` — a paragraph on what the page is for and how to use it.

## Related elements

- element/page-header
- element/tabs
- element/kpi
- design/element-wahl
- design/sprache-und-microcopy
