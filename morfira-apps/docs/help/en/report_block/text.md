# Text (`text`)

> A paragraph of running text with font and alignment options.

## Overview

The standard text block for paragraphs. `content` supports tokens and is multilingual (`$i18n`). `fontSize`, `bold`, `italic`, `align` and `color` control the appearance.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `content` | `content` | Text/token | – | – | Paragraph text (supports tokens, multilingual). |
| `fontSize` | `fontSize` | Number | – | `11` | Font size in pt (6–72). |
| `bold` | `bold` | Yes/No | – | `false` | Bold. |
| `italic` | `italic` | Yes/No | – | `false` | Italic. |
| `align` | `align` | Dropdown | – | `left` | `left` · `center` · `right`. |
| `color` | `color` | Color | – | `#111827` | Text color (hex). |

## Examples

### Example 1: Cover letter with token

```json
{ "id": "b1", "type": "text", "content": "Dear ${vars.kunde},\nattached is your invoice.", "fontSize": 11 }
```

## Tips & pitfalls

- Line breaks in the text are preserved.
- Use the `list` block for lists and the `keyValue` block for field pairs.

## Related elements

- heading – heading
- keyValue – field-value pairs
- callout – highlighted box
