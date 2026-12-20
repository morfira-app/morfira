# Invoke action (`invoke_action`)

> Runs a sub-action once, inline; its variables end up under `${vars.resultKey}`.

## Overview

Composition on top of the engine: the target action (of the same app) runs **inline** on the same transaction client and variable context — no second run, atomicity is preserved. Cycles are detected and aborted.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `actionId` | `actionId` | number | yes | – | ID of the sub-action (same app). |
| `resultKey` | `resultKey` | string | – | – | Store the sub-action's variables here. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Shared check action

```json
{ "type": "invoke_action", "actionId": 7, "resultKey": "pruefung" }
```

## Related elements

- for_each – invoke per row
- try – catch errors
- macro – manifest macro
