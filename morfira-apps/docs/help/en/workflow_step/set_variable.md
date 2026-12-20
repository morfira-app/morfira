# Set variable (`set_variable`)

> Sets a run variable `${vars.key}` — from a token-resolved text or, with a single placeholder, from a whole record or a list.

## Overview

Stores intermediate values that following steps use via `${vars.key}`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `key` | `key` | string | yes | – | Variable name. |
| `value` | `value` | string | yes | – | Value (token-resolved). If this is only a placeholder for a record or a list, it is taken over as a whole — not as text. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Set a marker

```json
{ "type": "set_variable", "key": "stufe", "value": "geprüft" }
```

### Example 2: Pass a list on

```json
{ "type": "set_variable", "key": "zeilen", "value": "${vars.antwort.body.items}" }
```

Afterwards the list is available as `${vars.zeilen}` — for example as the source of a loop. Together with other text (`"Treffer: ${vars.antwort.body.items}"`) the value stays text.

## Related elements

- transform – reshape rows
