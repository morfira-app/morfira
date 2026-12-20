# AI vision extract (scan) (`ai_vision_extract`)

> Extracts structured fields directly from a (scanned) document using the vision model.

## Overview

Like `ocr_extract`, but the vision model directly returns the fields described in `schema` (also from pure scan PDFs). `prompt` gives an optional additional instruction.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `resourceId` | `resourceId` | string | – | – | Resource ID (alternative to `sourceKey`). |
| `sourceKey` | `sourceKey` | string | – | – | Variable with base64 bytes. |
| `mimeType` | `mimeType` | string | – | – | MIME type for `sourceKey`. |
| `schema` | `schema` | Object<string> | yes | – | Field name → type hint. |
| `prompt` | `prompt` | string | – | – | Optional additional instruction. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the fields. |
| `model` | `model` | string | – | – | Vision model; empty ⇒ default model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Invoice data from a scan

```json
{ "type": "ai_vision_extract", "resourceId": "${vars.belegId}", "schema": { "rechnungsnummer": "string", "betrag": "number" }, "resultKey": "felder" }
```

## Related elements

- e_invoice_read – first: if it is an e-invoice, it is read instead of guessed
- ocr_extract – text only
- ai_extract – from existing text
- upsert_record – save fields
