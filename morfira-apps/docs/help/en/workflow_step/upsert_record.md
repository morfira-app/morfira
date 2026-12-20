# Write record (`upsert_record`)

> Writes a record to the record store of a (target) app (patch merge).

## Overview

Cross-app write. Without `recordKey`, a new record; otherwise a merge. `data` is a field→value map (string/number/boolean/null).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | Target app. |
| `collection` | `collection` | string | yes | – | Table. |
| `recordKey` | `recordKey` | string | – | – | Key; empty ⇒ new. |
| `data` | `data` | Object | yes | – | Field→value (strings token-resolved). |
| `resultKey` | `resultKey` | string | – | – | Generated key. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Update the status

```json
{ "type": "upsert_record", "targetAppId": 3, "collection": "vorgaenge", "recordKey": "${vars.id}", "data": { "status": "freigegeben" } }
```

## Related elements

- delete_record – delete
- query – read
