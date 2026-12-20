# Date range (`date-range`)

> A from/to date filter that publishes both bounds under its reference name.

## Overview

Selects a period and publishes it under the **reference name** — consumed as `${page.elements.<ref>.from}` and `${page.elements.<ref>.to}`. `defaultFrom`/`defaultTo` accept tokens (`${sys.TODAY}`); with `autoApply` (default), changes take effect immediately.

## Requirements & limits

- It is consumed via `.from`/`.to` (not `.value`); without a reference name, the period is unreachable.
- `defaultFrom`/`defaultTo` take effect on the first load: dependent sources calculate with them right away. If both are empty, they wait until a period is selected.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Appears above the period picker. (Group: Content, core field) |
| Default from | `config.defaultFrom` | Text/token | – | – | e.g. ${sys.TODAY} (Group: Content, advanced) |
| Default to | `config.defaultTo` | Text/token | – | – | e.g. ${sys.TODAY} (Group: Content, advanced) |
| Help text | `config.helpText` | Text/token | – | – | (Group: Content, advanced) |
| Required | `config.required` | Yes/No | – | `false` | Without a selected period the form cannot be submitted. (Group: Behavior, core field) |
| Apply automatically | `config.autoApply` | Yes/No | – | `true` | Reloads dependent elements immediately (outside a form). (Group: Behavior) |

## Examples

### Example 1: Period filter (reference name `zeitraum`)

```json
{ "type": "date-range", "config": { "label": "Date range", "defaultFrom": "${sys.TODAY}", "defaultTo": "${sys.TODAY}" } }
```

SQL data source: `WHERE datum BETWEEN ${page.elements.zeitraum.from} AND ${page.elements.zeitraum.to}`.

## Related elements

- datepicker – single date
- form – filter group
