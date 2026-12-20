# AI: Summarize (`ai_summarize`)

> Summarizes all rows from `${vars.sourceKey}` into one text → `${vars.resultKey}`.

## Overview

Like the action step: `promptTemplate` controls the summary.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Row array. |
| `resultKey` | `resultKey` | string | yes | – | Text. |
| `promptTemplate` | `promptTemplate` | string | yes | – | Instruction. |
| `maxTokens` | `maxTokens` | number | – | – | Length limit (up to 4096). |
| `model` | `model` | string | – | – | Model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Daily report

```json
{ "type": "ai_summarize", "sourceKey": "events", "resultKey": "bericht", "promptTemplate": "Fasse als Stichpunkte zusammen." }
```

## Related elements

- ai_completion – single call
