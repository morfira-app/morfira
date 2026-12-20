# Send event (`emit_event`)

> Collects an event that is played onto the event bus after a successful run.

## Overview

Triggers follow-up logic (e.g., a workflow that listens for the event, or UI rules with the trigger “Custom event”). The event is fired only after the action's successful commit. Without `broadcast` it reaches only the triggering user's page (response replay); **with `broadcast`** it is delivered via SSE to the open pages of **all** users with access to the app — including the trigger (instead of the replay, never twice).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `eventName` | `eventName` | string | yes | – | Name of the event (e.g., `rechnung:erstellt`). |
| `payload` | `payload` | Object | – | – | Arbitrary payload (JSON). |
| `broadcast` | `broadcast` | boolean | – | `false` | Delivery via SSE to all connected users with app access (RBAC-scoped) instead of only the trigger. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Trigger a follow-up workflow

```json
{ "type": "emit_event", "eventName": "rechnung:erstellt", "payload": { "id": "${vars.id}" } }
```

### Example 2: Update all open dashboards

Every authorized viewer receives the event; a UI rule with the trigger “Custom event” (`bestellung:freigegeben`) then reloads, for example, the table:

```json
{ "type": "emit_event", "eventName": "bestellung:freigegeben", "payload": { "id": "${vars.id}" }, "broadcast": true }
```

## Related elements

- notify – notification to users
- invoke_action – direct chaining
