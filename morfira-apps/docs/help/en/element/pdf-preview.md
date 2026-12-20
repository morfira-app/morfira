# PDF preview (`pdf-preview`)

> Renders a report template live as a PDF on the page.

## Overview

Generates the PDF of the report template `reportId` on the server and shows it embedded; with `autoLoad` (default) anew on every opening and on a parameter change. `showDownload` offers the download.

## Requirements & limits

- `reportId` is required and must point to an **active** report template of the app (Admin → Reports).
- The template receives the current page parameters — reports with a `${vars.…}` reference need corresponding values.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Report template | `config.reportId` | Number | – | – | ID of an active application_report (Admin → Reports). Required. (Group: Data, core field) |
| Height | `config.height` | Text | – | `600px` | e.g. 600px (Group: Appearance) |
| Maximum height | `config.maxHeight` | Text | – | – | (Group: Appearance, advanced) |
| Load automatically | `config.autoLoad` | Yes/No | – | `true` | Generate the PDF on open and when parameters change (debounced). (Group: Behavior, core field) |
| Show download button | `config.showDownload` | Yes/No | – | `true` | (Group: Output) |
| File name on download | `config.downloadFilename` | Text | – | – | e.g. document.pdf only if `showDownload` = `true` (Group: Output, advanced) |
| Download button label | `config.downloadLabel` | Text/token | – | – | only if `showDownload` = `true` (Group: Output, advanced) |

## Examples

### Example 1: Report preview with download

```json
{ "type": "pdf-preview", "config": { "reportId": 12, "downloadFilename": "rechnung-${params.nummer}.pdf" } }
```

## Related elements

- image – image
- iframe – external page
- render_report (action) – generate a PDF
