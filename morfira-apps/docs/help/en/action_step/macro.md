# Macro (`macro`)

> Runs a registered macro (`action_step_type_manifest`) with parameters.

## Overview

The one generic runtime step (G7 v2). References a manifest via `macroType`; the token-resolved `params` are set as run variables and the manifest's body core steps are executed linearly — codeless, no eval.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `macroType` | `macroType` | string | yes | – | Key of the macro manifest. |
| `params` | `params` | Object<string> | – | `{}` | Parameters (string-typed, token-resolved). |
| `resultKey` | `resultKey` | string | – | – | Optional result key. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Record CRUD macro

```json
{ "type": "macro", "macroType": "kontakt_anlegen", "params": { "name": "${vars.name}" } }
```

## Tips & pitfalls

- Macros are maintained in the building block catalog (Building Blocks) — new macro types appear in the palette automatically.

## Related elements

- invoke_action – call an entire sub-action
