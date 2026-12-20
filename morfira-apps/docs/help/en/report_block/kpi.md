# KPI (`kpi`)

> A single, highlighted metric with a label.

## Overview

Shows a large value with a label — such as a total or a status. `value` is a token-capable string (e.g. `${vars.gesamt}`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `label` | `label` | Text/token | – | – | Label (supports tokens, multilingual). |
| `value` | `value` | Text/token | – | – | Value to display (supports tokens). |
| `color` | `color` | Color | – | `#2563eb` | Accent color of the value. |

## Examples

### Example 1: Invoice total

```json
{ "id": "b1", "type": "kpi", "label": "Total amount", "value": "${vars.gesamt} €" }
```

## Related elements

- callout – highlighted box
- table – summary row in the table
