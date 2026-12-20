# Query (`query`)

> SELECT against a (target) app; rows → `${vars.resultKey}`.

## Overview

Reads data into the workflow. Without `connectorId`, read-only on the local pool; otherwise through the external connector of the target app.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App context of the query. |
| `query` | `query` | string | yes | – | SELECT SQL (token-resolved, parameterized). |
| `resultKey` | `resultKey` | string | yes | – | Variable for the row array. |
| `connectorId` | `connectorId` | number | – | – | External source; empty ⇒ local pool. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Open cases

```json
{ "type": "query", "targetAppId": 3, "query": "SELECT * FROM vorgaenge WHERE offen", "resultKey": "rows" }
```

## Related elements

- transform – reshape
- aggregate – condense
