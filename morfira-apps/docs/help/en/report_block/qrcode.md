# QR code (`qrcode`)

> A QR code from a (token-capable) value.

## Overview

Generates a QR code from `value` — e.g. a payment URL or receipt number. The matrix is drawn directly as vector graphics (no external image).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `value` | `value` | Text/token | – | – | Content to encode (supports tokens). |
| `size` | `size` | Number | – | `120` | Edge length in pt (40–400). |
| `align` | `align` | Dropdown | – | `left` | `left` · `center` · `right`. |
| `color` | `color` | Color | – | `#000000` | Module color. |

## Examples

### Example 1: Payment link

```json
{ "id": "b1", "type": "qrcode", "value": "https://pay.example/${vars.rechnungsnummer}", "size": 100 }
```

## Related elements

- image – image
- keyValue – field pairs next to it
