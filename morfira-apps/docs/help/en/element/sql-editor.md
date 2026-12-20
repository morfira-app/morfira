# SQL editor (`sql-editor`)

> A read-only SQL console that runs a query and shows the result as a table.

## Overview

Lets power users enter and run a SELECT query at runtime — read-only, enforced on the server. `query` prefills the starting SQL, `connectorId` switches to an external database (empty = local DB), `dialect` controls highlighting/generation.

## Requirements & limits

- SELECT/WITH only — the server rejects write statements; `resultLimit` caps at a maximum of 1000 rows.
- The starting SQL field is called `query` (not `defaultQuery`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| SQL dialect | `config.dialect` | Selection | – | `postgres` | Options: `postgres`, `mysql`, `mariadb`, `mssql` (Group: Data) |
| Start SQL | `config.query` | Text | – | – | Prefilled SELECT. Users can adjust it at runtime (read-only). (Group: Data) |
| Connector ID | `config.connectorId` | Number | – | – | Optional: ID of an external connector. Empty = local database. (Group: Data, advanced) |
| Row limit | `config.resultLimit` | Number | – | `200` | Maximum number of rows returned (max. 1000). (Group: Data, advanced) |
| Run automatically | `config.autoRun` | Yes/No | – | `false` | Runs the start SQL on load. (Group: Behavior) |

## Examples

### Example 1: Ad-hoc analysis

```json
{ "type": "sql-editor", "config": { "query": "SELECT * FROM rechnungen LIMIT 50", "autoRun": true } }
```

## Related elements

- sql-builder – graphical query
- table – fixed query
