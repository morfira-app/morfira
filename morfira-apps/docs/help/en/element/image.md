# Image (`image`)

> Shows an image from a URL or a data column.

## Overview

Embeds an image; the source (`src`) supports tokens or comes via `sourceColumn` from the first data row. `fit` controls scaling (`contain`/`cover`/`fill`/`none`), `link` makes the image clickable.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Alt text | `config.alt` | Text/token | – | – | Description for screen readers and for when the image fails to load. (Group: Content, core field) |
| Image URL | `config.src` | Text/token | – | – | Address of the image. Token allowed (e.g. ${row.BILD_URL}). (Group: Data, core field) |
| Load via HTTP connector | `config.imageConnectorId` | Number | – | – | ID of an HTTP connector. If set, the server fetches the image through this connector and the address above is treated as a path under its base address — the way to load images from external services that the browser would otherwise not be allowed to load. (Group: Data) |
| Source column | `config.sourceColumn` | Text | – | – | If set, the URL comes from this column of the first data row. (Group: Data, advanced) |
| Scaling | `config.fit` | Selection | – | `contain` | Options: `contain`, `cover`, `fill`, `none` (Group: Appearance) |
| Rounded corners | `config.rounded` | Yes/No | – | `false` | (Group: Appearance) |
| Link | `config.link` | Text/token | – | – | e.g. https://… (Group: Behavior, advanced) |

## Examples

### Example 1: Logo

```json
{ "type": "image", "config": { "src": "${app.LOGO_URL}" } }
```

### Example 2: Product image from the data, linked

```json
{ "type": "image", "config": { "sourceColumn": "bild_url", "fit": "cover", "rounded": true, "link": "/produkt?id=${params.id}" } }
```

## Related elements

- pdf-preview – PDF
- iframe – external page
