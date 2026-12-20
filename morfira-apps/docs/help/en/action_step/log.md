# Log (`log`)

> Writes a token-resolved diagnostic line to the server log (no DB effect).

## Overview

Pure debug/audit helper. `level` controls the log level (`info`/`warn`/`error`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `level` | `level` | Dropdown | – | `info` | `info` · `warn` · `error`. |
| `message` | `message` | string | yes | – | Log text (token-resolved). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Log an interim state

```json
{ "type": "log", "message": "Processing ${vars.anzahl} rows" }
```

## Related elements

- notify – visible message
