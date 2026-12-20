# Property grid (`property-grid`)

> Typed key/value editor — per row, the field that matches the value_type.

## Overview

Renders the rows of the data source as an editor: per row, the field that matches the type — `bool`→checkbox, `int`/`float`→number, `json`→JSON editor (with validation), otherwise text. “Save” runs the `saveActionId` per row with `{ key, value }` — the value as a **string** (the string-based settings API parses according to `value_type`). Field names (`keyField`/`valueField`/`typeField`/`labelField`/`descField`) are configurable.

## Requirements & limits

- The `saveActionId` runs per row with `${params.key}` + `${params.value}` (e.g., `PUT /settings/{key}` with `{value}`).
- The value is always sent as a string; the target parses by type. `json` rows are validated before saving.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | Header row above the editor (tokens allowed). (Group: Content, core field) |
| Key field | `config.keyField` | Text | – | `key` | Field name of the key (default key). (Group: Data, core field) |
| Value field | `config.valueField` | Text | – | `value` | Field name of the value (default value). (Group: Data, core field) |
| Type field | `config.typeField` | Text | – | `value_type` | Field name of the value type: bool/int/float/json/str (default value_type). (Group: Data, advanced) |
| Label field | `config.labelField` | Text | – | `key` | Field name of the row label (default key). (Group: Data, advanced) |
| Description field | `config.descField` | Text | – | `description` | Field name of the row description (default description). (Group: Data, advanced) |
| Field with the default value | `config.defaultField` | Text | – | – | Column of the data source that holds the intended value (e.g. default_value). Each row then shows it — and offers "Reset" as soon as the current value differs. (Group: Data) |
| Field with the unit | `config.unitField` | Text | – | – | Column of the data source that holds the unit (e.g. unit). It appears next to the input field — a number without a unit leaves the reader guessing. (Group: Data) |
| Field to group by | `config.groupField` | Text | – | – | Column by which headings are formed (e.g. category). If empty, everything is in one list. (Group: Data) |
| Save via action | `config.saveActionId` | Number | – | – | ID of an action that runs per row with {key, value} (e.g. PUT /settings/{key}). (Group: Output) |
| Reload afterwards | `config.reloadRefs` | Text | – | – | Comma-separated element references that are reloaded after saving. (Group: Output) |

## Examples

### Example 1: Edit settings in a typed way

```json
{ "type": "property-grid", "config": { "title": "Settings", "saveActionId": 42, "reloadRefs": "settings_grid" } }
```

## Related elements

- table – tabular (inline edit)
- json-field – editable JSON field
