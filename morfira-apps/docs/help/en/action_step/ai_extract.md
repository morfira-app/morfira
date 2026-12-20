# AI extract (`ai_extract`)

> Pulls structured fields from free text per row → `${vars.resultKey}`.

## Overview

Reads `textColumn` and extracts the fields described in `schema` (field name → type hint) per row.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the row array. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the result. |
| `textColumn` | `textColumn` | string | yes | – | Column with the free text. |
| `schema` | `schema` | Object<string> | yes | – | Field name → type hint (e.g. `{ betrag: "number" }`). |
| `model` | `model` | string | – | – | Model; empty ⇒ default model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Pull amounts from emails

```json
{ "type": "ai_extract", "sourceKey": "mails", "resultKey": "out", "textColumn": "body", "schema": { "betrag": "number", "faellig_am": "date" } }
```

## Related elements

- ai_classify – categorize
- ai_vision_extract – from scans
