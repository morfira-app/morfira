# AI vision extract (scan) (`ai_vision_extract`)

> Extracts structured fields directly from a (scanned) document of a (target) app.

## Overview

A vision model returns the fields described in `schema` (also from scanned PDFs). `prompt` as an optional additional instruction.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App context. |
| `resourceId` | `resourceId` | string | – | – | Resource ID. |
| `sourceKey` | `sourceKey` | string | – | – | base64 bytes (alternative). |
| `mimeType` | `mimeType` | string | – | – | MIME type for `sourceKey`. |
| `schema` | `schema` | Object<string> | yes | – | Field → type hint. |
| `prompt` | `prompt` | string | – | – | Optional additional instruction. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the fields. |
| `model` | `model` | string | – | – | Vision model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Read an invoice

```json
{ "type": "ai_vision_extract", "targetAppId": 3, "resourceId": "${vars.id}", "schema": { "betrag": "number" }, "resultKey": "felder" }
```

## Related elements

- e_invoice_read – first: if it is an e-invoice, it is read instead of guessed
- ocr_extract – text only
- upsert_record – save
