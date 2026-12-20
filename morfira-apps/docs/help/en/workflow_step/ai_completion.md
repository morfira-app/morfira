# AI response (`ai_completion`)

> A single LLM call; the response lands in `${vars.resultKey}`.

## Overview

Generates text from `prompt` (+ optional `systemPrompt`). `temperature` (0–1) and `maxTokens` control the output.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `prompt` | `prompt` | string | yes | – | Prompt (token-resolved). |
| `systemPrompt` | `systemPrompt` | string | – | – | System instruction. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the response. |
| `maxTokens` | `maxTokens` | number | – | – | Length limit (up to 8000). |
| `temperature` | `temperature` | number | – | – | Creativity 0–1. |
| `model` | `model` | string | – | – | Model; empty ⇒ default model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Summary

```json
{ "type": "ai_completion", "prompt": "Fasse zusammen: ${vars.text}", "resultKey": "kurz" }
```

## Related elements

- ai_condition – decision
- ai_summarize – over rows
