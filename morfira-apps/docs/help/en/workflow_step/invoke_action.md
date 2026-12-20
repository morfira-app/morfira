# Run action (`invoke_action`)

> Runs an action of a (target) app; its result vars optionally under `${vars.resultKey}`.

## Overview

The bridge from the workflow to the action engine. `targetAppId` + `actionId` name the action to run (cross-app is possible). The action runs in its own transaction.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App whose action is run. |
| `actionId` | `actionId` | number | yes | – | ID of the action. |
| `resultKey` | `resultKey` | string | – | – | Store the action's result vars here. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Create an invoice

```json
{ "type": "invoke_action", "targetAppId": 3, "actionId": 12, "resultKey": "rechnung" }
```

## Related elements

- invoke_workflow – start another workflow
- for_each – per row
- parallel – several in parallel
