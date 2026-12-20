# Number field (`number-input`)

> A numeric input field whose value filters other elements via the reference name.

## Overview

Like the text field, but for numbers: publishes the value under the **reference name** (`${page.elements.<ref>.value}`), debounced (`debounceMs`). `min`/`max`/`step` control the native number field.

## Requirements & limits

- Without a reference name set, the value is unreachable for other elements.
- The value travels as the text representation of the number — cast it in SQL/filters if needed.
- `min`/`max` limit the input in the field but do not enforce any server-side validation.
- A default value with `${params.<name>}` follows the URL parameter: if it is missing, the field stays empty (instead of showing the placeholder); if a button sets it again without a reload (e.g. `?vid=${row.id}`), the field takes over the value and reloads dependents. Other unresolved tokens stay visible — they more likely point to a typo.
- A non-empty default value takes effect on the first load: dependent sources calculate with it immediately. An empty field makes them wait until something is entered.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Appears above the field and names what is entered. (Group: Content, core field) |
| Default value | `config.defaultValue` | Text | – | – | Prefilled value when the page opens. Token allowed (e.g. ${params.MENGE}). (Group: Content, core field) |
| Placeholder | `config.placeholder` | Text | – | – | (Group: Content) |
| Help text | `config.helpText` | Text | – | – | (Group: Content, advanced) |
| Minimum | `config.min` | Number | – | – | (Group: Behavior) |
| Maximum | `config.max` | Number | – | – | (Group: Behavior) |
| Step size | `config.step` | Number | – | – | (Group: Behavior) |
| Required | `config.required` | Yes/No | – | `false` | The form cannot be submitted without a value. (Group: Behavior, core field) |
| Apply automatically | `config.autoApply` | Yes/No | – | `true` | (Group: Behavior) |
| Delay (ms) | `config.debounceMs` | Number | – | `400` | (Group: Behavior, advanced) |

## Examples

### Example 1: Minimum amount (reference name `min_betrag`)

```json
{ "type": "number-input", "config": { "label": "Minimum amount", "min": 0, "step": 100 } }
```

A data source then filters with `WHERE betrag >= ${page.elements.min_betrag.value}`.

## Related elements

- input – text filter
- toggle – yes/no filter
- date-range – from/to
