# Run workflow (`invoke_workflow`)

> Starts another workflow and waits for it to finish.

## Overview

Composition across workflows. Its result vars optionally land under `resultKey`. A cycle guard aborts self and circular calls.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `workflowId` | `workflowId` | number | yes | – | ID of the workflow to start. |
| `resultKey` | `resultKey` | string | – | – | Store the result vars here. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Sub-workflow

```json
{ "type": "invoke_workflow", "workflowId": 5, "resultKey": "teil" }
```

## Related elements

- invoke_action – a single action
