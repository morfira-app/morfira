# Column layout (`columns`)

> A multi-column layout — one list of blocks per column, side by side.

## Overview

Arranges blocks side by side (e.g. two signatures, a logo next to an address). `columns` is a list of columns, each column a list of leaf blocks. Nested columns are deliberately not possible.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `columns` | `columns` | List<List> | – | `[]` | For each column, an ordered list of blocks (no `columns` block inside). |
| `gap` | `gap` | Number | – | `12` | Column gap in pt (0–48). |

## Examples

### Example 1: Two signatures

```json
{
  "id": "b1",
  "type": "columns",
  "columns": [
    [ { "id": "b2", "type": "signature", "label": "Client" } ],
    [ { "id": "b3", "type": "signature", "label": "Contractor" } ]
  ]
}
```

## Tips & pitfalls

- Only leaf blocks are allowed in columns — no further `columns` block.

## Related elements

- signature – signature line
- keyValue – field pairs
