# Condition (`condition`)

> Compares two token-resolved values and branches via true/false.

## Overview

Like the action `condition`: `left`/`right` are compared with `operator`; without a true/false edge, `onFalse` (`stop`/`continue`) determines the behavior.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `left` | `left` | string | yes | – | Left value (token-resolved). |
| `operator` | `operator` | Dropdown | yes | – | `==` `!=` `>` `<` `>=` `<=` `empty` `not_empty`. |
| `right` | `right` | string | – | – | Right value. |
| `onFalse` | `onFalse` | Dropdown | – | `stop` | `stop` · `continue`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Check a threshold

```json
{ "type": "condition", "left": "${vars.summe}", "operator": ">=", "right": "1000" }
```

## Related elements

- switch – multiple branches
- ai_condition – AI decides
