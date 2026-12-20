# Stop (`stop`)

> Ends the run at this point (terminal marker).

## Overview

Terminates the workflow in a controlled way; optional closing text in `message`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `message` | `message` | string | – | – | Optional closing text. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Abort on error

```json
{ "type": "stop", "message": "Canceled: no data" }
```

## Related elements

- condition – check before the stop
