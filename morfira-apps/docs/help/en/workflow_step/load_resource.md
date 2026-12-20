# Load file (`load_resource`)

> Stores `{ base64, mimeType, filename }` of a resource of a (target) app under `${vars.resultKey}`.

## Overview

Cross-app variant: loads the bytes of an `application_resource` of `targetAppId` — a preliminary step for OCR/vision.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App of the resource. |
| `resourceId` | `resourceId` | string | yes | – | Resource ID (token-resolved). |
| `resultKey` | `resultKey` | string | yes | – | Variable for the bytes. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Load a receipt

```json
{ "type": "load_resource", "targetAppId": 3, "resourceId": "${vars.id}", "resultKey": "beleg" }
```

## Related elements

- ocr_extract – text
- ai_vision_extract – fields
