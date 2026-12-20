# User interaction (`user_interaction`)

> Pauses for a real data interaction: editable grid, then approve/reject.

## Overview

Beyond `approval`: the rows from `${vars.inputKey}` are displayed as editable on a standard page. The assigned user changes cells, adds/deletes rows, fills in additional columns, saves in between, and finally approves (released) or rejects (rejected). The result lands in `${vars.outputKey}`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `message` | `message` | string | – | – | Note text. |
| `assignTo` | `assignTo` | Object | – | – | `{ kind, value }` — responsibility. |
| `inputKey` | `inputKey` | string | – | – | Variable with the editable rows. |
| `outputKey` | `outputKey` | string | – | `inputKey/interactionResult` | Variable for the result. |
| `columns` | `columns` | List | – | – | Columns `{ key, label?, editable?, additional?, inputType?, … }`. |
| `allowAddRows` | `allowAddRows` | boolean | – | `true` | Allow adding rows. |
| `allowDeleteRows` | `allowDeleteRows` | boolean | – | `true` | Allow deleting rows. |
| `fields` | `fields` | List | – | – | Task contract: fields `{ key, mode: show\|edit\|fill, type?, from?, label?, required?, options?, min?, max?, pattern?, columns? }`. If set ⇒ `${vars.outputKey}` becomes an object with one entry per field; `inputKey`/`columns` do not apply. `required` applies to approval; returning requires no mandatory fields, only the justification (`requireComment`). |
| `pageSlug` | `pageSlug` | string | – | – | Page of the app on which the task is handled — “My tasks”, the notification and the status matrix jump there with `?runId=`. |
| `requireComment` | `requireComment` | string | – | `never` | `never` · `reject` (required when rejecting/returning) · `always` — enforced by the server. |
| `commentKey` | `commentKey` | string | – | – | Variable into which the justification is written (otherwise it appears only in the log). |
| `dueHours` | `dueHours` | Number | – | – | Deadline in hours. After that, the run follows the `overdue` edge (escalation); without it, the assignees are reminded once. |
| `notStarter` | `notStarter` | boolean | – | `false` | Four-eyes rule: whoever started the run does not decide here — not even an admin. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Review a quote: view, change, fill in, attach a file

```json
{ "type": "user_interaction", "message": "Review quote ${vars.angebot.nr}", "assignTo": { "kind": "group", "value": "meister" }, "outputKey": "pruefung", "fields": [ { "key": "kunde", "mode": "show", "from": "angebot.kunde", "label": "Customer" }, { "key": "summe", "mode": "edit", "type": "number", "from": "angebot.summe", "min": 0 }, { "key": "rabatt", "mode": "fill", "type": "number", "required": true, "max": 15 }, { "key": "aufmass", "mode": "fill", "type": "file", "label": "Measurements" } ] }
```

### Example 2: Have line items reviewed

```json
{ "type": "user_interaction", "inputKey": "positionen", "outputKey": "geprueft", "columns": [ { "key": "menge", "editable": true, "inputType": "number" } ] }
```

## Tips & pitfalls

- The `workflow-interaction` element renders the interaction page.
- With `fields`, the **step** determines what the person sees (`show`), changes (`edit`) and fills in (`fill`); the page merely displays it. The server delivers only these fields — never the run's other variables — and checks the return against them. Other elements of the task page read the fields via a data source of type `workflow-task` (`${page.elements.<ref>.value.<feld>}`).
- Files: `type: "file"` shows a file (`show`, e.g. the PDF from `render_report`) or accepts one (`fill`). Uploaded files sit in the run storage and then travel like any file envelope — `send_email` attachment `source: var`, `save_resource`.
- The server checks the return against the step: read-only columns keep the values from `${vars.inputKey}`, `allowAddRows`/`allowDeleteRows` also apply to direct calls, and every editable cell is checked against `required`, `min`/`max`, `options` and `pattern`. Anything that does not fit does not continue the run.

## Related elements

- approval – yes/no only
- workflow-interaction (element)
