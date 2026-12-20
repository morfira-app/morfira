# Delete record (`delete_record`)

> Removes a record from the app record store.

## Overview

Deletes the record with the token-resolved `recordKey` from the `collection`. The count (0/1) can be stored under `resultKey`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `collection` | `collection` | string | yes | – | Table in the record store. |
| `recordKey` | `recordKey` | string | yes | – | Key of the record to delete (token-resolved). |
| `resultKey` | `resultKey` | string | – | – | Number of deleted rows (0/1). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Delete contact

```json
{ "type": "delete_record", "collection": "kontakte", "recordKey": "${params.key}" }
```

## Related elements

- upsert_record – write
- query_records – read
