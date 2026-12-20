# Record history (`record-history`)

> Shows the change history of an app record (record store).

## Overview

Lists the changes of a record (who/when/what) from `collection`. The record comes from `recordKey` (accepts tokens, e.g. `${params.record_key}`) — or, if empty, from the first row of the data source. `showData` additionally displays the data snapshot for each change.

## Requirements & limits

- Works only for record store records — external sources have no history.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Title | `config.title` | Text/token | – | – | (Group: Content) |
| Table | `config.collection` | Text | – | – | Table of the displayed record. (Group: Data) |
| Record key | `config.recordKey` | Text/token | – | – | Token for the record_key. Empty → first row of the data source. (Group: Data) |
| Show data snapshot | `config.showData` | Yes/No | – | `false` | (Group: Appearance) |
| Max. entries | `config.maxEntries` | Number | – | `20` | (Group: Order) |

## Examples

### Example 1: History on the detail page

```json
{ "type": "record-history", "config": { "collection": "kontakte", "recordKey": "${params.record_key}", "maxEntries": 20 } }
```

## Related elements

- record-form – editing
- timeline – timeline
