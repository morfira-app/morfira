# Read records (`query_records`)

> Reads records from the app record store as an array under `${vars.resultKey}`.

## Overview

The reading counterpart to `upsert_record` — without a detour through a page data source. Optional exact filter `whereField = whereValue` (token-resolved) and `limit`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `collection` | `collection` | string | yes | – | Table in the record store. |
| `resultKey` | `resultKey` | string | yes | – | Variable name for the row array. |
| `whereField` | `whereField` | string | – | – | Optional filter field. |
| `whereValue` | `whereValue` | string | – | – | Filter value (token-resolved). |
| `limit` | `limit` | number | – | – | Maximum row count. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Active contacts

```json
{ "type": "query_records", "collection": "kontakte", "whereField": "status", "whereValue": "aktiv", "resultKey": "aktive" }
```

## Related elements

- query – free SQL
- transform – reshape the result
