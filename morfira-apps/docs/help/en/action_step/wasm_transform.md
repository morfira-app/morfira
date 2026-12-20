# WASM transformation (`wasm_transform`)

> Applies a skill-provided, sandboxed WASM transform to `${vars.sourceKey}`.

## Overview

Stage C (AL5): a purely computing transformation in a WASM sandbox (no network/FS/time; hard CPU/memory/timeout limits). `fn` is the key of the function provided by the skill; the result array lands under `resultKey`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `fn` | `fn` | string | yes | – | fnKey of the skill transform (transform-fn seam). |
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the input array. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the result. |
| `params` | `params` | Object<string> | – | – | Token-resolved parameters passed to the function. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Skill computation

```json
{ "type": "wasm_transform", "fn": "scoring", "sourceKey": "rows", "resultKey": "scored" }
```

## Tips & pitfalls

- Requires an installed skill that provides the `compute:wasm` function.

## Related elements

- transform – built-in operations
- remote_call – out-of-process logic
