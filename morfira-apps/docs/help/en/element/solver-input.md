# Optimization: input (`solver-input`)

> Assembles the **values** of an optimization model and provides them as one object for the `solve` step.

## Overview

The division of labor is the core idea: **rows** (orders, machines, items) come from a data source that is wired up once (`rowBindings`); **scalar values** (budget, capacity, deadline) are entered by the user for every run. The assembled value is available at `${page.elements.<ref>.value}` and goes into the step unchanged — the same way an AI response travels.

## Requirements & limits

- The element shows **only the parameters** of the model, never its constraints. The endpoint offers nothing else: whoever fills in the form should supply values, not learn how the calculation works.
- The model must be active. An inactive one is reported as a load error — this is intentional, because a form for a disabled model would only lead to a step that fails anyway.
- Rows that cannot be read as JSON are left out instead of guessed. The `solve` step then reports the missing required parameter with its source location.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| Label | `config.label` | Text/token | – | – | Heading above the fields. Empty ⇒ the model's label. (Group: Content) |
| Help text | `config.helpText` | Text/token | – | – | Explanation below the heading. Empty ⇒ the model's description. (Group: Content) |
| Model | `config.model` | Text | – | – | Name of an optimization model from Building blocks → Optimization models. The element shows its parameters — never its constraints. (Group: Data, core field) |
| Row wiring | `config.rowBindings` | JSON | – | – | For each row parameter, a token that supplies the rows — e.g. {"auftraege": "${page.elements.tabelle.rows}"}. Scalar values are entered by the user. (Group: Data, core field) |

## Examples

### Example 1: Example: table supplies the rows, the user supplies the budget

A table on the same page (`ref_name: posten`) supplies the selection; the budget comes from the form:

```jsonc
{
  "model": "auswahl",
  "rowBindings": { "items": "${page.elements.posten.rows}" }
}
```

A button passes the result to an action with a `solve` step: `{"$fromJson": "${page.elements.eingabe.value}"}`.

## Tips & pitfalls

- The field labels come from the descriptions in the model — whoever maintains them there maintains them here.
- The row count below the form is the proof that the wiring arrives. If it shows 0, the token is wrong.

## Related elements

- solver-result – show the result
- table – the source of the rows
