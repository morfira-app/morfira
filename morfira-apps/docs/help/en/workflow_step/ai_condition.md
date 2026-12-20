# AI decision (`ai_condition`)

> An LLM makes a yes/no decision and branches via true/false.

## Overview

Puts a `question` to the model; depending on the answer, the graph follows the true or false edge. The result can be kept under `resultKey`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `question` | `question` | string | yes | – | Yes/no question (token-resolved). |
| `systemPrompt` | `systemPrompt` | string | – | – | System instruction. |
| `resultKey` | `resultKey` | string | – | – | Store the decision here. |
| `model` | `model` | string | – | – | Model; empty ⇒ default model. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Complaint?

```json
{ "type": "ai_condition", "question": "Ist ${vars.text} eine Beschwerde?" }
```

## Related elements

- condition – rule-based
- ai_classify – several categories
