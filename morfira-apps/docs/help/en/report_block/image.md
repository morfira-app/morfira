# Image (`image`)

> An image (logo, graphic) as PNG or JPEG — from a URL, an own resource or a data URL.

## Overview

Embeds an image — typically a company logo in the header. `src` is a public http(s) URL, the address of one of the app's own resources (`/api/resources/…`) or a data URL (supports tokens). The server fetches the image itself before rendering and prints only PNG and JPEG. Without `width`/`height`, the original size is used.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `src` | `src` | Text/token | – | – | Public image URL, own resource (`/api/resources/…`) or data URL — PNG/JPEG (supports tokens). |
| `width` | `width` | Number | – | – | Width in pt (optional). |
| `height` | `height` | Number | – | – | Height in pt (optional). |
| `align` | `align` | Dropdown | – | `left` | `left` · `center` · `right`. |

## Examples

### Example 1: Logo in the header

```json
{ "id": "b1", "type": "image", "src": "${app.LOGO_URL}", "width": 140, "align": "right" }
```

## Tips & pitfalls

- Limit very large images with `width`/`height`, otherwise they break the page layout.
- An image that may not or cannot be loaded (local path, internal address, SVG, unreachable) appears as the placeholder “Image not available”; the exact reason is in the server log.
- Upload an image from the intranet as a resource of the app instead of linking it via its internal address — by default the server does not fetch internal addresses.

## Related elements

- watermark – diagonal watermark
- qrcode – QR code
