# Load file (`load_resource`)

> Stores `{ base64, mimeType, filename }` of an app resource under `${vars.resultKey}`.

## Overview

Loads the bytes of an `application_resource` (e.g. an uploaded scanned document) into the run — a preliminary stage for `ocr_extract`/`ai_vision_extract` or an upload.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `resourceId` | `resourceId` | string | yes | – | Token-resolved resource ID. |
| `resultKey` | `resultKey` | string | yes | – | Variable for `{ base64, mimeType, filename }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Load a scan

```json
{ "type": "load_resource", "resourceId": "${vars.belegId}", "resultKey": "beleg" }
```

## Related elements

- ocr_extract – extract text
- ai_vision_extract – extract fields
