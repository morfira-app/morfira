# Transform (`transform`)

> Declaratively reshapes a row array from `${vars.sourceKey}` → `${vars.resultKey}`.

## Overview

Identical to the action `transform`: ordered operations (rename/filter/select/drop/sort/limit/date/compute), pure, without code eval. Fields may be **paths** (`volumeInfo.title`; a column with the same name takes precedence), `explode` on a path puts each element in place of the array; the comparison value of `filter` may contain **tokens** (`${params.isbn}`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Input array. |
| `resultKey` | `resultKey` | string | yes | – | Result array. |
| `operations` | `operations` | List | – | `[]` | Ordered operations. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Look up master data

```json
{ "type": "transform", "sourceKey": "zeilen", "resultKey": "angereichert", "operations": [{ "op": "join", "withKey": "kunden", "leftField": "kundennr", "rightField": "id", "fields": ["name"], "prefix": "kunde_" }] }
```

### Example 2: Turn month columns into rows

```json
{ "type": "transform", "sourceKey": "mappe", "resultKey": "lang", "operations": [{ "op": "unpivot", "keep": ["artikel"], "nameField": "monat", "valueField": "menge", "dropEmpty": true }] }
```

### Example 3: Bring a nested API response into columns

```json
{ "type": "transform", "sourceKey": "antwort.body", "resultKey": "posten", "operations": [{ "op": "explode", "field": "positionen" }, { "op": "flatten" }, { "op": "dedupe", "fields": ["artikelnr"] }] }
```

### Example 4: Open ones only

```json
{ "type": "transform", "sourceKey": "rows", "resultKey": "offen", "operations": [ { "op": "filter", "field": "status", "operator": "==", "value": "offen" } ] }
```

## Tips & pitfalls

- Columns that are not pivoted stay on every row as context with `unpivot` — if you want to get rid of them, put a `drop` before it.
- `join` looks up **once** and takes the first match if there are several. A join that multiplies rows is a different operation.

## Related elements

- aggregate – metrics
- validate – rules
