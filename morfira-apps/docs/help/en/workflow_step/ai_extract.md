# AI: Extract (`ai_extract`)

> Pulls structured fields from free text per row → `${vars.resultKey}`.

## Overview

Like the action step: `schema` (field→type) per `textColumn`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Row array. |
| `resultKey` | `resultKey` | string | yes | – | Result. |
| `textColumn` | `textColumn` | string | yes | – | Text column. |
| `schema` | `schema` | Object<string> | yes | – | Field → type hint. |
| `model` | `model` | string | – | – | Model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Pull out data

```json
{ "type": "ai_extract", "sourceKey": "rows", "resultKey": "out", "textColumn": "text", "schema": { "datum": "date" } }
```

## Related elements

- ai_classify – category
- ai_vision_extract – from scans
