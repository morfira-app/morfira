# Sankey (`sankey`)

> A flow diagram that shows quantity flows between nodes as bands.

## Overview

Visualizes source→target flows with a width proportional to the quantity (e.g. budget/material flows). Each data row is a flow: `sourceColumn` (default `source`) → `targetColumn` (default `target`) with `valueColumn` as the quantity.

## Requirements & limits

- Without `valueColumn`, each flow counts as 1 (pure frequency).
- Without a set/existing source and target column, the chart stays empty.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Source column | `config.sourceColumn` | Text | – | `source` | e.g. source (Group: Data) |
| Target column | `config.targetColumn` | Text | – | `target` | e.g. target (Group: Data) |
| Value column | `config.valueColumn` | Text | – | – | Empty = each flow counts as 1. (Group: Data) |
| Color | `config.color` | Color | – | – | (Group: Appearance) |

## Examples

### Example 1: Funds flow

```json
{ "type": "sankey", "config": { "sourceColumn": "von", "targetColumn": "nach", "valueColumn": "menge" } }
```

## Related elements

- chart – classic
- tree – hierarchy
