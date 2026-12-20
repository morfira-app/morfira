# Save record (`upsert_record`)

> Creates a record in the app record store or updates it (patch merge).

## Overview

The recommended way to write to the app's own data. Without `recordKey`, a new record (UUID) is created; with `recordKey`, the existing one is updated by merge. `data` is a field→value map (string values are token-resolved); alternatively `dataJson` (token-resolved JSON string; a value in quotation marks stays a string, a token in a free position is taken over only as a complete JSON value — so a value cannot set any further fields).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `collection` | `collection` | string | yes | – | Target table in the record store. |
| `recordKey` | `recordKey` | string | – | – | Natural key; empty ⇒ new record. |
| `data` | `data` | Object | – | – | Field→value (string/number/boolean/null); strings are token-resolved. |
| `dataJson` | `dataJson` | string | – | – | Alternative to `data`: token-resolved JSON string. |
| `resultKey` | `resultKey` | string | – | – | Stores the (generated) key here. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Create/update contact

```json
{
  "type": "upsert_record",
  "collection": "kontakte",
  "recordKey": "${vars.email}",
  "data": { "name": "${vars.name}", "email": "${vars.email}" }
}
```

## Related elements

- delete_record – delete
- query_records – read
- import_file – bulk import
