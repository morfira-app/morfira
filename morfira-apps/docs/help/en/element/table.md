# Table (`table`)

> The central data table with column formatting, sorting, filters, paging, and row actions.

## Overview

The most powerful data element. Columns are defined individually (format, width, pinned, sortable); depending on the configuration with search, server-side paging, virtualization, inline edit, and row actions (e.g. edit/delete). Data comes from the “Data” tab.

## Requirements & limits

- Every column needs `field` (data column) **and** `title` (heading); formatting goes through a `formatter` object (`{ "type": "money", "params": { … } }`), not through a `format` string.
- The `badge` formatter takes a display text per value (`params.labels`, e.g. `{ "stale": "Überfällig" }`) — for identifiers delivered by a remote system — and a color (`params.colors`) as a preset `red`, `green`, `yellow`, `blue`, or `gray` — or as a tone `kritisch`, `warnung`, `gut`, `info`, `neutral`. In the current look (look generation 2), the colors carry the tones of the tiles (red = critical, yellow = warning, green = good, blue = info), tuned for light and dark; a badge without a color is neutral. A value without an entry appears as it is. An empty value draws no badge unless it has a label (`{ "": "offen" }`). The column editor offers both as “Labels” and “Colors”, one line per value (`stale = yellow`, for the empty value `= offen`).
- `options.serverMode` for local SQL, table (`record`), and `api` data sources — **not** for external connector sources; base query without its own LIMIT; tokens there resolve only from `params`/`app`/`user`/`sys`/`flow`. With a `record` source, it is also the only way to see more than 1000 rows in full (ADR 0078).
- `options.virtualized` disables pagination, grouping, and detail rows; `options.groupBy` disables pagination.
- The row selection is available to other actions as `${page.elements.<ref>.selectedRows}` (with `selectable: "multi"`).
- If an SQL source filters on the selection of another table (`${page.elements.liste.value.record_key}`), it **waits** as long as nothing is selected: it does not query the database and shows the empty state “Waiting for a value” or `options.pendingParamsMessage` (ADR 0498). The same applies to a missing address parameter (`${params.<name>}`). With a fallback value (`${page.elements.liste.value.record_key|}`), by contrast, it runs immediately, with an empty value. An unresolved token from a fixed scope (`${app.…}`, `${user.…}`) remains a visible error — usually a typo.
- A built-in action is given as `builtin: "<schlüssel>"` instead of `actionId` in the action (for “Editing”: `saveBuiltin` or `addRow.builtin`); if both are set, `builtin` wins. It knows neither `params` nor `resultMappings` — for those you need your own action.
- Built-in actions write to the table of the `record` source. If the table reads via SQL, `options.editing.targetCollection` (“Writes to table”) selects the target (ADR 0228); the query must return `record_key` of the target table for this, and only columns with a field there are editable. With a `record` source, its table always applies.
- An editable column with input type “Select” (`edit.inputType: "select"` or `"autocomplete"`) without its own values (`edit.options`) and without a value source (`edit.optionsSource`) offers the choice values of its field in the data model of the target table — the same ones checked against on saving — and they follow it when they change there (ADR 0265). Your own values take precedence.
- Only **one** cell is edited at a time: a double-click in another cell closes the open one (ADR 0265).
- Confirmation per action: `confirm: true` asks with a default text; `confirm: { "title": …, "text": … }` sets your own texts (`${row.<feld>}` allowed), empty parts are filled by the default text. Without `confirm`, the action runs immediately — except for deleting built-in actions, which bring their own confirmation.
- A relation is edited with the input type “Reference to a record” (`edit.inputType: "reference"`): it offers the records of the target table with their label and stores the key. It sits on the column that shows the label (`kunde_label`); which table is the target is defined in the data model, not on the column (ADR 0641).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text | – | – | Appears above the table. Saves a separate text element next to it — which costs a layout row and can shift when reordering. Placeholders are substituted, such as "Orders: ${params.status\|alle}" (the text after the vertical bar is used when the value is missing). (Group: Content) |
| Columns | `config.columns` | table-columns | – | – | Structured column editor: field/title/width/alignment, frozen (left/right), collapse priority, formatter with parameters, header filter (text\|select\|multiselect\|boolean\|number\|date\|datetime\|time; the selection filters optionally searchable), aggregate in the footer **and in the header** (sum\|avg\|min\|max\|count), computed columns (add\|subtract\|multiply\|divide\|percent\|concat — or a saved calculation rule that runs in the sandbox on load), conditional cell formatting and inline edit (input type text\|number\|date\|datetime\|select\|autocomplete\|reference\|checkbox\|textarea; reference offers the records of a relation's target table and stores their key). The field is chosen from the data source's fields — free entry remains possible for computed columns and SQL aliases. "Read columns from table" (or "read from query") adds missing columns — for a data model table including filter, format and **Edit** (input type, required, key only on create, selection values, prefill) — and adds missing edit defaults to existing columns. Anything already set stays unchanged, a switched-off column stays off; relations are edited as a choice of the records. A selection filter takes its values statically, from another page element (source element/value field/display field) or, if both are missing, from the loaded data. Per column, "Editable" enables input; the defaults for it are in the "Edit" section of the same column — including **when** the column allows input (on create and change, only on create, only on change), its prefill on create (${…} tokens allowed) and its placeholder. "Apply formats from the data model" shows, for a data model table, which columns without a format would get the format of their field (selection → badge, money and percent from the unit or label, number, date, Yes/No), names selection values that look like identifiers and have no label, and applies only on click — a format that is already set stays. With the format "number", "Unit from column" (`suffixField`) sets the unit per row: "250 m" next to "120 pcs". (Group: Data, core field) |
| Load on the server | `config.options.serverMode` | Yes/No | – | – | For large amounts of data, loads only the current page from the server (sorting/filter/pagination on the server). Possible for local SQL, table (record) and API data sources — not for external connector sources. Base query without its own LIMIT. Tokens resolve from params/app/user/sys/flow, not from other elements. In this case, footer aggregates and the selection values of the select filters are calculated by the server over the **entire** filtered data set — otherwise the footer would show the sum of the current page and the filter only the values that are visible anyway. For a table data source, this is also the only way to see more than 1000 rows in full: without it, the read path silently truncates. (Group: Data, advanced) |
| Required parameters | `config.options.pendingParams` | table-token-list | – | – | Token paths (e.g. params.STANDORT): as long as one of them is empty, the table shows the message instead of data. (Group: Data, advanced) |
| Message for missing parameters | `config.options.pendingParamsMessage` | Text | – | – | no effect without `options.pendingParams` (Group: Data, advanced) |
| Text when empty | `config.options.emptyText` | Text | – | – | Replaces the default sentence when the source returned no rows — e.g. "No budget yet. A budget limits the costs per day; 'New budget' creates one.". If the data source is missing entirely, the build error notice stays. (Group: Data) |
| Show as card | `config.sectionCard` | Yes/No | – | `true` | In the current look (look generation 2), the element appears on a card with a title row — the same surface as the page's tables, charts, tiles and forms. Off: no surface, as in the previous look. If the element is inside a tab, dialog or form container, that container carries the card and the element has none of its own. Has no effect in the previous look. (Group: Appearance) |
| Look | `config.options.look` | table-look | – | `standard` | Ten ready-made designs for header, rows, lines and borders — the tiles show the table as it appears on the page. Each look follows light/dark and the app's appearance (Accent uses its accent color). "Striped" and "Compact" apply in addition and win over the look. Standard inherits the table style of the app and instance. Options: `standard`, `minimal`, `zebra`, `grid`, `dense`, `airy`, `contrast`, `accent`, `card`, `ledger` (Group: Appearance, core field) |
| Striped | `config.options.striped` | Yes/No | – | `false` | (Group: Appearance) |
| Compact | `config.options.compact` | Yes/No | – | `false` | (Group: Appearance) |
| For tablet (large buttons) | `config.options.touch` | Yes/No | – | `false` | Row actions, the buttons above the table ("+ New row", toolbar actions), the paging arrows, the arrow that expands the detail row and the filter fields in the table header at finger size (at least 44 px) and rows with more space — for counter, warehouse and construction site. (Group: Appearance) |
| Show as cards | `config.options.cards` | Yes/No | – | `false` | Each row as a card: title, badges, fields stacked, and the row actions as large buttons — for the counter, warehouse and construction site. In a narrow column, the cards are stacked. The table's column filters appear as a bar above the cards, finger-sized. excludes `options.groupBy`, `options.detailFields`, `options.rowReorder`, `options.serverMode`, `options.virtualized` (Group: Appearance) |
| Card title | `config.options.cardTitle` | table-field | – | – | The column shown large at the top of the card. If not set, the first column. only if `options.cards` = `true` (Group: Appearance) |
| Card badges | `config.options.cardBadges` | table-fields | – | – | Columns shown as a badge at the top right — status, due date, quantity. A column with the format badge or traffic keeps its colors. only if `options.cards` = `true` (Group: Appearance) |
| Card fields | `config.options.cardFields` | table-fields | – | – | Columns shown on the card as "Label: value". If not set, all remaining columns. only if `options.cards` = `true` (Group: Appearance) |
| Conditional row formatting | `config.options.rowFormat` | table-row-format | – | – | Rules {field, op, value, style}: if a rule matches a row, its style is applied (red/green/yellow/blue/gray/bold/strikethrough/faded). Multiple matches are combined. Cell-level rules per column are in the column editor (Conditional formatting). In the current look (look generation 2), the colors carry the tones of the tiles: red = critical, yellow = warning, green = good, blue = info. (Group: Appearance) |
| Collapse responsively | `config.options.responsive` | Yes/No | – | – | If the table is too narrow, columns collapse into an expandable detail row — highest collapse priority (column editor) first; columns without a priority stay. In the current look (look generation 2), this is the default, and if no column carries its own priority, it comes from the column type: the first column always stays, then status, amounts and numbers, text; date, link and identifiers give way first. Off: the table scrolls sideways. Do not combine with the detail fields (two expand columns). excludes `options.detailFields`, `options.virtualized` (Group: Appearance) |
| Detail fields | `config.options.detailFields` | table-fields | – | – | Rows get a ▸ column and expand into a detail view of these fields. excludes `options.responsive`, `options.virtualized` (Group: Appearance, advanced) |
| Virtualized | `config.options.virtualized` | Yes/No | – | `false` | With very many rows, renders only the visible window (smooth scrolling). Disables pagination, grouping and detail rows. excludes `options.pagination`, `options.groupBy`, `options.detailFields`, `options.responsive`, `options.rowReorder` (Group: Appearance, advanced) |
| Group by | `config.options.groupBy` | table-field | – | – | Groups rows into collapsible groups with aggregates (disables pagination). The column may be hidden — the group name is then shown in the first column. excludes `options.pagination`, `options.virtualized`, `options.rowReorder` (Group: Order) |
| Groups initially open | `config.options.groupStartOpen` | Yes/No | – | `true` | (Group: Order) |
| Pagination | `config.options.pagination` | Yes/No | – | `true` | Splits the rows into pages. Off: all rows one below the other — slow for large lists. In the current look (look generation 2), the pager only appears when there is more than one page; "Always show pager" keeps it. excludes `options.virtualized`, `options.groupBy` (Group: Order, core field) |
| Rows per page | `config.options.pageSize` | Number | – | `25` | only if `options.pagination` = `true` (Group: Order) |
| Always show pager | `config.options.pagerAlways` | Yes/No | – | `false` | In the current look (look generation 2), the bar with "1–6 of 6" and the arrows is omitted when all rows fit on one page — buttons in the footer remain. On: it is always shown, as in the previous look. only if `options.pagination` = `true` (Group: Order, advanced) |
| Initial sort | `config.options.initialSort` | table-sort | – | – | The order in which the table shows its rows when first opened. Several levels are possible: rows are sorted by the first column first, then by the next column for equal values. Clicking a column header re-sorts at runtime; if the table remembers its layout, the user's sort order applies afterwards. (Group: Order, core field) |
| Filters depend on each other | `config.options.dependentFilters` | Yes/No | – | – | The selection filters (Selection, Multi-select) only offer values that exist under the other filters that are set: if "Music" is selected under "Category", the filter under "Disc" shows only the discs that have music on them. The filter's own selection does not count, and anything selected always stays in the list — so every choice can be loosened again. Unchecked, each filter shows all values. (Group: Order) |
| Column filters | `config.options.filterRow` | Selection | – | – | Where the column filter fields appear. "Always visible": as a separate row below the column headers. "Behind a button": the row is collapsed; a button above the table opens it and shows how many filters are currently active; a remembered filter opens it automatically. If not set, "Always visible"; in the current look (look generation 2), behind the button. Options: `open`, `collapsed` (Group: Order) |
| Column widths | `config.options.layoutMode` | Selection | – | – | Determines how wide the columns become. "From content" measures each column once against its widest displayed value and its heading, then fixes the width: filtering, paging and expanding or collapsing column groups no longer change it. The table is then as wide as its columns. "Fill full width" measures the same way but stretches the columns to the element width; if there is not enough room, each column keeps its content width and the table scrolls sideways — no value wraps mid-word. In the current look (look generation 2), the text columns get the extra space, while amounts, numbers, dates and badges stay as wide as their content, and an empty table is no wider than its element. "Fit to element width" distributes the element width proportionally across the columns and compresses them down to their minimum width if needed. "Browser decides" is the old behavior: widths are continuously derived from the visible content and change with every filter set. If not set, "From content" applies; in the current look, "Fill full width". An explicitly set column width and one dragged by the user always take precedence. Options: `fitData`, `fill`, `fitColumns`, `auto` (Group: Order) |
| Resizable columns | `config.options.resizableColumns` | Yes/No | – | `false` | Users drag the column borders to adjust widths. With "Remember layout", they are saved per user. no effect without `options.layoutPersist` (Group: Order) |
| Reorderable columns | `config.options.reorderableColumns` | Yes/No | – | `false` | Users drag column headers to change the order. With "Remember layout", it is saved per user. no effect without `options.layoutPersist` (Group: Order) |
| Remember layout | `config.options.layoutPersist` | Yes/No | – | `false` | Saves sort order, hidden columns, column widths, column order and applied filters per user — on the server, so it is the same on every device. Also shows a column menu in the toolbar, which can be used to reset your own view. (Group: Order) |
| Column groups | `config.options.columnGroups` | table-column-groups | – | – | Combines columns under a common heading. A group row appears above the column headers; its button (▾/▸) collapses and expands the group. When collapsed, the columns marked "stays visible" remain — without a choice, the first of the group — followed by how many are hidden. "Initially collapsed" determines the first impression; with "Remember layout", the table remembers the state per user. A column belongs to at most one group; if a group's columns are not adjacent, its heading is split. (Group: Order) |
| Column group appearance | `config.options.columnGroupLook` | Selection | – | – | What the group row above the column headers looks like. "Compact" (default) sets the title small and left-aligned, with an arrow in front that collapses the group. "Centered" places the title centered above its columns, in the size of the column headings; a plus/minus button next to it expands and collapses the group. Options: `compact`, `centered` only if `options.columnGroups` is set (Group: Order) |
| Selectable | `config.options.selectable` | Selection | – | – | Single: a click selects one row; it is available to other elements as page.elements.<ref>.value (a form next to it shows it). Multiple shows a checkbox column; the selection is available to actions as page.elements.<ref>.selectedRows. If not set, a click still selects a row as soon as another element on the page reads the selection; "No" turns that off. Options: ``, `single`, `multi` (Group: Behavior, core field) |
| Row actions | `config.options.rowActions` | table-actions | – | – | Buttons per row. With "Run action", the built-in actions (delete/duplicate record) are listed first — they need no built action and come with label, icon, style and confirmation; this requires a data model table as the data source or — for a SQL source — as the target under "Editing" ("Writes to table"). URL/parameters may contain ${row.feld} placeholders. With a custom action, "Result → Elements" writes result variables of the run back into page elements (dependent data sources reload). For each action you can define **when** it appears on a row ("Show only if") or is usable ("Enable only if") — the same conditions as for conditional formatting. "Icon per value" switches the icon depending on a field of the row. "Show icon only" omits the label — it remains as a hover hint and as the name for screen readers; without an icon it stays visible. "Hover hint" replaces the label there (e.g. "Delete record?") and may contain ${row.feld} placeholders. (Group: Behavior) |
| Header and footer actions | `config.options.headerActions` | table-actions | – | – | Buttons above or below the table. For each action, "Position" selects where it appears: in the header or the footer, left- or right-aligned (if not set: header, right). In the footer, the buttons share the row with the pagination; without pagination, the footer bar appears as soon as it contains anything. With "Run action", the built-in action "Delete selected" is listed first (no built action needed; this requires a data model table as the data source or as the target under "Editing"). "Apply to selection" processes the selected rows (multi-select required). "Result → Elements" works as with row actions. Conditions ("Show only if" / "Enable only if") apply here to **each** selected row; without a selection they stay unevaluated. "Show icon only" and "Hover hint" work as with row actions. (Group: Behavior) |
| Editing | `config.options.editing` | table-editing | – | – | Inline edit and "New row" run via actions — the table never writes on its own. For the normal case, the built-in actions "Save change" and "Create record" are enough: they write directly into the data model table without an action having to be built. How a new row is **entered** is chosen by "Entry": as a window (default), directly in the table as a draft row (Enter accepts, Esc discards) or on a page of its own that you build yourself — that page then also writes by itself, and no action is needed here. With "Create record" the window asks for every required field of the data model by itself, even without a column for it; if the draft row has no cell for a required field, the running table opens the window instead. Without a chosen save target, a column marked "Editable" stays read-only in the running page; the column editor points this out in the "Edit" section. Which columns are editable and with which defaults (input type, required, limits, pattern, selection values, prefill, create/change) is set per column in the column editor. If the table reads via SQL, "Writes to table" chooses where the built-in actions write: reading goes through the query, writing into this data model table. For this, the query must deliver the table's record_key column (it may be hidden), and only columns that exist there are editable — columns from a join or computed values stay read-only. If a data model table follows the first FROM, the editor suggests it. "Open via event" lets the entry be opened from outside: an event of this name ("Send event" on a button, page header or rule) acts like the table's own button, and fields of the payload that is sent along prefill fields of the same name. This way, the main action in the page header opens the creation for this table; the table's own button in the bar can then be deselected. (Group: Behavior, core field) |
| Row click | `config.options.onRowClick` | table-row-click | – | – | Replaces the default click behavior (selection). (Group: Behavior, advanced) |
| Freeze action column | `config.options.frozenActions` | Yes/No | – | `false` | Keeps the row action column visible at the right edge during horizontal scrolling. Data columns are frozen per column in the column editor (Frozen: left/right). (Group: Behavior, advanced) |
| Reorder rows | `config.options.rowReorder` | table-row-reorder | – | – | Reorder rows by dragging (⠿). "Sort field" is the column that holds the position; "Save via" is the built-in action "Save order" (or a custom action). Only the rows whose position actually changes are written — existing gaps (10, 20, 30) are preserved. The handle only appears while the table shows its saved order: if the user sorts by another column or the table is grouped, it disappears. excludes `options.groupBy`, `options.virtualized` (Group: Behavior, advanced) |
| As CSV | `config.options.exportCsv` | Yes/No | – | `false` | The button is at the bottom right below the table, together with the other export buttons. The displayed columns are exported. (Group: Output, advanced) |
| As JSON | `config.options.exportJson` | Yes/No | – | `false` | The button is at the bottom right below the table. One object per row with the displayed columns. (Group: Output, advanced) |
| As Excel | `config.options.exportXlsx` | Yes/No | – | `false` | Creates a spreadsheet from the **displayed** rows and columns — that is, filtered, sorted and in the chosen column selection. Unlike CSV and JSON, the file is created on the server; the export rejects very large lists (over 20,000 rows). (Group: Output, advanced) |
| Output formatted | `config.options.exportFormatted` | Yes/No | – | `false` | Export money/datetime columns formatted instead of raw values. (Group: Output, advanced) |
| File name | `config.options.exportFileName` | Text/token | – | – | Without extension; ${...} tokens allowed, e.g. bestellungen-${sys.TODAY}. (Group: Output, advanced) |

## Examples

### Example 1: Invoice list: formats, badge by meaning, empty text

Amount as money and right-aligned, date readable, the status as a badge with tones by meaning, and an empty text that says what empty means (checklist: `design.feinschliff`):

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "No." }, { "field": "datum", "title": "Date", "formatter": { "type": "datetime", "params": { "dateStyle": "medium" } } }, { "field": "betrag", "title": "Amount", "align": "right", "formatter": { "type": "money", "params": { "currency": "EUR" } } }, { "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "Offen": "info", "Überfällig": "kritisch", "Bezahlt": "gut" } } } } ], "options": { "emptyText": "No open invoices — everything is paid." } } }
```

### Example 2: Record store list with row actions

Data source (“Data” tab):

```json
{ "type": "record", "collection": "rechnungen", "orderBy": "datum", "orderDir": "desc" }
```

Row actions in the element configuration — `${row.<feld>}` is resolved per row. “Delete” is a **built-in action** here: it does not have to be created and brings its label, icon, red style, and confirmation with it:

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "No." } ], "options": { "rowActions": [ { "type": "navigate", "label": "Open", "url": "/${app.APP_SLUG}/detail?key=${row.record_key}" }, { "type": "run_action", "builtin": "record_delete" } ] } } }
```

### Example 3: Editable list without a single built action

Mark columns as “Editable”, under “Editing” choose the built-in action “Save change” for “Save”, and set “New row” to “Create record”:

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "No.", "edit": { "editable": true } }, { "field": "betrag", "title": "Amount", "edit": { "editable": true, "inputType": "number" } } ], "options": { "editing": { "saveBuiltin": "record_save_cell", "addRow": { "builtin": "record_create", "title": "New invoice" } } } } }
```

### Example 4: Read an SQL query, write to a table

The list shows invoices with the customer's name from a join. Reading is done via SQL (“Data” tab), writing to the table `rechnungen` — chosen under “Editing” at “Writes to table”. The query returns `record_key` for this; the column stays hidden, “Customer” read-only:

```sql
SELECT r.record_key, r.nummer, r.betrag, k.name AS kunde_name
  FROM rechnungen r JOIN kunden k ON k.record_key = r.kunde
```

```json
{ "type": "table", "config": { "columns": [ { "field": "record_key", "title": "Key", "visible": false }, { "field": "nummer", "title": "No.", "edit": { "editable": true } }, { "field": "betrag", "title": "Amount", "edit": { "editable": true, "inputType": "number" } }, { "field": "kunde_name", "title": "Customer" } ], "options": { "editing": { "targetCollection": "rechnungen", "saveBuiltin": "record_save_cell" } } } }
```

If a data-model table follows the first `FROM`, the editor suggests it as the target; it is only set on click.

### Example 5: Capturing in sequence: draft row instead of dialog

With `mode: "inline"`, the new row appears **in** the table; Enter commits, Esc discards. The date is prefilled, the document number can be set only on creation (`scope: "create"`), the note only later (`scope: "update"`):

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "No.", "edit": { "editable": true, "scope": "create", "required": true } }, { "field": "datum", "title": "Date", "edit": { "editable": true, "inputType": "date", "defaultValue": "${sys.TODAY}" } }, { "field": "vermerk", "title": "Note", "edit": { "editable": true, "scope": "update" } } ], "options": { "editing": { "saveBuiltin": "record_save_cell", "addRow": { "mode": "inline", "builtin": "record_create", "position": "top" } } } } }
```

### Example 6: Capturing on a separate page

If field-per-column is not enough (explanatory texts, sections, several collections in one step), `mode: "page"` leads to a page that you build yourself. It captures with your elements and **writes itself** — so no action is needed here, only an address (${…} tokens allowed):

```json
{ "type": "table", "config": { "columns": [ { "field": "nummer", "title": "No." } ], "options": { "editing": { "addRow": { "mode": "page", "url": "/${app.APP_SLUG}/erfassen?kunde=${params.KUNDE}", "label": "Capture invoice" } } } } }
```

On the target page, the `record-form` names this table's reference name in the field `reloadRefs` — then the list is up to date after going back.

### Example 7: Counter and tablet: rows as cards

With `options.cards`, every row becomes a card: title large at the top, badges at the top right, the fields below, and the row actions at the bottom as large buttons (at least 44 px — as with `options.touch`). Data source, formats, `visibleIf`/`disabledIf`, confirmations, and row formatting work as in the table; in a narrow column, the cards stack. The column filters of the table (`columns[].filter`) appear as a bar above the cards, at finger size (44 px), and filter as in the table header; no separate filter elements are needed for this.

```json
{ "type": "table", "config": { "columns": [ { "field": "kunde", "title": "Customer" }, { "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "bereit": "gut", "offen": "warnung" } } } }, { "field": "abholung", "title": "Pickup", "formatter": { "type": "datetime", "params": { "dateStyle": "short", "timeStyle": "short" } } }, { "field": "artikel", "title": "Item" } ], "options": { "cards": true, "cardTitle": "kunde", "cardBadges": ["status"], "cardFields": ["abholung", "artikel"], "rowActions": [ { "type": "run_action", "label": "Picked up", "actionId": 12, "variant": "primary", "visibleIf": [ { "field": "status", "op": "==", "value": "bereit" } ] } ] } } }
```

## Tips & pitfalls

- For large amounts of data, enable server-side paging (`serverMode`) or virtualization.
- **Defaults in the current look (look generation 2, new apps):** Without a setting, the table fills the width of its element (`layoutMode: "fill"`) — text columns take the extra space, amounts, numbers, dates, and badges stay as wide as their content, and an empty table is not wider than its element. The pager appears only when there is more than one page (`options.pagerAlways: true` keeps it), and the column filters are behind the “Filter” button above the table, which shows how many filters are active (`options.filterRow: "open"` places them as a row under the headers). On a scrolling page without a filling element, the table grows with its rows (“Height: Fit content”); “Rows” in the “Placement” group keeps a fixed height. The table sits on a section card: title, “Filter”, export, and “New row” share its header row (the export used to be in a bar under the table), the look `card` is redundant there, and the app's table style becomes visible on the card; “Show as card” (`sectionCard: false`) deselects it, and as a card list (`options.cards`) the table has none. Apps with the previous look keep their behavior until they are switched over in “Appearance”.
- “Read columns from table” (with an SQL source: “Read columns from query”) adds the missing columns in the column editor — for a data-model table with filter, format, and the **editing defaults** that saving needs: input type by field type (date with time as its own type), required field, the key field only on creation, choice values, and the model's default as a preset. Existing columns get missing editing defaults filled in; what is set stays, and a column with “Editable” deselected stays off — so a second click costs no setting. Relations show their label and are edited as a choice of the records (input type “Reference to a record”). “Read columns” does not choose a save target: that remains the decision under “Editing”.
- **Formats from the data model:** For a data-model table (`record` source), the button “Take formats from the data model” in the column editor shows which columns **without** a format would get the format of their field — select → badge (`badge`, with short value meanings as labels), number → money or percent if the field's unit or its label mentions euro or `%` (“Net (EUR)”), otherwise number in the display language (years and numbers stay raw), date and timestamp → `datetime`, yes/no → ✓/✗ — and applies it only on click. A format that is set stays. It also reports what the data model does not provide: choice values that look like identifiers (`in_arbeit`), without a label — the labels are then set on the column. The build assistant applies the same rule when it creates a table or adds columns; it does not touch existing columns. With an SQL source, a column does not know its field — there the format remains manual work.
- The field name is chosen from the fields of the data source. Free input is needed only for what is not listed there: computed columns and SQL aliases.
- The order of the columns is the column sequence of the running table: drag by the handle (⠿) or shift by one position with the arrows.
- The appearance is chosen by “Look” (“Appearance” group): ten ready-made designs (`options.look`: `standard`, `minimal`, `zebra`, `grid`, `dense`, `airy`, `contrast`, `accent`, `card`, `ledger`), as tiles with the real table in the preview — collapsed until “Change” opens it; a choice collapses it again. They follow light/dark and the app's appearance; “Striped” and “Compact” apply in addition and win.
- Header filters sit in their own row under the headings — all headings on one line, all filters on the next, with the column groups above them if any. The “Multi-select” is a dropdown with a checkmark per value (“All”, the chosen value, or “3 selected”); from nine values on, it has a search field.
- “Filters depend on each other” (“Order” group, `options.dependentFilters: true`): select and multi-select offer only values that still exist under the **other** filters that are set — if “Category = Music” is chosen, “Disc” shows only the media with music. A filter's own setting does not count, and what is chosen stays in the list. In server-side operation, the server computes the values; there only the text and select filters apply that it also applies when paging.
- Tidy up wide tables: “Column groups” (“Order” group, “Columns” drawer) combine columns under one heading that can be collapsed and expanded with ▾/▸ (`options.columnGroups: [{ "title": "Anschrift", "columns": ["strasse", "ort"], "keep": ["ort"], "collapsed": true }]`). When collapsed, the `keep` columns stay visible (the first if not specified); with “Remember layout”, the state applies per user.
- Buttons above **and below** the table: under “Header and footer actions”, each action chooses its position (`placement`: `top-right` as the default, `top-left`, `bottom-left`, `bottom-right`). The export buttons are at the bottom right; in the footer, the buttons share the row with the pagination.
- Inline edit and “New row” always go through actions (`options.editing`) — the table never writes by itself. So the “Editable” checkmark on a column is not enough: without a chosen save target, the column stays read-only in the running page. For the normal case, the built-in action “Save change” is enough — you need your own action only if you want to do more than write the field.
- Every “Select action” field offers **built-in actions** at the top: ready-made write operations on the data-model table that nobody has to create (delete, delete selected, duplicate, save change, create record). They need a table as the target: that of the `record` data source or — with an SQL source — the one chosen under “Editing” at “Writes to table”. Without a target, the button does not appear in the running page.
- With an SQL source with a target table, “Read columns from query” brings the data model's editing defaults for every column that has a field of the same name in the target table; columns from a join or computed values stay without editing. If such a column is nevertheless marked “Editable”, the editor names it — saving would fail there.
- How a new row is **captured** is its own choice under “Editing” → “Capture”: dialog (default), draft row in the table, or own page. All three write through the same target — except the page variant, which writes by itself.
- If the capture should appear as an overlay above the list instead of as a separate page: create a `dialog` element with its own child elements and open it through a header action `emit_event` with its `openEvent`. This does not need its own capture mode.
- **Opening the capture from outside:** `options.editing.addRow.openEvent` names an event; if a button, a rule, or the main action of the page header sends it (`emit_event`), the table opens its capture as with its own button — fields of the payload sent along prefill create fields of the same name. `showButton: false` then removes the “New row” button from the table's bar: `{ "editing": { "addRow": { "builtin": "record_create", "openEvent": "neuer-auftrag", "showButton": false } } }` and in the page header `{ "primaryAction": { "label": "Neuer Auftrag", "type": "emit_event", "eventName": "neuer-auftrag" } }`.
- **Selection without a setting:** if another element of the page reads the chosen row (`${page.elements.<ref>.value.<feld>}` in a form, a second list, or a rule), a click selects a row even without `options.selectable` — the form next to it shows it. `selectable: ""` (No) turns this off; your own row click (`onRowClick`) wins.
- **Grouping by a hidden column** (`groupBy` on a column with `visible: false`) works: the name of the group then appears in the first column.
- **Narrow screens (current look):** if the table does not fit its space, columns move into an expandable detail row instead of the table scrolling sideways (`options.responsive` is the default, `false` turns it off). If no column carries its own collapse priority (`responsivePriority`), it comes from the format: the first column stays, then status badges, amounts and numbers, text; dates, links, and identifiers give way first. Whoever sets a priority decides for all columns — then only what is set applies.
- Creating and changing can be separated per column (“Input allowed”): a document number is set on creation and never again afterward (`scope: "create"`), an editing note only later (`scope: "update"`). In addition, the preset on creation (`defaultValue`, token-capable — e.g. `${sys.TODAY}`). “Never – preset on create” (`scope: "preset"`) sets the preset silently, without an input field and without being changeable in the cell — such as `${user.USERNAME}` for the person who captured it.
- As soon as “New row” is active, the editor **checks** whether an entry can be created at all. With the built-in action “Create record” the window asks **by itself** for every required field of the data model that no column captures; the editor names these fields so that you can decide on order, label, and preset. An action of your own receives only what the columns capture: there, missing required fields are red (every creation fails). Added to this are uncaptured key and uniqueness fields and fixed presets of unique fields (yellow — the entry is created, but is useless). The message does not block; it sits directly under the setting that causes it and names the ways out for each field: “Capture when creating” (creates the column if need be), “Set a preset” (jumps to the column's field), and “Resolve in data model” (opens the data model editor in a new window, with the next steps for the finding). “Why?” explains where to set what.
- A required field does **not** have to appear as a column in the list: a hidden column with “Only when creating” is a pure capture field and appears only in the dialog. This does not work in the **draft row** — it has only the cells of the visible columns; if it lacks a required field, the running table with the built-in action opens the window instead, and the editor points this out. Alternatively, the field gets a preset; it counts as captured as long as the column is captured on creation or silently preset — a preset on a non-editable column does not travel along.
- If a number should **count up** (invoice, order number — also formatted like `R-2026-0042`), it belongs in the data model: “Assign automatically” on the field. Then the table needs neither a column nor a preset for it, and the create check counts the field as captured. From the finding, “Resolve in data model” leads there with this step.

## In depth

<details>
<summary>Recipe: edit flow (table → form)</summary>

The standard flow “list → edit record” combines three building blocks:

1. Row action `navigate` with `url: "/${app.APP_SLUG}/bearbeiten?record_key=${row.record_key}"` (example above). App pages live under `/<App-Kürzel>/<Seite>` — `${app.APP_SLUG}` inserts the slug and stays correct when the app is renamed; `/bearbeiten` alone would be an address outside the app. If it stays on the same page, `?record_key=…` is enough.
2. On the target page, a `record-form` of the same table with `prefillFromParams: true` — it reads `${params.record_key}` and loads the record.
3. `reloadRefs` of the form names the table's reference name so that the list is updated after saving.

</details>

<details>
<summary>All formatters (`columns[].formatter`)</summary>

Every column formats via `{ "type": "<art>", "params": { … } }`. Without a formatter, the cell shows the raw value — a number then with a period instead of a comma. **`money` only for money:** it always adds a currency symbol; hours, quantities, and percentages belong to `number` or `percent`. Unknown parameters have no effect.

| Type | Parameters | Example |
|---|---|---|
| `money` | `currency` (default `EUR`), `precision` | `1.240,00 €` |
| `number` | `precision` (decimal places), `suffix` (unit, e.g. `" h"`), `suffixField` (column of the row with the unit — “250 m” next to “120 pcs”; empty: `suffix`) | `{ "precision": 2, "suffix": " h" }` → `6,50 h` |
| `percent` | `precision` (default 1), `factor` (`true`: 0,42 → 42 %; `false`: 42 → 42 %) | `{ "factor": false }` → `3,8 %` |
| `datetime` | `dateStyle`, `timeStyle` (`short`/`medium`/`long`), `invalidPlaceholder` | `{ "dateStyle": "medium" }` → `04.11.2026` |
| `relativeTime` | — | `vor 5 Minuten` |
| `duration` | `unit` (`ms` default, `s`) | `12394` → `12,4 s` |
| `bytes` | `precision` | `1536` → `1,5 kB` |
| `badge` | `labels` (value → text), `colors` (value → `red`/`green`/`yellow`/`blue`/`gray` or tone `kritisch`/`warnung`/`gut`/`info`/`neutral`) | Status badge |
| `traffic` | `green`, `yellow`, `red` (each a list of values) | Traffic-light dot before the value |
| `progress` | `min`, `max` (default 0/100), `color`, `legend` (`percent`/`value`) | Bar |
| `tickCross` | `allowEmpty` | ✓ / ✗ |
| `link` | `url` or `urlField`, `labelField`, `target` | Link |
| `highlight` | `terms` or `termsField` | Search terms highlighted |
| `shortId` | `length` (default 8) | Shortened identifier |
| `star` | `stars` (1–10, default 5) | Star rating |
| `image` | `urlPrefix`, `width`, `height` (default 40), `alt` | Thumbnail |
| `color` | — | Color swatch for the value |
| `downloadLink` | `urlTemplate`, `labelTemplate`, `icon`, `target` | Download link |
| `rownum` | — | Running number |

</details>

<details>
<summary>Anti-example: outdated column form</summary>

Do **not** do it like this — `header` and `format` do not exist (correct: `title` + `formatter` object):

```jsonc
{ "field": "betrag", "header": "Betrag", "format": "currency" }
```

</details>

## Related elements

- pivot-table – cross-tab
- detail-card – single record
- record-form – editing
- spreadsheet – freely editable grid
