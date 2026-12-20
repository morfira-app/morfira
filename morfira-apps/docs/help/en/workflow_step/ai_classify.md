# AI: Classify (`ai_classify`)

> Assigns a category to each row from `${vars.sourceKey}` → `${vars.resultKey}`.

## Overview

Like the action step: text from `textColumn`, category from `categories` into `resultColumn`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Row array. |
| `resultKey` | `resultKey` | string | yes | – | Result. |
| `textColumn` | `textColumn` | string | yes | – | Text column. |
| `categories` | `categories` | string[] | yes | – | Allowed categories. |
| `resultColumn` | `resultColumn` | string | – | `category` | Target column. |
| `model` | `model` | string | – | – | Model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Sort incoming items

```json
{ "type": "ai_classify", "sourceKey": "rows", "resultKey": "out", "textColumn": "text", "categories": ["A", "B"] }
```

## Related elements

- ai_extract – fields
- ai_summarize – condense
