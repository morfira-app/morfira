# SQL builder (`sql-builder`)

> Assembles a query graphically (tables/columns/filters) instead of hand-written SQL.

## Overview

A low-threshold alternative to the SQL editor: tables, joins, columns, and filters are chosen by clicking (`model` holds the visual query model, usually created at runtime); the generated SQL runs read-only as in the SQL editor.

## Requirements & limits

- Writing `model` by hand is not intended — place the element empty, and users build the query in the UI.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| SQL dialect | `config.dialect` | Selection | – | `postgres` | Options: `postgres`, `mysql`, `mariadb`, `mssql` (Group: Data) |
| Connector ID | `config.connectorId` | Number | – | – | Optional: ID of an external connector. Empty = local database. (Group: Data, advanced) |
| Query model | `config.model` | JSON | – | – | Visual query model (tables, joins, columns, filters). Usually created in the builder at runtime. (Group: Data, advanced) |
| Row limit | `config.resultLimit` | Number | – | `200` | Maximum number of rows returned (max. 1000). (Group: Data, advanced) |

## Examples

### Example 1: Graphical query

```json
{ "type": "sql-builder", "config": {} }
```

## Related elements

- sql-editor – free-form SQL
- table – fixed query
