# Aggregate (`aggregate`)

> Computes metrics over `${vars.sourceKey}` (optionally `groupBy`) → `${vars.resultKey}`.

## Overview

Like the action `aggregate`: aggregates (count/sum/avg/min/max/…) per group or overall.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Input array. |
| `resultKey` | `resultKey` | string | yes | – | Result. |
| `groupBy` | `groupBy` | string | – | – | Grouping field. |
| `operations` | `operations` | List | yes | – | Aggregates (at least 1). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Count per status

```json
{ "type": "aggregate", "sourceKey": "rows", "resultKey": "k", "groupBy": "status", "operations": [ { "op": "count" } ] }
```

## Related elements

- transform – reshape
