# Calculation rule (sandbox) (`js_transform`)

> Runs a **stored** calculation rule of an app in the QuickJS sandbox (ADR 0068).

## Overview

For transformations that the declarative `transform` operations do not cover. The code comes from the app (*Building blocks → Calculations*), not from the step: if it lived in the step, LLM-generated code would travel along with every run — attackable and not reproducible over time. `${vars.resultKey}` receives `{ ok, value, error, durationMs, codeHash }`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App that owns the rule. |
| `fn` | `fn` | string | yes | – | Name of the stored rule. |
| `input` | `input` | string | – | `{}` | Token template of the input. |
| `failOnError` | `failOnError` | boolean | – | `true` | `false`: the run continues, the status is in `.ok`. |
| `resultKey` | `resultKey` | string | yes | – | Variable for the result object. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Normalize amounts

```json
{ "type": "js_transform", "targetAppId": 3, "fn": "normalisiere_betraege", "input": "${vars.zeilen}", "resultKey": "sauber" }
```

## Tips & pitfalls

- No access to network, file system, clock, or randomness — the rule is pure and therefore repeatable.
- Try `transform` first: what works declaratively needs no code and no review.

## Related elements

- transform – reshape declaratively
- remote_call – outside the process
