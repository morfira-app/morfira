# Optimization (`solve`)

> Solves a saved optimization model and returns the best assignment found as rows (ADR 0147/0148).

## Overview

The step computes **what is best** — between `aggregate` (“what was?”) and `ai_generate` (“what does a model think?”). The structure of the model (variables, constraints, objective) lives in `Bausteine → Optimierungsmodelle`; only the **values** are added here. That is why an AI can supply the values without determining what gets computed. `${vars.resultKey}` receives `{ rows, metrics, explanation }` — rows first, so that `transform`, `upsert_record` or a table can follow directly.

## Requirements & limits

- The model must exist in the target app **and be active**; otherwise the step fails deterministically.
- Only `greedy`, `assignment` and `local_search` compute today. `milp`, `cp_sat` and `min_cost_flow` are planned — at run time the step tells you what is available.
- `assignment` is **exact**, but only for pure 1:1 assignment. As soon as a sum constraint (such as a capacity) is involved, the method refuses instead of returning a wrong result.
- `greedy` and `local_search` never report `optimal`, only `feasible` — they find a good solution, not a provably best one.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App that owns the model. |
| `model` | `model` | string | yes | – | Name of the saved model. |
| `engine` | `engine` | string | – | – | Method; empty ⇒ the one stored in the model. Options: `greedy`, `assignment`, `local_search` (available), `min_cost_flow`, `milp`, `cp_sat` (planned). |
| `values` | `values` | string | – | – | Token template that yields a JSON object with all values — the route for an AI response. |
| `valueFields` | `valueFields` | Object | – | – | Individual values as pairs; each value is a token template. Wins over `values`. |
| `timeBudgetMs` | `timeBudgetMs` | number | – | – | Overrides the model's time budget. |
| `seed` | `seed` | number | – | – | Overrides the seed. Same seed ⇒ same result. |
| `failOnInvalidValues` | `failOnInvalidValues` | boolean | – | `true` | `false`: if the values do not fit the model, this is **reported** as `metrics.status: "invalid_values"` with `issues` instead of being thrown — the basis of the correction loop. |
| `onInfeasible` | `onInfeasible` | string | – | `abort` | If there is no solution: `abort` (the step fails) · `explain` (continue, and `explanation.relaxation` says **which condition would have to give by how much**) · `continue` (continue, without a second solving pass). |
| `inherit` | `inherit` | Object | – | – | Chain: `{ from, mode, tolerance? }`. `from` is a token pointing to the result of a preceding stage; `mode` is `warmstart` (starting point), `lexicographic` (objective value of the preceding stage as a bound, `tolerance` = fraction) or `fix` (pin the solution). |
| `resultKey` | `resultKey` | string | yes | – | Variable for `{ rows, metrics, explanation }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Example 1: Values from a variable

```json
{ "type": "solve", "targetAppId": 3, "model": "auswahl", "values": "${vars.problem}", "resultKey": "plan" }
```

### Example 2: Example 2: An AI describes the task, the solver computes

An `ai_generate` step produces the values object, and this step takes it. The constraints stay fixed in the process — the model stays in the workshop.

```json
{ "type": "solve", "targetAppId": 3, "model": "auswahl", "engine": "local_search", "values": "${vars.ki_werte}", "seed": 42, "resultKey": "plan" }
```

## Tips & pitfalls

- Try `greedy` first: it applies to every model and shows within seconds whether the values are right.
- `explanation.bottlenecks` names the limits that are fully used — the answer to “why not more?”.
- With `status: "infeasible"`, `explanation.violated` says which condition could not be met — with `onInfeasible: "explain"`, `explanation.relaxation` additionally says by how much it would have to give (“M2 would need six more hours”).
- The seed belongs in the result: the same seed and the same values yield the same solution — otherwise “recomputing” would not be possible.
- The methods that run as a job (`milp`, `cp_sat`) are also available — in a workflow, which can wait.

## In depth

<details>
<summary>Chains: several runs that build on each other</summary>

A second `solve` step can inherit from a first one — the flow remains the ordinary workflow, only the **kind of inheritance** is named.

**`lexicographic`** is the most common case: “Maximize the contribution margin, then minimize the distances — at no less than 98 % of the contribution margin.” Stage 1 maximizes, stage 2 minimizes something else and inherits the objective value as a bound.

```jsonc
// Stage 2 after a step with resultKey "stufe1":
{
  "model": "touren",
  "inherit": { "from": "${vars.stufe1}", "mode": "lexicographic", "tolerance": 0.98 },
  "resultKey": "final"
}
```

**`warmstart`** is the cheapest gain: the solution of the preceding stage becomes the starting point, nothing is fixed. **`fix`** pins it — for staged plans in which stage 1 sets the frame (the shifts) and stage 2 distributes within it (the tasks).

If the preceding result comes from a **different** model, the step aborts instead of putting numbers on variables they do not belong to.

</details>

<details>
<summary>The correction loop: the AI supplies values, the step says what is missing</summary>

A language model does not always get the shape of a JSON object right on the first try. With `failOnInvalidValues: false`, the step therefore does not fail but returns `metrics.status: "invalid_values"` and, in `issues`, for each finding a path (`items[3].cost`), a code and the name concerned. A `condition` step branches on that, a second `ai_generate` gets the findings in its prompt, and the `solve` runs again.

Nobody has to write the prompt itself: it appears below the step and in the model workshop, **generated** from the stored structure. That way it cannot go stale — and it describes only the parameters, never the constraints.

</details>

## Related elements

- js_transform – calculate without optimization
- aggregate – evaluate what was
