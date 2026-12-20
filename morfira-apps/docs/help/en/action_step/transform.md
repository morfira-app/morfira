# Transform (`transform`)

> Declaratively reshapes a row array from `${vars.sourceKey}` → `${vars.resultKey}`.

## Overview

Pure row reshaping without a DB round trip. `operations` is an ordered list: `rename`, `filter`, `select`, `drop`, `sort`, `limit`, `date` (format/add/diff/start_of/end_of; `format`: `iso`, `date`, `de` or `year` — the year only, e.g. from `2001-10-15` or `2008-07` it becomes `2001` or `2008`), `compute` (+ − × ÷ across fields), `join` (look up fields from a second row set), `unpivot` (columns → rows), `dedupe`, `flatten` (nested objects → columns) and `explode` (array field → rows). No code eval. `sourceKey` also accepts a **single object** (= one row) and understands dot paths (`antwort.body`). Fields may be **paths** (`volumeInfo.title`; a column of the same name takes precedence), `explode` on a path puts each element in place of the array; the comparison value of `filter` may contain **tokens** (`${params.isbn}`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the input array. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the result array. |
| `operations` | `operations` | List | – | `[]` | Ordered operations (rename/filter/select/drop/sort/limit/date/compute/join/unpivot/dedupe/flatten/explode). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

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

### Example 4: Filter, compute, sort

```json
{
  "type": "transform", "sourceKey": "rows", "resultKey": "out",
  "operations": [
    { "op": "filter", "field": "status", "operator": "==", "value": "offen" },
    { "op": "compute", "to": "brutto", "operator": "*", "left": "netto", "right": "faktor" },
    { "op": "sort", "field": "brutto", "dir": "desc" }
  ]
}
```

## Tips & pitfalls

- Only the year into the form: `{ "op": "date", "field": "volumeInfo.publishedDate", "action": "format", "format": "year", "to": "jahr" }` — afterward `${vars.<resultKey>.0.jahr}`.
- Columns that are not pivoted stay on every row as context with `unpivot` — if you want to get rid of them, put a `drop` before it.
- `join` looks up **once** and takes the first match if there are several. A join that multiplies rows is a different operation.

## Related elements

- aggregate – compute metrics
- validate – rule check
