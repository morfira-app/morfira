# Heading (`heading`)

> A section heading in three size levels.

## Overview

Structures the report into sections. `content` supports tokens (e.g. `${vars.titel}`) and can be a `$i18n` locale object. `level` determines the size (1 = largest).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `content` | `content` | Text/token | – | – | Heading text (supports tokens, multilingual via $i18n). |
| `level` | `level` | Number | – | `1` | 1, 2 or 3 — size level. |
| `align` | `align` | Dropdown | – | `left` | `left` · `center` · `right`. |
| `color` | `color` | Color | – | `#111827` | Text color (hex). |

## Examples

### Example 1: Invoice title

A report starts with a large heading:

```json
{ "id": "b1", "type": "heading", "content": "Invoice ${vars.rechnungsnummer}", "level": 1, "align": "center" }
```

## Tips & pitfalls

- For running text, use the `text` block instead — `heading` is intended only for short titles.

## Related elements

- text – running text under a heading
- divider – dividing line for visual structure
