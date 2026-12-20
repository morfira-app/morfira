# Dropdown (`dropdown`)

> A single select whose value filters other elements via the reference name.

## Overview

The options come statically from `staticData` or dynamically from the data source (“Data” tab). The chosen value is published under the **reference name** — consumed as `${page.elements.<ref>.value}` (the option label as `${page.elements.<ref>.label}`); dependent elements reload automatically on change.

## Requirements & limits

- Without a reference name set, the value is unreachable for other elements.
- Dynamic options expect the columns `value` and `label` (fallback: `id`/`name`).
- `staticData` takes precedence: if it is set, the data source is ignored for options.
- Without `required`, there is an empty option (`placeholder`, default “— All —”); the value is then `""`.
- A default value with `${params.<name>}` follows the URL parameter: if it is missing, the field stays empty (instead of showing the placeholder); if a button sets it again without a reload (e.g. `?vid=${row.id}`), the field takes over the value and reloads dependents. Other unresolved tokens stay visible — they more likely point to a typo.
- A non-empty default value takes effect on the first load: dependent sources calculate with it immediately (the label `.label` only with `staticData`). Without a default value, they wait until something is chosen.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text | – | – | Appears above the selection and names it. (Group: Content, core field) |
| Placeholder | `config.placeholder` | Text | – | `— Alle —` | (Group: Content) |
| Default value | `config.defaultValue` | Text/token | – | – | (Group: Content) |
| Help text | `config.helpText` | Text | – | – | (Group: Content, advanced) |
| Static options | `config.staticData` | JSON | – | – | Array: [{"value":"x","label":"X"}] (Group: Data, core field) |
| Field for the value | `config.valueField` | Text | – | – | Column of the data source that supplies the value sent on submit (e.g. slug). If empty, it is guessed: value, otherwise id — which leads to the wrong identifier if the remote system expects something else. (Group: Data) |
| Field for the label | `config.labelField` | Text | – | – | Column that appears in the field (e.g. name). If empty: label, name, value, id — in that order. (Group: Data) |
| Required | `config.required` | Yes/No | – | `false` | Without a selection the form cannot be submitted. (Group: Behavior, core field) |
| Apply automatically | `config.autoApply` | Yes/No | – | `true` | (Group: Behavior) |

## Examples

### Example 1: Static options

```json
{ "type": "dropdown", "config": { "label": "Status", "staticData": [ { "value": "open", "label": "Open" }, { "value": "done", "label": "Done" } ] } }
```

### Example 2: Dynamic options (data source in the “Data” tab)

The data source returns `value`/`label` columns:

```json
{ "type": "sql", "query": "SELECT id AS value, name AS label FROM kunden ORDER BY name" }
```

## Tips & pitfalls

- The “Data” tab belongs to the element itself — do not configure it in `config`.

## Related elements

- multiselect – multiple selection
- datepicker – date filter
- form – filter group
