# Remote call (plugin) (`remote_call`)

> Delegates to a skill-provided out-of-process step (its own service).

## Overview

Stage C (AL6): the backend POSTs `input` (optionally from `${vars.sourceKey}`) + `params` to the declared service URL; the response lands under `resultKey`. The process boundary is the security boundary (capability `net:plugin:<host>`).

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `step` | `step` | string | yes | – | stepKey of the remote step definition (skill). |
| `sourceKey` | `sourceKey` | string | – | – | Optional rows/data as `input`. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the response. |
| `params` | `params` | Object<string> | – | – | Token-resolved parameters. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: External service

```json
{ "type": "remote_call", "step": "geocode", "sourceKey": "adressen", "resultKey": "koordinaten" }
```

## Tips & pitfalls

- Requires an installed skill with a `remote-step` seam and an allowed `net:plugin:*` capability.

## Related elements

- wasm_transform – in-process sandbox
- http_request – generic HTTP call
