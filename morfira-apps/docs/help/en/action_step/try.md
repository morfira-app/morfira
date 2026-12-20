# Try (catch errors) (`try`)

> Runs a sub-action inside a SAVEPOINT; errors follow the `error` branch instead of aborting the run.

## Overview

Error boundary within the transaction. Success ⇒ branch `success`; an error rolls back only to the SAVEPOINT, stores the message under `${vars.errorKey}` and follows the branch `error`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `actionId` | `actionId` | number | yes | – | Sub-action to protect. |
| `errorKey` | `errorKey` | string | – | `error` | Variable for the error message. |
| `resultKey` | `resultKey` | string | – | – | Result on success. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Protect an external call

```json
{ "type": "try", "actionId": 14, "errorKey": "callError" }
```

## Related elements

- invoke_action – without protection
- condition – react to errorKey
