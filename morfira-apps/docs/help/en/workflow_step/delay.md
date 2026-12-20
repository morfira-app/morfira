# Wait (`delay`)

> Pauses the run for a number of milliseconds (up to 300 s).

## Overview

Waits, and can be aborted. At most 300,000 ms (5 minutes) — longer than the action `delay`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `ms` | `ms` | number | yes | – | Wait time in ms (0–300000). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Wait 30 s

```json
{ "type": "delay", "ms": 30000 }
```

## Related elements

- approval – wait for a human
