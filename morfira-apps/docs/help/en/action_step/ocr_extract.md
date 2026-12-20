# OCR text (scan) (`ocr_extract`)

> Extracts plain text from a document (images via OCR, digital PDFs via the text layer).

## Overview

The source of the bytes is `resourceId` **or** `sourceKey` (base64) + `mimeType`. Images are recognized with Tesseract, digital PDFs are read via their text layer. `languages` sets the OCR languages. A **pure scan PDF** without a text layer is rasterized locally and recognized page by page with Tesseract; `blankThreshold` filters out blank pages.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `resourceId` | `resourceId` | string | – | – | Resource ID (alternative to `sourceKey`). |
| `sourceKey` | `sourceKey` | string | – | – | Variable with base64 bytes (needs `mimeType`). |
| `mimeType` | `mimeType` | string | – | – | MIME type for `sourceKey`. |
| `languages` | `languages` | string[] | – | `deu, eng` | OCR languages (Tesseract). |
| `blankThreshold` | `blankThreshold` | number | – | `0.985` | Share of light pixels above which a rasterized scan page is skipped as blank. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the recognized text. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Read a receipt

```json
{ "type": "ocr_extract", "resourceId": "${vars.belegId}", "languages": ["deu"], "resultKey": "text" }
```

## Related elements

- e_invoice_read – first: if it is an e-invoice, it is read instead of guessed
- load_resource – load bytes
- ai_vision_extract – structured fields
- ai_extract – fields from text
