# Render report (`render_report`)

> Renders a report template of the app to a PDF download artifact.

## Overview

Uses a template designed in the report editor (`reportId`). The template's data sources are resolved at render time; action variables are available as `${vars.*}`.

The font (Liberation Sans, all four styles) is embedded: this makes the report suitable as the readable part of a **ZUGFeRD invoice** — `e_invoice` with `format: "zugferd"` and `pdf: { "source": "artifact" }` directly after it turns it into a PDF/A-3 with embedded XML.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `reportId` | `reportId` | number | yes | – | ID of the report template. |
| `filename` | `filename` | string | – | `report.pdf` | File name of the PDF. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Generate an invoice

```json
{ "type": "render_report", "reportId": 12, "filename": "rechnung-${vars.nr}.pdf" }
```

## Related elements

- save_resource – store the PDF permanently
- send_email – send the PDF
- e_invoice – turn the report into a ZUGFeRD invoice
- pdf_export – simple table
