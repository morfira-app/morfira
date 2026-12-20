# Transfer list (`transfer-list`)

> Two lists for moving items back and forth (selecting large sets).

## Overview

For extensive multiple selections: the available entries on the left, the chosen ones on the right. The chosen values are published as a list under the **reference name** (`${page.elements.<ref>.value}`). Options come either statically (`staticData`) or from the data source (columns `value`/`label`).

## Requirements & limits

- `defaultSelected` is an array of values and must match the option `value`s.
- A non-empty preselection takes effect on the first load: dependent sources calculate with it right away.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Heading above both lists. (Group: Content, core field) |
| Preselected | `config.defaultSelected` | JSON | – | – | Array of values, e.g. ["a","b"]. (Group: Content, advanced) |
| Title 'Available' | `config.availableTitle` | Text/token | – | – | (Group: Content, advanced) |
| Title 'Selected' | `config.selectedTitle` | Text/token | – | – | (Group: Content, advanced) |
| Help text | `config.helpText` | Text/token | – | – | (Group: Content, advanced) |
| Static options | `config.staticData` | JSON | – | – | Array: [{"value":"a","label":"A"}]. Empty = from SQL data source (value/label). (Group: Data, core field) |

## Examples

### Example 1: Choose recipients

```json
{ "type": "transfer-list", "config": { "label": "Recipients", "staticData": [ { "value": "a@b.c", "label": "Anna" }, { "value": "b@b.c", "label": "Ben" } ], "defaultSelected": ["a@b.c"] } }
```

## Related elements

- multiselect – compact multiple selection
