# Write (`write`)

> Runs an INSERT/UPDATE/DELETE; the affected row count ends up under `${vars.resultKey}`.

## Overview

The writing SQL step. Like `query` it is token-resolved and parameterized, but it runs on the run's transaction client — if a later error occurs, everything is rolled back (atomicity).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `query` | `query` | string | yes | – | INSERT/UPDATE/DELETE (token-resolved, parameterized). |
| `resultKey` | `resultKey` | string | – | – | Optional variable name for the affected row count. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Set status

```json
{ "type": "write", "query": "UPDATE rechnungen SET status = 'bezahlt' WHERE id = ${vars.id}" }
```

## Tips & pitfalls

- For the app's own data, prefer `upsert_record`/`delete_record` (record store) over raw SQL.
- The dry run does not execute `write`. A mistake in the SQL is therefore listed under “Problems” — there the database reads the statement without executing it (see `query`).

## Related elements

- query – read
- upsert_record – write to the record store
