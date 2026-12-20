# Notify (`notify`)

> Persists a notification and pushes it via SSE after commit.

## Overview

Informs a user in the app (bell + real-time push). The default recipient is the triggering user; `recipient` (token-resolved) addresses others.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `level` | `level` | Dropdown | – | `info` | `info` · `success` · `warning` · `error`. |
| `title` | `title` | string | yes | – | Title of the notification. |
| `body` | `body` | string | – | – | Optional text. |
| `recipient` | `recipient` | string | – | `${user.USERNAME}` | Recipient (token-resolved). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Report success

```json
{ "type": "notify", "level": "success", "title": "Invoice saved" }
```

## Related elements

- send_email – email instead of in-app
- emit_event – follow-up logic
