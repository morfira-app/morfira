# Notify (`notify`)

> Persists a notification under a target app and pushes it via SSE.

## Overview

Because workflows are cross-app, the `targetAppId` (under which the notification appears) is explicit. `recipient` addresses one user, otherwise the default.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App under which the notification appears. |
| `recipient` | `recipient` | string | – | – | Recipient (token-resolved). |
| `level` | `level` | Dropdown | – | `info` | `info` · `success` · `warning` · `error`. |
| `title` | `title` | string | yes | – | Title. |
| `body` | `body` | string | – | – | Optional text. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Inform the team

```json
{ "type": "notify", "targetAppId": 3, "level": "success", "title": "Workflow finished" }
```

## Related elements

- send_email – email
- emit_event – follow-up logic
