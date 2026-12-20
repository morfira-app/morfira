# Optimization: result (`solver-result`)

> Shows the result of a `solve` step: status, objective value, the solution as a table, and the bottlenecks.

## Overview

The **status comes first and in plain language**, because you cannot tell from a number how reliable it is: “best possible solution” is something different from “valid solution found”. For the bad outcomes the element shows more than for the good one — which condition cannot be satisfied, or which value does not fit the model. “There is no solution” alone is useless to a user.

## Requirements & limits

- Expects a token under `source` that returns an object `{ rows, metrics, explanation }` — the result of a `solve` step.
- As long as the token stays unresolved (no run yet), the element shows “No result yet” instead of an error message.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Heading above the result. (Group: Content) |
| Result | `config.source` | Text/token | – | – | Token that supplies the result of a solve step ({ rows, metrics, explanation }) — for example via a button's result mapping. (Group: Data, core field) |
| Maximum rows | `config.maxRows` | Number | – | `100` | From this number on, the table is truncated and the rest is counted. (Group: Appearance) |
| Show bottlenecks | `config.showExplanation` | Yes/No | – | `true` | Shows the limits that are at capacity — the answer to "why not more?". (Group: Appearance) |

## Examples

### Example 1: Example: result of a button action

The button writes the result of its run to an element `lauf` via the result mapping:

```jsonc
{ "source": "${page.elements.lauf.value}", "maxRows": 50 }
```

## Tips & pitfalls

- “Limits at capacity” answers the question of why no more is possible — often the real insight of the run.
- With `optimal`, the solution is provably the best; with `feasible`, only a valid one. The word is a promise, not a figure of speech.

## Related elements

- solver-input – assemble the values
- table – freer display of the rows
