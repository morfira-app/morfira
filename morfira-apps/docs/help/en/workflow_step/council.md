# AI council (`council`)

> Several AI roles deliberate on the same question; the step branches on their agreement (consensus/dissent).

## Overview

Calls a **council setup** in Morfira Core (there `mode: council`) and stores its complete result under `resultKey`: `synthesis`, `byMember` (answer per role), `consensus`, `agreements`, `disagreements`, `failed`, `budget`. The step has **two outputs**: `consensus` at or above the threshold, `dissent` below it. If the council could not assign any positions (`consensus: null`), it goes via `dissent` — when in doubt, a human decides, which is why an `approval` step usually hangs there.

Two things to consider before use. **Runtime:** A council of five roles over three rounds makes fifteen model calls — what took seconds as `ai_completion` takes minutes here. **Cost:** It multiplies to the same extent. If you only want a better answer and do not need the structure, simply choose the council setup as the model in `ai_completion`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `question` | `question` | string | yes | – | The question to the panel (token-resolved). |
| `model` | `model` | string | yes | – | The council setup from Core (selection field “Model”). |
| `resultKey` | `resultKey` | string | yes | – | Variable for the complete result. |
| `systemPrompt` | `systemPrompt` | string | – | – | Additional instruction to all roles. |
| `consensusThreshold` | `consensusThreshold` | number | – | `0.7` | Level of agreement (0–1) from which the consensus output is taken. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Ask a human when there is disagreement

```json
{ "type": "council", "model": "@core/produktentscheidung",
  "question": "Sollen wir ${vars.vorhaben} umsetzen?",
  "resultKey": "rat", "consensusThreshold": 0.7 }
```
The `consensus` output continues the flow, the `dissent` output leads to an `approval` step. Afterward, the synthesis is in `${vars.rat.synthesis}`, and the vote of one role in `${vars.rat.byMember.skeptiker}`.

## Related elements

- ai_completion – a single voice (a council setup can be chosen there as the model)
- approval – the usual follow-up on the dissent output
- ai_condition – yes/no instead of deliberation
