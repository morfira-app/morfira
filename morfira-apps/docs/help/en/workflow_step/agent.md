# Agent (`agent`)

> An agent of Core works on a task — with its tools, sub-agents, and approvals; the step then branches on whether anything is waiting for approval.

## Overview

Starts an **agent from Morfira Core** (created under _AI & knowledge › Agents_ or in the agent workspace of an app) and gives it the task from `question`. The agent works with everything it brings along: tools, entire MCP servers, sub-agents, knowledge. Whatever it wants to do **externally**, it requests as an approval — it appears in _Oversight_ for the person who is responsible for the agent.

The step stores under `resultKey`:

| Field       | Content                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `answer`    | the answer as text                                                                                  |
| `data`      | the answer as an **object**, if the agent has an output schema and the answer matches it — otherwise `null` |
| `runId`     | the ID of the run in Core (agent runs)                                                              |
| `approvals` | the IDs of the approvals the run requested                                                          |
| `agentPath` | which agents were involved                                                                          |
| `toolCalls` | how many tool calls there were                                                                      |

**Two outputs:** `done` (✓) — finished, nothing is waiting; `pending` (⏳) — the agent has requested at least one approval. If the run fails or is canceled, the step fails (`onError`, or a `try` around it).

The run happens **on behalf of** whoever owns the workflow: it appears in Core's record as “started by”, and it counts against the AI quota (type “Core agent”).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `agent` | `agent` | string | yes | – | Name of the agent in Core. |
| `question` | `question` | string | yes | – | The task (token-resolved). |
| `resultKey` | `resultKey` | string | yes | – | Variable for the result. |
| `variables` | `variables` | object | – | – | Variables of the agent (values token-resolved). **Approved ones only:** Core rejects whatever the agent fixes itself, and the step fails. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Dunning draft per open invoice

```json
{
  "type": "agent",
  "agent": "mahnwesen",
  "question": "Prüfe Rechnung ${vars.rechnung.nr} von ${vars.rechnung.kunde} und entwirf eine Mahnung.",
  "variables": { "ton": "freundlich" },
  "resultKey": "mahnung"
}
```

If the agent `mahnwesen` has an output schema with `betreff` and `text`, the draft is in `${vars.mahnung.data.betreff}`. If it wants to send the reminder, the sending waits as an approval — the step then goes via `pending`, where, for example, a `notify` step reminds the person responsible.

## Related elements

- ai_completion – a single model response without tools
- council – several roles deliberate, without tools
- approval – an approval within the workflow itself
