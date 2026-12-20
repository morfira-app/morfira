# AI generate text (`ai_generate`)

> Free LLM text generation; the response lands as text under `${vars.resultKey}`.

## Overview

Generates text from `prompt` (+ optional `systemPrompt`), both token-resolved. `temperature` (0–2) controls creativity.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `prompt` | `prompt` | string | yes | – | User prompt (token-resolved). |
| `systemPrompt` | `systemPrompt` | string | – | – | Optional system instruction. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the generated text. |
| `maxTokens` | `maxTokens` | number | – | – | Length limit (up to 4096). |
| `temperature` | `temperature` | number | – | – | Creativity 0–2. |
| `model` | `model` | string | – | – | Model; empty ⇒ default model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Draft reply

```json
{ "type": "ai_generate", "prompt": "Schreibe eine freundliche Antwort auf: ${vars.frage}", "resultKey": "antwort" }
```

## Related elements

- ai_summarize – over rows
- notify/send_email – deliver the result
