# File upload (`file-upload`)

> Uploads a file and makes it available as a resource/value for actions.

## Overview

Accepts a file (size limit via `maxSizeMb`, types via `accept`). `storage` decides the published value: `"server"` stores the file permanently as an app resource (`${page.elements.<ref>.value}` = resource URL, `…meta.id` = resource ID); `"inline"` (default) keeps it only in the browser (`value` = file name, Base64 under `…meta.dataUrl`).

## Requirements & limits

- For permanent attachments and the OCR/vision chain, use `storage: "server"` — only then does a resource exist.
- Further processing is done by an action (`import_file`/`load_resource`/`ocr_extract`) — the element itself processes nothing.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | (Group: Content) |
| Help text | `config.helpText` | Text/token | – | – | (Group: Content, advanced) |
| Accepted types | `config.accept` | Text | – | – | e.g. .csv,image/* (Group: Behavior) |
| Max. size (MB) | `config.maxSizeMb` | Number | – | `5` | (Group: Behavior) |
| Storage location | `config.storage` | Selection | – | `inline` | Server: the file is stored permanently, the value is the resource URL (for attachments to records). Options: `inline`, `server` (Group: Output) |

## Examples

### Example 1: Upload a receipt (permanent)

```json
{ "type": "file-upload", "config": { "label": "Receipt", "storage": "server", "accept": ".pdf,image/*", "maxSizeMb": 10 } }
```

## Related elements

- record-form – form with file
- image – image display
