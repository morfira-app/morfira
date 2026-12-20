# Condition (`condition`)

> Compares two token-resolved values; on `false`, stop or continue the run.

## Overview

Branches the run. `left`/`right` are token-resolved and compared using `operator`. The run continues along the `true`/`false` edges in the flow; `onFalse` determines the behavior when there is no branch edge.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `left` | `left` | string | yes | – | Left comparison value (token-resolved). |
| `operator` | `operator` | Dropdown | yes | – | `==` `!=` `>` `<` `>=` `<=` `empty` `not_empty`. |
| `right` | `right` | string | – | – | Right comparison value (empty for `empty`/`not_empty`). |
| `onFalse` | `onFalse` | Dropdown | – | `stop` | `stop` = end the run · `continue` = keep running. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Only if amount > 0

```json
{ "type": "condition", "left": "${vars.betrag}", "operator": ">", "right": "0" }
```

## Related elements

- switch – multi-way branching
- validate – rule check over rows
