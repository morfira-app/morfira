# Aggregate (`aggregate`)

> Computes metrics over `${vars.sourceKey}` (optionally `groupBy`) → `${vars.resultKey}`.

## Overview

Condenses rows into metrics. `operations` lists aggregates (`count`, `count_distinct`, `sum`, `avg`, `min`, `max`, `first`, `last`, `collect`); with `groupBy`, one row per group.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the input array. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the result. |
| `groupBy` | `groupBy` | string | – | – | Grouping field; empty ⇒ one total row. |
| `operations` | `operations` | List | yes | – | Aggregates `{ op, field?, resultField? }` (at least 1). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Revenue per customer

```json
{ "type": "aggregate", "sourceKey": "rows", "resultKey": "summe", "groupBy": "kunde", "operations": [ { "op": "sum", "field": "betrag", "resultField": "umsatz" } ] }
```

## Related elements

- transform – reshape rows
- chart/kpi elements – display the result
