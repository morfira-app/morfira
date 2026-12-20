# Field-value pairs (`keyValue`)

> A two-column list of label and value (document header).

## Overview

Ideal for document headers such as “Customer: …, Invoice no.: …”. `rows` is a list of `{ label, value }`; the values support tokens. `labelWidth` controls the width of the label column.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `rows` | `rows` | List | – | `[]` | Pairs `{ label, value }`; `value` supports tokens. |
| `labelWidth` | `labelWidth` | Number | – | `120` | Width of the label column in pt (40–400). |
| `fontSize` | `fontSize` | Number | – | `10` | Font size (6–24). |
| `color` | `color` | Color | – | `#111827` | Text color. |

## Examples

### Example 1: Invoice header

```json
{
  "id": "b1",
  "type": "keyValue",
  "rows": [
    { "label": "Customer", "value": "${vars.kunde}" },
    { "label": "Invoice no.", "value": "${vars.rechnungsnummer}" },
    { "label": "Date", "value": "${sys.TODAY}" }
  ],
  "labelWidth": 110
}
```

## Tips & pitfalls

- For tabular records (several rows from a query), use the `table` block.

## Related elements

- table – data-driven table
- text – running text
