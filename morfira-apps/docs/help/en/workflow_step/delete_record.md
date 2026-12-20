# Delete record (`delete_record`)

> Removes a record from the record store of a (target) app.

## Overview

Deletes the record with `recordKey` from `collection` of `targetAppId`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | Target app. |
| `collection` | `collection` | string | yes | – | Table. |
| `recordKey` | `recordKey` | string | yes | – | Key to delete. |
| `resultKey` | `resultKey` | string | – | – | Number of deleted rows. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Clean up

```json
{ "type": "delete_record", "targetAppId": 3, "collection": "temp", "recordKey": "${vars.id}" }
```

## Related elements

- upsert_record – write
