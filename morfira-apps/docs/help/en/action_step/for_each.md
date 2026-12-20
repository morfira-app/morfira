# For each row (`for_each`)

> Iterates over `${vars.sourceKey}` and runs a sub-action inline for each row.

## Overview

Bulk processing: for each row, the record is available under `${vars.itemVar}`. All iterations share the transaction and the variable scope — bulk writes stay atomic.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the row array. |
| `actionId` | `actionId` | number | yes | – | Sub-action to run for each row. |
| `itemVar` | `itemVar` | string | – | `item` | Variable name of the current row. |
| `resultKey` | `resultKey` | string | – | – | Collected result of all iterations. |
| `onItemError` | `onItemError` | string | – | `abort` | `abort` fails the run · `collect` gathers the failed rows. |
| `errorKey` | `errorKey` | string | – | – | Target for the failed rows (`[{ item, error }]`); only with `collect`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Create all reminders

```json
{ "type": "for_each", "sourceKey": "offene", "actionId": 9, "itemVar": "posten" }
```

## Tips & pitfalls

- With `onItemError: 'collect'`, a single rejected row no longer fails the whole run — it ends up, with its message, under `errorKey`. To keep it, append an `upsert_record`: the error store you would otherwise build by hand.

## Related elements

- invoke_action – single call
- try – protect each row
