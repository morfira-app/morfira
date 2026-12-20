# Swimlane (`swimlane`)

> A kanban board with an additional row axis (lane per category).

## Overview

Extends the kanban with a second dimension: `stageColumn` (default `stage`) forms the columns, `laneColumn` (default `lane`) the rows — e.g. status × team. `stages` fixes the column order.

## Requirements & limits

- The axes are called `laneColumn`/`stageColumn` (not `laneField`/`groupField`).
- Like `kanban`, display only — no drag and drop.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Lane column | `config.laneColumn` | Text | – | `lane` | e.g. lane (Group: Data) |
| Stage column | `config.stageColumn` | Text | – | `stage` | e.g. stage (Group: Data) |
| Title column | `config.titleColumn` | Text | – | `title` | e.g. title (Group: Data) |
| Color column | `config.colorColumn` | Text | – | – | (Group: Data, advanced) |
| Order of stages | `config.stages` | JSON | – | – | Array of stage values. Empty = from data. (Group: Order, advanced) |

## Examples

### Example 1: Board per team

```json
{ "type": "swimlane", "config": { "laneColumn": "team", "stageColumn": "status", "titleColumn": "titel", "stages": ["Offen", "In Arbeit", "Fertig"] } }
```

## Related elements

- kanban – without lanes
- pivot-table – matrix
