# Parallel (fan-out) (`parallel`)

> Runs several action branches concurrently and waits for all of them (join).

## Overview

Fan-out: each branch (`{ targetAppId, actionId, resultKey? }`) gets its own copy of the variables; after the join, the results are merged under the respective `resultKey`. `maxConcurrency` limits the number of simultaneous runs.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `branches` | `branches` | List | yes | – | Branches `{ targetAppId, actionId, resultKey? }` (1–20). |
| `maxConcurrency` | `maxConcurrency` | number | – | – | Max. simultaneous branches (up to 20). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Two systems at the same time

```json
{ "type": "parallel", "branches": [ { "targetAppId": 3, "actionId": 8, "resultKey": "a" }, { "targetAppId": 4, "actionId": 2, "resultKey": "b" } ] }
```

## Tips & pitfalls

- A failing branch makes the step fail (depending on `onError`).

## Related elements

- for_each – sequential
- invoke_action – single
