# Out-of-process step (`remote_call`)

> Delegates to a skill-provided service in a **separate process** (permission `net:plugin:<host>`).

## Overview

The landing place for everything that must run outside the backend process — a browser service for pages that build their content only via JavaScript, a specialized library, a third-party system with its own protocol. The backend sends `{ step, input, params }` to the skill's **manifest-fixed** address and stores its `output` under `${vars.resultKey}`. Process boundary = security boundary: a crashing or sluggish service takes down only this step.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `step` | `step` | string | yes | – | stepKey of the skill's remote step definition. |
| `sourceKey` | `sourceKey` | string | – | – | Variable whose value is passed as `input` (dot paths allowed). |
| `params` | `params` | object | – | – | Token-resolved parameters for the service. |
| `targetAppId` | `targetAppId` | number | – | – | App for the service token; if omitted, the instance-wide one. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the service's response. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Read a JavaScript page through a browser service

```json
{ "type": "remote_call", "step": "browser_task", "params": { "url": "${vars.seite}" }, "resultKey": "zeilen" }
```

## Tips & pitfalls

- The service is reached only if its skill is **active** and holds a `net:plugin:<host>` grant for exactly this address — the address is in the manifest and cannot be influenced through tokens.
- For **static** pages, `html_extract` is the simpler way: no additional service, no browser.

## Related elements

- html_extract – static pages
- js_transform – compute in the sandbox
