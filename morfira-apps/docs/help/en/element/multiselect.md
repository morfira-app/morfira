# Multi-select (`multiselect`)

> A multiple selection; the chosen values filter data sources (IN list).

## Overview

Like `dropdown`, but with several values: the list of selections is published under the **reference name** (`${page.elements.<ref>.value}`) and is suited for `IN (…)` filters in SQL data sources (values are bound as parameters).

## Requirements & limits

- Without a reference name set, the selection is unreachable for other elements.
- Options as with the `dropdown`: static (`value`/`label` pairs) or dynamic from the data source (columns `value`/`label`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text | – | – | (Group: Content) |
| Help text | `config.helpText` | Text | – | – | (Group: Content, advanced) |
| Static options | `config.staticData` | JSON | – | – | Array: [{"value":"x","label":"X"}] (Group: Data) |
| Visible entries | `config.size` | Number | – | `5` | (Group: Appearance) |
| Apply automatically | `config.autoApply` | Yes/No | – | `true` | (Group: Behavior) |

## Examples

### Example 1: Multiple regions

```json
{ "type": "multiselect", "config": { "label": "Regions" } }
```

Consumption in an SQL data source: `WHERE region IN (${page.elements.regionen.value})`.

## Related elements

- dropdown – single select
- transfer-list – large sets of choices
