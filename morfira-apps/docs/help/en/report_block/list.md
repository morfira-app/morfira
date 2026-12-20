# Bulleted list (`list`)

> A bulleted or numbered list.

## Overview

Renders `items` as a bulleted or numbered list. Each entry supports tokens and is multilingual. `ordered` switches between bullets and numbers.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `items` | `items` | List | – | `[]` | Entries (support tokens, multilingual). |
| `ordered` | `ordered` | Yes/No | – | `false` | true = numbered, false = bulleted. |
| `fontSize` | `fontSize` | Number | – | `11` | Font size (6–24). |
| `color` | `color` | Color | – | `#111827` | Text color. |

## Examples

### Example 1: Scope of services

```json
{ "id": "b1", "type": "list", "ordered": true, "items": ["Consulting", "Implementation", "Training"] }
```

## Related elements

- text – running text
- keyValue – field-value pairs
