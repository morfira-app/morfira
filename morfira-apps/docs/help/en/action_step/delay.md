# Wait (`delay`)

> Waits (cancelable) for a number of milliseconds.

## Overview

Pauses the run. At most 60,000 ms (60 s) in one action.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `ms` | `ms` | number | yes | – | Wait time in milliseconds (0–60000). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Wait 2 seconds

```json
{ "type": "delay", "ms": 2000 }
```

## Related elements

- Workflow `delay` – longer waits (up to 300 s)
