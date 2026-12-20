# Gauge (`gauge`)

> Shows a value as a gauge/scale between `min` and `max`.

## Overview

Displays `valueColumn` (default `value`) of the **first** data row as a pointer on a scale — good for utilization/target attainment. `thresholds` colors by thresholds (the highest threshold with `wert ≥ value` wins).

## Requirements & limits

- The data source should deliver exactly one row — only the first is read.
- The scale does not grow with the value — choose `min`/`max` to fit the value range.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Names what the display measures. (Group: Content, core field) |
| Value column | `config.valueColumn` | Text | – | `value` | Column of the data source whose first value sets the needle. (Group: Data, core field) |
| Minimum | `config.min` | Number | – | `0` | (Group: Appearance) |
| Maximum | `config.max` | Number | – | `100` | Upper end of the scale. Values above it deflect fully. (Group: Appearance, core field) |
| Unit | `config.unit` | Text | – | – | e.g. % (Group: Appearance) |
| Thresholds | `config.thresholds` | JSON | – | – | Array: [{"value":80,"color":"#22c55e"}] (Group: Appearance, advanced) |

## Examples

### Example 1: Utilization with traffic-light zones

```json
{ "type": "gauge", "config": { "valueColumn": "auslastung", "min": 0, "max": 100, "unit": "%", "label": "Utilization", "thresholds": [ { "value": 0, "color": "#22c55e" }, { "value": 80, "color": "#ef4444" } ] } }
```

## Related elements

- progress – bar
- kpi – bare number
- status – traffic light
