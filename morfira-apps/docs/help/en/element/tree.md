# Tree (`tree`)

> Shows hierarchical data as an expandable/collapsible tree.

## Overview

Visualizes hierarchies in two ways:

- **Parent references** (default, e.g. categories, org chart): `idField` identifies the row, `parentField` (default `parent_id`) points to the parent ID.
- **Paths** (`pathField`, e.g. note folders, file lists): From `"Projekte/2026"` the folder nodes “Projekte” and “2026” are created, and the row hangs below as a leaf. Folders are **derived** here — they exist because a path names them, not as records of their own.

`labelField` supplies the label in both cases.

## Requirements & limits

- Without `labelField`, the element shows a notice instead of a tree; it also needs **either** `idField` **or** `pathField`.
- **Parent mode:** root rows have an empty/`NULL` `parentField`; rows with an unknown parent ID do not appear as roots.
- **Path mode:** rows without a path land in the root. Repeated, leading and trailing separators are ignored (`/Projekte//2026/` = `Projekte/2026`). If `pathField` is set, `idField`/`parentField` is not evaluated.
- With `itemUrl`, a click on an entry that has a row of its own navigates — `${row.<feld>}` comes from the row, e.g. `?note_id=${row.id}` (stays on the page, only sets the parameter). Folders from path mode have no row and remain folders. Without `itemUrl`, the tree is display only.
- `currentValue` highlights the open entry (token, e.g. `${params.note_id}`); it is compared with `idField`, in path mode with `id`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Text when empty | `config.emptyText` | Text | – | – | Shown when the data source returns nothing. If not set, the platform's general notice is shown. (Group: Content) |
| ID field | `config.idField` | Text | – | – | Parent mode: e.g. id (Group: Data, core field) |
| Path field | `config.pathField` | Text | – | – | Path mode (alternative to ID/parent field): column with a path such as "Projects/2026". The folders are derived from it, and the row hangs below as a leaf. (Group: Data, core field) |
| Parent field | `config.parentField` | Text | – | `parent_id` | e.g. parent_id (Group: Data) |
| Label field | `config.labelField` | Text | – | – | Field whose value appears as the label of a node. (Group: Data, core field) |
| Path separator | `config.pathSeparator` | Text | – | `/` | Separator of the path. (Group: Data, advanced) |
| Start expanded | `config.defaultExpanded` | Yes/No | – | `true` | (Group: Appearance) |
| Highlight open entry | `config.currentValue` | Text/token | – | – | Identifier of the entry that is currently open — compared with the ID field, in path mode with id. (Group: Appearance) |
| Open on click | `config.itemUrl` | Text/token | – | – | Target when an entry is clicked. ${row.<feld>} comes from the row; an address starting with ? stays on the page and only sets the parameter. Folders are not jump targets. Empty = the tree is display only. (Group: Behavior, core field) |

## Examples

### Example 1: Categories

```json
{ "type": "tree", "config": { "idField": "id", "parentField": "parent_id", "labelField": "name", "defaultExpanded": true } }
```

### Example 2: Note folders (path mode)

```json
{ "type": "tree", "config": { "pathField": "folder", "labelField": "title", "defaultExpanded": true } }
```

Rows such as `{ "title": "Plan", "folder": "Projekte/2026" }` result in `Projekte › 2026 › Plan`; a row without `folder` sits directly in the root.

## Related elements

- table – flat
- kanban – column board
