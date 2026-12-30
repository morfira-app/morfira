# Final polish (`feinschliff`)

> The checklist before wrapping up: readable select values, status as a badge, formats, empty texts, at most seven columns, no delete rows, one main action, tiles with a target, charts without fixed colors, structured forms, menu icons and a theme with a style — one example per item.

## Overview

A page can be built correctly and still be raw: `in_arbeit` in the status column, “0.65” instead of “€0.65”, an empty list that only says “No data”. This list is the last pass before a build is finished.

**How to work through it:** `check_app` calls the UI linter. Its findings appear under `surface`, grouped by rule, the most important first — per rule **one** way (`fix`), the locations (`at`) and the item of this list (`guide`, e.g. `design.feinschliff #4`); plus `dataModel` (item 1) and `menu` (item 11). The findings are not errors: what is meant to stay as it is, stays — with one sentence of justification to the user. Items without a linter rule (main action, form, theme) are checked against this list by whoever builds. What structures a page — header, tiles, tabs — is governed by `design.seiten-anatomie`, which building block by `design.element-wahl`; this page only covers how it looks when finished.

**1. Create select values in readable form, resolve references.** A select field stores what users are meant to read: “In Arbeit”, not `in_arbeit`. Rules, queries, row formats and status chains then compare against the readable value (`status = 'In Arbeit'`). An identifier is seen raw by everyone — in the form, in the filter, in the badge. Never rename existing data: there the column shows readable texts via `params.labels`, and a person maintains the meaning of the values (`valueMeanings`) in the data model editor.

```jsonc
// define_collection: one field
{ "name": "status", "type": "select", "label": "Status", "options": ["Offen", "In Arbeit", "Erledigt"] }
```

A **reference** stores an identifier as well: the key of the target record. If the target table has no key field, that key is technical (`sample-7`, a UUID) and belongs in no visible column. Show `<feld>_label` there: a `record` source resolves it with `resolveReferences: true` if the reference field has a display field (`reference.display`); an SQL source fetches the display field with a `JOIN`. If creating a row needs the key, its column stays hidden (`visible: false`).

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "auftrag_label", "title": "Auftrag" }] }, "dataSource": { "type": "record", "collection": "stundenzettel", "resolveReferences": true } }
```

**2. Status as a badge, colored by meaning.** A column that names a state (status, result, urgency, phase) carries the format `badge` with a readable label; the colors are tones by meaning (`params.colors`: `gut`, `warnung`, `kritisch`, `info`); without a color the badge is neutral. With a `record` source, `add_element` sets the badge itself (`formatsFromDataModel`), but not the colors. Categories (“Satteldach”) and units (“Stk”) stay text — as a badge they read worse.

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "Offen": "info", "In Arbeit": "warnung", "Überfällig": "kritisch", "Erledigt": "gut" } } } }] } }
```

**3. Money, date, percent, quantity formatted and right-aligned.** Money `money`, percent `percent` (`factor: false` if the number is already 42), date `datetime` (`dateStyle: "medium"`), quantity `number` with a unit — `suffix` (`" h"`) or `suffixField` if the unit is in a column per row (“250 m” next to “120 Stk”). Numbers are right-aligned (`align: "right"`). With a `record` source, `add_element` sets the format from the field (`formatsFromDataModel`): it recognizes money and percent by the parentheses in the label (“Netto (EUR)”, “Rabatt (%)”) or by `unit` — which `define_collection` also sets (`{ "name": "netto", "type": "number", "unit": "€" }`); description and value meanings are still maintained by a person in the data model editor. **With an SQL source the platform knows no field:** there, whoever builds sets `formatter` themselves on every column with money, date, percent or quantity.

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "betrag", "title": "Amount", "align": "right", "formatter": { "type": "money" } }, { "field": "faellig", "title": "Due", "formatter": { "type": "datetime", "params": { "dateStyle": "medium" } } }, { "field": "menge", "title": "Quantity", "align": "right", "formatter": { "type": "number", "params": { "suffixField": "einheit" } } }] } }
```

**4. An empty text per list.** Every table has `options.emptyText` that says what empty **means** — never just “No data” (more in `design.sprache-und-microcopy`).

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "titel", "title": "Defect" }], "options": { "emptyText": "No open defects — everything is done." } } }
```

**5. At most seven visible columns.** Anything beyond that is hidden (`visible: false`) or moves into a detail row on a narrow screen (`responsivePriority`, higher moves first; works with `options.responsive`). The UI linter only reports **more than eight** always-visible columns, i.e. from nine on — one column over the list is not worth a finding, seven remains the goal.

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "kunde", "title": "Customer" }, { "field": "ort", "title": "City", "responsivePriority": 2 }, { "field": "angelegt", "title": "Created", "visible": false }], "options": { "responsive": true } } }
```

**6. Never delete as the only row action.** The row action is the next work step (“Open”, “Complete”); delete (`builtin: "record_delete"`) sits next to it only as an icon (`iconOnly: true`) or in the edit form (`allowDelete` on the `record-form`). Pure master data with editing in the cell may keep delete as the only action — as an icon (`iconOnly: true`), the way `generate_crud_page` creates it.

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "nummer", "title": "No." }], "options": { "rowActions": [{ "type": "navigate", "label": "Open", "url": "?auftrag=${row.record_key}" }, { "type": "run_action", "builtin": "record_delete", "iconOnly": true }] } } }
```

**7. One named main action per page.** It sits in the page header (`page-header`, `primaryAction`) and carries a verb with an object (“Create order”, not “New”). Whether the page has a header at all: rule 1 in `design.seiten-anatomie`.

```jsonc
{ "type": "page-header", "config": { "title": "Open orders", "description": "Due today first.", "primaryAction": { "label": "Create order", "type": "emit_event", "eventName": "auftrag_neu" } } }
```

**8. Tiles: subtitle, tone, target.** Whether tiles at all: rule 2 in `design.seiten-anatomie`. If so, the subtitle (`subtitle` with `${row.<spalte>}` or `subtitleColumn`) says what is behind the number — not the number again; assessment is done with `tone` or thresholds with `tone` (`gut`, `warnung`, `kritisch`, `info`), not with a free color (`color`); the click target is `url` — a page with a filter or `#<urlKey>=<key>` for a tab of the same page, if it has one. Money and percent on the tile: `formatter` as in the table (`{ "type": "money" }`, `{ "type": "percent" }`), not `suffix: " €"` — on `kpi` and per metric of the `metric-group`.

```jsonc
{ "type": "kpi", "config": { "label": "Overdue invoices", "valueColumn": "anzahl", "subtitle": "oldest for ${row.tage} days", "thresholds": [{ "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" }], "url": "#liste=ueberfaellig" } }
```

**9. Do not set chart colors.** Without `datasetColumns[].color` and `options.colors` the first series follows the app's accent and the second is neutral; a color that is set always wins and stays put when the theme changes. No title that names colors (“blue: work”).

```jsonc
{ "type": "chart", "config": { "title": "Hours per month", "chartType": "bar", "labelColumn": "monat", "datasetColumns": [{ "field": "ist", "label": "Actual" }, { "field": "plan", "label": "Plan" }] } }
```

**10. Structure the form.** `record-form` without `layout` — no explicit `layout: "column"`: in the current look, short fields then sit in pairs by themselves. From about eight fields on, subheadings (`groups`) structure it. The unit comes from the data model (item 3) and sits at the right in the field (“€38.00”) — do not copy the fields as a list into the element.

```jsonc
{ "type": "record-form", "config": { "collection": "kunden", "groups": [{ "field": "strasse", "title": "Address" }, { "field": "telefon", "title": "Contact" }] } }
```

**11. A menu icon per menu page.** Pass it right when creating: `create_page` and `generate_crud_page` accept `icon` (“boxicons:<name>”); for existing pages `set_navigation`. An icon is chosen by whoever builds — the platform guesses none. A page that is only reachable through a link gets `showInMenu: false` instead of an icon.

```jsonc
// create_page
{ "slug": "auftraege", "title": "Orders", "icon": "boxicons:bx-briefcase" }
```

**12. Theme: preset and style, one table style.** Every new app gets, with `set_app_theme`, a preset by domain **and** a style: `sachlich` (default) for dense working applications — dispatch, accounting, warehouse, master data; `weich` for calm, customer-facing surfaces — appointments, consulting, portals. The table style (`table`: zebra, lines, aligned digits) is set once by the theme for all tables of the app, not `options.look` per table. More in `design.theme-und-farbe`.

```jsonc
// set_app_theme
{ "preset": "fresh-green", "stil": "weich", "table": { "zebra": "rows", "numberFont": "tabular" } }
```

## Requirements & limits

- The list replaces no rule of the page anatomy and no element choice — it assumes that page and building blocks are in place.
- A finding is not an assignment: do not invent a target, rename a value or touch another page just to get rid of a message. `check_app` with `pages` only checks the pages of the assignment.
- Stored values of existing data stay as they are — the display is made readable (`params.labels`), not the data.

## Examples

### Example 1: A pass with check_app

After the build, call `check_app` with the pages of the assignment. One rule from the response, shortened:

```jsonc
{ "messageKey": "problems.surfaceListWithoutEmptyText", "count": 3, "guide": "design.feinschliff #4",
  "fix": "update_element: set options.emptyText — one sentence …",
  "at": [{ "page": "start", "elementId": 41, "messageParams": { "element": "stoerungen" } }] }
```

For each location one `update_element` with `options.emptyText`; then the next rule. What remains is stated with one sentence in the response.

## Tips & pitfalls

- Start with the rules at the top of the list: a target that does nothing and identifiers that users read are more disruptive than one column too many.
- One `update_element` per element bundles all items that concern that element — format, empty text and row action in one call.

## Related elements

- design/seiten-anatomie
- design/element-wahl
- design/sprache-und-microcopy
- design/theme-und-farbe
- element/table
- element/kpi
- element/record-form
