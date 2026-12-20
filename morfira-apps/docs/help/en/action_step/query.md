# Query (`query`)

> Runs a parameterized SELECT; the rows end up under `${vars.resultKey}`.

## Overview

Reads data into the run. The `query` is read-only and token-resolved (placeholders are inserted as bound parameters, not string-concatenated). Without `connectorId` it runs on the platform DB, otherwise through an external data source (connector).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `query` | `query` | string | yes | – | SELECT SQL (read-only, token-resolved → bound parameters). |
| `resultKey` | `resultKey` | string | yes | – | Variable name under which the row array is stored. |
| `connectorId` | `connectorId` | number | – | – | External data source; empty ⇒ local pool. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Read open items

```json
{ "type": "query", "query": "SELECT * FROM rechnungen WHERE status = ${vars.status}", "resultKey": "offene" }
```

## Tips & pitfalls

- SELECT only — for write access use `write` or `upsert_record`.
- Never insert values into the SQL string; always use `${…}` tokens (injection-safe).

## Related elements

- write – writing SQL
- query_records – read the app record store
- transform – reshape the result
