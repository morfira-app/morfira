# Date picker (`datepicker`)

> A date input field whose value filters other elements via the reference name.

## Overview

Publishes the chosen date under the element's **reference name** — data sources of other elements consume it as `${page.elements.<ref>.value}` and reload automatically on change (dependency graph). `defaultValue` can be a token such as `${sys.TODAY}`, also with days before or after: `${sys.TODAY-7}`.

## Requirements & limits

- Without a reference name set (Properties panel), the value is unreachable for other elements.
- With `autoApply` (default), every change reloads dependent elements immediately; inside a `form` element, only on “Apply”.
- A default value with `${params.<name>}` follows the URL parameter: if it is missing, the field stays empty (instead of showing the placeholder); if a button sets it again without a reload (e.g. `?vid=${row.id}`), the field takes over the value and reloads dependents. Other unresolved tokens stay visible — they more likely point to a typo.
- A non-empty default value takes effect on the first load: dependent sources calculate with it immediately. Without a default value, they wait until a date is chosen.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text | – | – | (Group: Content) |
| Default value | `config.defaultValue` | Text/token | – | – | e.g. ${sys.today} (Group: Content) |
| Help text | `config.helpText` | Text | – | – | (Group: Content, advanced) |
| Required | `config.required` | Yes/No | – | `false` | (Group: Behavior) |
| Apply automatically | `config.autoApply` | Yes/No | – | `true` | (Group: Behavior) |

## Examples

### Example 1: Cutoff date (reference name `stichtag`)

```json
{ "type": "datepicker", "config": { "label": "Cutoff date", "defaultValue": "${sys.TODAY}" } }
```

An SQL data source then filters with `WHERE datum <= ${page.elements.stichtag.value}`.

## Related elements

- date-range – from/to
- form – filter group
- dropdown – selection filter
