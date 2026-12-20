# OCR text (scan) (`ocr_extract`)

> Extracts plain text from a document of a (target) app (OCR / PDF text layer).

## Overview

The source is `resourceId` (in `targetAppId`) **or** `sourceKey` (base64) + `mimeType`. `languages` sets the OCR languages.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App context. |
| `resourceId` | `resourceId` | string | – | – | Resource ID. |
| `sourceKey` | `sourceKey` | string | – | – | base64 bytes (alternative). |
| `mimeType` | `mimeType` | string | – | – | MIME type for `sourceKey`. |
| `languages` | `languages` | string[] | – | – | OCR languages. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the text. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Read a scan

```json
{ "type": "ocr_extract", "targetAppId": 3, "resourceId": "${vars.id}", "resultKey": "text" }
```

## Related elements

- e_invoice_read – first: if it is an e-invoice, it is read instead of guessed
- ai_vision_extract – fields
- load_resource – bytes
