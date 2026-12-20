# Render report (`render_report`)

> Renders a report template of a (target) app to a PDF under `${vars.resultKey}`.

## Overview

Workflows have no download channel — the PDF (filename/base64/mimeType) ends up as a variable: `send_email` attaches it (`source: "var"`), `save_resource` stores it permanently, `http_request` uploads it, `e_invoice` turns it into a ZUGFeRD invoice (`pdf: { "source": "var", "sourceKey": … }`; the font is embedded).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App of the report template. |
| `reportId` | `reportId` | number | yes | – | ID of the template. |
| `filename` | `filename` | string | – | `report.pdf` | File name. |
| `resultKey` | `resultKey` | string | – | – | Store the PDF artifact here. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Report for sending

```json
{ "type": "render_report", "targetAppId": 3, "reportId": 12, "resultKey": "pdf" }
```

## Related elements

- send_email – send it
- save_resource – store it
- http_request – upload it
- e_invoice – turn it into a ZUGFeRD invoice
