# Watermark (`watermark`)

> A diagonal watermark across the whole page (e.g. “DRAFT”).

## Overview

Places a large, diagonal text fixed across the page. Typical for “DRAFT”/“COPY”. `rotate` controls the angle.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `text` | `text` | Text/token | – | `ENTWURF` | Watermark text (supports tokens). |
| `color` | `color` | Color | – | `#e5e7eb` | Color (usually light gray). |
| `fontSize` | `fontSize` | Number | – | `72` | Font size (20–200). |
| `rotate` | `rotate` | Number | – | `-45` | Rotation angle in degrees (−90 to 90). |

## Examples

### Example 1: Draft stamp

```json
{ "id": "b1", "type": "watermark", "text": "DRAFT", "rotate": -45 }
```

## Tips & pitfalls

- Choose a light color so that the content underneath stays readable.

## Related elements

- image – logo/graphic
