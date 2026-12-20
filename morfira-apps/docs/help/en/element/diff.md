# Diff (`diff`)

> Shows a line diff (unified) of two values — added/removed lines in color.

## Overview

Compares two values and shows them as a unified diff (green = added, red = removed) with a `+N −M` badge. Each side comes either from an **element ref** (`beforeRef`/`afterRef`, reactive as with the `json` `valueRef` — e.g., an action result via `resultMappings`) or from a **token text** (`before`/`after`). Objects are compared as pretty JSON. Read-only, no external diff package (pure LCS).

## Requirements & limits

- For each side, exactly one of these applies: `…Field` (column of the element's **own** data source, first row), `…Ref` (value of an element), **or** the direct text — in this order of precedence.
- With `beforeField`/`afterField`, the element compares two fields of a response, such as an earlier version of a note (`body_md`) with the current one (`current_body_md`).
- With `beforePath`/`afterPath`, you can drill into the ref value before comparing (e.g., `body.snapshot`, to strip an http_request envelope).
- The diff is line-based; very large values (many thousands of lines) are deliberately not virtualized.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Header above the diff (token allowed). (Group: Content, core field) |
| Old value (reference) | `config.beforeRef` | Text | – | – | Ref name of an element/result var for the left (old) side. Objects are compared as JSON. (Group: Data, core field) |
| New value (reference) | `config.afterRef` | Text | – | – | Ref name of an element/result var for the right (new) side. (Group: Data, core field) |
| Old text | `config.before` | Text | – | – | Direct text/token for the left side, if no reference is set. (Group: Data, advanced) |
| New text | `config.after` | Text | – | – | Direct text/token for the right side. (Group: Data, advanced) |
| Old: path into the value | `config.beforePath` | Text | – | – | Optional dot path into the beforeRef value before the comparison, e.g. body.snapshot (strips an action envelope). (Group: Data, advanced) |
| New: path into the value | `config.afterPath` | Text | – | – | Optional dot path into the afterRef value before the comparison, e.g. body.snapshot. (Group: Data, advanced) |
| Old value (column) | `config.beforeField` | Text | – | – | Column of the element's own data source (first row) for the left side — instead of a reference to another element. (Group: Data, advanced) |
| New value (column) | `config.afterField` | Text | – | – | Column of the element's own data source (first row) for the right side. (Group: Data, advanced) |

## Examples

### Example 1: Compare two inputs

```json
{ "type": "diff", "config": { "title": "A ↔ B", "beforeRef": "cfg_a", "afterRef": "cfg_b" } }
```

### Example 2: Fixed text against an action result

```json
{ "type": "diff", "config": { "before": "${app.baseline}", "afterRef": "run_result" } }
```

### Example 3: Diff before restore (two version snapshots)

```json
{ "type": "diff", "config": { "title": "Current ↔ Version", "beforeRef": "snap_current", "beforePath": "body.snapshot", "afterRef": "snap_version", "afterPath": "body.snapshot" } }
```

## Related elements

- json – value/data source as JSON
- json-field – editable JSON field
