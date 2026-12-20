# For each row (`for_each`)

> Runs a target action for each row of `${vars.sourceKey}` (sequentially).

## Overview

Bulk processing in a workflow: for each row, the record is available under `itemVar`. Unlike the action `for_each`, each iteration gets its own transaction.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the row array. |
| `targetAppId` | `targetAppId` | number | yes | – | App of the target action. |
| `actionId` | `actionId` | number | yes | – | Action to run for each row. |
| `itemVar` | `itemVar` | string | – | `item` | Variable name of the current row. |
| `resultKey` | `resultKey` | string | – | – | Collected result. |
| `onItemError` | `onItemError` | string | – | `abort` | `abort` fails the run · `collect` gathers the failed rows. |
| `errorKey` | `errorKey` | string | – | – | Target for the failed rows (`[{ item, error }]`); only with `collect`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Per customer

```json
{ "type": "for_each", "sourceKey": "kunden", "targetAppId": 3, "actionId": 8, "itemVar": "kunde" }
```

## Tips & pitfalls

- With `onItemError: 'collect'`, a single rejected row no longer fails the whole run — it ends up, with its message, under `errorKey`. To keep it, append an `upsert_record`: the error store you would otherwise build by hand.

## Related elements

- parallel – concurrent
- invoke_action – once
