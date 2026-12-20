# Signature line (`signature`)

> A signature line with a label (contracts/forms).

## Overview

Draws a line to sign on, with a label underneath. `width` controls the line length, `align` the position.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `label` | `label` | Text/token | – | – | Label below the line (supports tokens). |
| `align` | `align` | Dropdown | – | `left` | `left` · `center` · `right`. |
| `width` | `width` | Number | – | `220` | Line length in pt (80–500). |

## Examples

### Example 1: Signature field

```json
{ "id": "b1", "type": "signature", "label": "Place, date, signature", "width": 260 }
```

## Related elements

- spacer – spacing before it
- columns – two signatures side by side
