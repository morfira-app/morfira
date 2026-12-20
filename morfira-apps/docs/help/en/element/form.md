# Form / filter (`form`)

> Groups input elements into a filter or input form with a shared “Apply”.

## Overview

Bundles inputs (dropdowns, date fields …) via their element IDs in `children` and applies them together: Inside the form, changes trigger **no** immediate reload (even with `autoApply`) — only the “Apply” button (`applyLabel`) triggers dependent elements.

## Requirements & limits

- Width of the children: `slotSpan` (1–12, twelfths) **on the child**. In `column`, children whose twelfths add up to 12 sit side by side; in `grid`, a child occupies the same share of the columns (6 of 12 = half), in `row` the same base width. Without `slotSpan`, as before (ADR 0370).
- `children` is an array of numeric element IDs — without `children`, the form stays empty.
- The child inputs still publish under their own reference names (`${page.elements.<ref>.value}`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Heading above the form. (Group: Content, core field) |
| Child elements | `config.children` | JSON | – | – | Grouped inputs — they trigger a reload only on apply. Manage them in the editor via the card or drag them in on the canvas. Stored as an array of element IDs, e.g. [12, 13]. (Group: Content, core field) |
| "Apply" label | `config.applyLabel` | Text/token | – | – | e.g. Apply (Group: Content) |
| "Reset" label | `config.resetLabel` | Text/token | – | – | e.g. Reset only if `showReset` = `true` (Group: Content, advanced) |
| Layout | `config.layout` | Selection | – | `row` | Layout of the fields: stacked, side by side or in a grid. Options: `row`, `column`, `grid` (Group: Appearance, core field) |
| Show reset button | `config.showReset` | Yes/No | – | `true` | (Group: Appearance) |
| Grid columns | `config.gridCols` | Number | – | `3` | Only with Layout = Grid. (Group: Appearance, advanced) |
| Gap (px) | `config.gap` | Number | – | `12` | (Group: Appearance, advanced) |

## Examples

### Example 1: Filter bar (inputs with IDs 12 and 13)

```json
{ "type": "form", "config": { "children": [12, 13], "layout": "row", "applyLabel": "Apply", "showReset": true } }
```

## In depth

<details>
<summary>Anti-example: submitLabel</summary>

**Not** like this — the Apply text is called `applyLabel` (`submitLabel` exists only on the `record-form`):

```jsonc
{ "type": "form", "config": { "submitLabel": "Apply" } }
```

</details>

## Related elements

- datepicker / dropdown / multiselect – inputs
- record-form – record CRUD
