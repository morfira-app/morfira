# Switch (`switch`)

> Multi-way branching based on a token-resolved value (N named outputs).

## Overview

Branches based on `field`. Each `case` (`{ value, handle }`) corresponds to an outgoing edge in the flow; if no case matches, it continues via `defaultHandle`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `field` | `field` | string | yes | – | Value to check (token-resolved). |
| `cases` | `cases` | List | yes | – | Cases `{ value, handle }` (at least 1). |
| `defaultHandle` | `defaultHandle` | string | – | `default` | Output when no case matches. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Branch by status

```json
{ "type": "switch", "field": "${vars.status}", "cases": [ { "value": "offen", "handle": "a" }, { "value": "bezahlt", "handle": "b" } ] }
```

## Related elements

- condition – yes/no
- for_each – iterate over rows
