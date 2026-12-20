# AI summarize (`ai_summarize`)

> Summarizes all rows from `${vars.sourceKey}` into one text → `${vars.resultKey}`.

## Overview

Condenses a row array into running text based on the `promptTemplate`. `maxTokens` limits the length.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the row array. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the text. |
| `promptTemplate` | `promptTemplate` | string | yes | – | Instruction to the model (token-resolved). |
| `maxTokens` | `maxTokens` | number | – | – | Length limit (up to 4096). |
| `model` | `model` | string | – | – | Model; empty ⇒ default model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Weekly report

```json
{ "type": "ai_summarize", "sourceKey": "events", "resultKey": "bericht", "promptTemplate": "Fasse die Ereignisse als Bullet-Liste zusammen." }
```

## Related elements

- ai_generate – free generation
- aggregate – condense numerically
