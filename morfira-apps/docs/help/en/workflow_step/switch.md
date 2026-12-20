# Branch (switch) (`switch`)

> Multi-way branching based on a token-resolved value (N named outputs).

## Overview

Branches based on `field`; each `case` (`{ value, handle }`) is an outgoing edge, otherwise `defaultHandle`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `field` | `field` | string | yes | – | Value to check (token-resolved). |
| `cases` | `cases` | List | yes | – | Cases `{ value, handle }` (at least 1). |
| `defaultHandle` | `defaultHandle` | string | – | `default` | Output when nothing matches. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: By priority

```json
{ "type": "switch", "field": "${vars.prio}", "cases": [ { "value": "hoch", "handle": "a" } ] }
```

## Related elements

- condition – yes/no
