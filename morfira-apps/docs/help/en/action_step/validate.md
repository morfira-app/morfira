# Validate (`validate`)

> Checks the rows from `${vars.sourceKey}` against declarative rules → `${vars.resultKey}`.

## Overview

Data quality check without code. `rules` lists checks (`required`, `min`, `max`, `min_length`, `max_length`, `regex`, `in_list`, `unique`) per field; the result contains the violations found.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the row array. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the check result. |
| `rules` | `rules` | List | yes | – | Rules `{ field, check, value?/pattern?/list?, message? }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Check required fields

```json
{ "type": "validate", "sourceKey": "rows", "resultKey": "fehler", "rules": [ { "field": "email", "check": "regex", "pattern": ".+@.+" } ] }
```

## Related elements

- condition – react to the result
- transform – filter invalid rows
