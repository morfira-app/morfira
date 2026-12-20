# Kanban (`kanban`)

> A column board that groups records into columns by a status field (view).

## Overview

Shows rows as cards in status columns: `groupColumn` (default `status`) determines the column, `titleColumn` the card title; `columns` fixes the column order (empty = from the data).

## Requirements & limits

- **Display only:** cards cannot be moved by drag and drop — status changes go through actions (e.g. buttons/table), the board shows the result.
- The grouping field is called `groupColumn` (not `groupField`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Grouping column | `config.groupColumn` | Text | – | `status` | e.g. status (Group: Data) |
| Title column | `config.titleColumn` | Text | – | `title` | e.g. title (Group: Data) |
| Description column | `config.descriptionColumn` | Text | – | – | (Group: Data, advanced) |
| Color column | `config.colorColumn` | Text | – | – | (Group: Data, advanced) |
| Column order | `config.columns` | JSON | – | – | Array of column values, e.g. ["Offen","In Arbeit","Fertig"]. Empty = from data. (Group: Order, advanced) |

## Examples

### Example 1: Task board

```json
{ "type": "kanban", "config": { "groupColumn": "status", "titleColumn": "titel", "columns": ["Offen", "In Arbeit", "Fertig"] } }
```

## Related elements

- swimlane – additional row axis
- table – list
- tree – hierarchy
