# Send event (`emit_event`)

> Emits a domain event on the workflow bus (explicit chaining).

## Overview

Triggers other workflows that listen for the event pattern. **With `broadcast`**, the event also reaches the open pages of all users with access to the target app (SSE, RBAC-scoped) — where it can be consumed through UI rules with the trigger “Custom event”. Because workflows span apps, the target app must be given explicitly with `broadcast` (`targetAppId`); without it, delivery to pages is skipped.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `eventName` | `eventName` | string | yes | – | Event name. |
| `payload` | `payload` | Object | – | – | Payload (JSON). |
| `broadcast` | `broadcast` | boolean | – | `false` | Additionally send to open pages of the target app via SSE. |
| `targetAppId` | `targetAppId` | number | – | – | App whose authorized users receive the event — required with `broadcast`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Trigger a follow-up

```json
{ "type": "emit_event", "eventName": "freigabe:erteilt", "payload": { "id": "${vars.id}" } }
```

### Example 2: Refresh the open pages of an app

```json
{ "type": "emit_event", "eventName": "freigabe:erteilt", "payload": { "id": "${vars.id}" }, "broadcast": true, "targetAppId": 3 }
```

## Related elements

- invoke_workflow – direct call
