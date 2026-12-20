# Container (`container`)

> A layout element that groups other elements and arranges them together.

## Overview

Bundles the elements listed in `children` (by element ID) into one visual unit — arrangement via `layout` (`row`/`column`/`grid` + `gridCols`), spacing via `gap`, plus background/border/padding. Pure layout, no data source of its own.

## Requirements & limits

- Width of the children: `slotSpan` (1–12, twelfths) **on the child**. In `column`, children whose twelfths add up to 12 sit side by side; in `grid`, a child occupies the same share of the columns (6 of 12 = half), in `row` the same base width. Without `slotSpan`, as before (ADR 0370).
- `children` is an array of numeric element IDs (readable in the editor) — without `children`, the container stays empty.
- Do not additionally place child elements in the page layout, or they appear twice (the container renders them itself).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Child elements | `config.children` | JSON | – | – | Elements in this container. Manage them in the editor via the card or drag elements into it on the canvas. Stored as an array of element IDs, e.g. [12, 13]. (Group: Content, core field) |
| Layout | `config.layout` | Selection | – | `row` | Stacked, side by side or in a grid — determines how the contained elements are laid out. Options: `row`, `column`, `grid` (Group: Appearance, core field) |
| Gap (px) | `config.gap` | Number | – | `8` | (Group: Appearance) |
| Grid columns | `config.gridCols` | Number | – | `2` | only if `layout` = `grid` (Group: Appearance) |
| Inner padding | `config.padding` | Text | – | – | e.g. 8px (Group: Appearance, advanced) |
| Background | `config.background` | Color | – | – | (Group: Appearance, advanced) |
| Corner radius | `config.borderRadius` | Text | – | – | e.g. 8px (Group: Appearance, advanced) |
| Border | `config.border` | Text | – | – | e.g. 1px solid #e5e7eb (Group: Appearance, advanced) |

## Examples

### Example 1: Two-column header area

```json
{ "type": "container", "config": { "layout": "grid", "gridCols": 2, "gap": 16, "children": [12, 13] } }
```

## Related elements

- tabs – tabs
- form – input group
- detail-card – record card
