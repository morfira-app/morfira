# Agent (`agent`)

> An agent of Core handles a task; its result — text, structured data, pending approvals — then lies in a variable.

## Overview

Starts an **agent from Morfira Core** with the task from `question` — for example behind a button on a page. The agent works with its tools, sub-agents and its knowledge; what it wants to do **outward**, it requests as an approval, which appears in the _Oversight_ of its responsible person.

The result is under `${vars.<resultKey>}`: `answer` (text), `data` (object, if the agent has an output schema), `runId`, `approvals` (requested approvals), `agentPath`, `toolCalls`. Unlike the workflow step, the action does not branch — whether something is pending is told by `approvals` (empty = no); a condition afterward can check it.

The run happens **on behalf of** whoever triggers the action, is recorded in Core's audit trail and counts against the AI quota. In the test run, the agent is not started.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `agent` | `agent` | string | yes | – | Name of the agent in Core. |
| `question` | `question` | string | yes | – | The task (token-resolved). |
| `resultKey` | `resultKey` | string | yes | – | Variable for the result. |
| `variables` | `variables` | object | – | – | Variables of the agent (values token-resolved) — only approved ones, otherwise the step fails. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Draft a quote from the record

```json
{
  "type": "agent",
  "agent": "angebot",
  "question": "Entwirf ein Angebot für ${record.kunde}: ${record.leistung}.",
  "resultKey": "entwurf"
}
```

A following `upsert_record` writes `${vars.entwurf.data.text}` into the field “Angebotstext”.

## Related elements

- ai_generate – a model response without tools
- invoke_action – call another action
