# Transfer from database (`db_transfer`)

> Transfers a table or query of an external database into a table of the (target) app — all rows in one step.

## Overview

The same path as the transfer dialog in the “Database” workspace: read through the external source (at most 100,000 rows), reshape values, write with the field validation of the table; whatever does not fit is skipped and counted. With a schedule, this is the **regular sync** — most conveniently set up through “Sync regularly” in the transfer dialog. Without `keyColumn`, only `replace` is allowed (otherwise every run would double the data). If the source returns nothing with `replace`, the table stays unchanged; before every replacement, the old data goes to the trash.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | Target app. |
| `connectorId` | `connectorId` | number | yes | – | External source (your own or a global one shared with the app). |
| `source` | `source` | Object | yes | – | `{ "kind": "table", "schema"?, "name" }` or `{ "kind": "query", "sql" }` (read-only, placeholders are not resolved). |
| `collection` | `collection` | string | yes | – | Target table (must exist). |
| `mapping` | `mapping` | Array | yes | – | `[{ "column": "Spalte der Quelle", "field": "Feld der Tabelle" }]`. |
| `keyColumn` | `keyColumn` | string | – | – | Source column whose value becomes the key — prerequisite for `upsert`. |
| `mode` | `mode` | string | – | `upsert` | `upsert` (merge) or `replace` (replace the data). |
| `resultKey` | `resultKey` | string | – | – | Summary `{ total, created, updated, skipped, removed }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Sync customers every night

```json
{ "type": "db_transfer", "targetAppId": 3, "connectorId": 7, "source": { "kind": "table", "schema": "public", "name": "kunden" }, "collection": "kunden", "mapping": [{ "column": "Name", "field": "name" }], "keyColumn": "id", "mode": "upsert" }
```

## Related elements

- query – read
- upsert_record – write one record
