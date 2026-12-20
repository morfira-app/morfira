# Log (`log`)

> Writes a token-resolved message to the step log (diagnostics).

## Overview

Pure diagnostic helper; `level` = `info`/`warn`/`error`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `message` | `message` | string | yes | – | Message (token-resolved). |
| `level` | `level` | Dropdown | – | `info` | `info` · `warn` · `error`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Marker

```json
{ "type": "log", "message": "Step 3 reached" }
```

## Related elements

- notify – make it visible
