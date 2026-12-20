# Validate (`validate`)

> Checks rows from `${vars.sourceKey}` against declarative rules → `${vars.resultKey}`.

## Overview

Like the action `validate`: rules (required/min/max/regex/in_list/unique …) per field; the result contains the violations.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Row array. |
| `resultKey` | `resultKey` | string | yes | – | Check result. |
| `rules` | `rules` | List | yes | – | Rules (at least 1). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Required field

```json
{ "type": "validate", "sourceKey": "rows", "resultKey": "fehler", "rules": [ { "field": "kunde", "check": "required" } ] }
```

## Related elements

- condition – react to errors
