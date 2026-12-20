# Callout box (`callout`)

> A note or total box with a colored background.

## Overview

Visually highlights a piece of information (e.g. a payment note, a grand total). `title` and `content` support tokens; `background`, `borderColor` and `color` determine the coloring.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `title` | `title` | Text/token | – | – | Box title (supports tokens). |
| `content` | `content` | Text/token | – | – | Box content (supports tokens). |
| `background` | `background` | Color | – | `#eff6ff` | Background color. |
| `borderColor` | `borderColor` | Color | – | `#3b82f6` | Border color. |
| `color` | `color` | Color | – | `#1e3a8a` | Text color. |
| `fontSize` | `fontSize` | Number | – | `10` | Font size (6–24). |

## Examples

### Example 1: Payment note

```json
{ "id": "b1", "type": "callout", "title": "Payment term", "content": "Please pay by ${vars.faellig_am}." }
```

## Related elements

- kpi – a single metric
- text – running text
