# Reject (`reject`)

> Ends the run on business grounds with a message to the user — everything is rolled back, and the form and button show the message and keep the inputs.

## Overview

The way an action says “no”: placed behind a `condition`, the flow checks a rule (limit exceeded, status doesn't fit, draft already exists) and rejects. The run ends with `status: "rejected"` — **not** an error in monitoring, no red “Action failed” toast, but the message itself as a notice. A `record-form` shows it below the button and does not clear the fields. `onError` does not apply (retrying or skipping a rejection would cancel the rule); a `try` step catches it like any error of a sub-action. **Never** build an abort with a deliberately faulty SQL expression (`SELECT '…'::int`) — the user would then read “invalid input syntax for type integer”.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `message` | `message` | string | yes | – | Message to the user (token-resolved, e.g. `Über ${vars.grenze.0.max} °C: bitte eine Maßnahme eintragen.`). |
| `field` | `field` | string | – | – | Form field the message belongs to (field name). |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Check → reject (status chain)

```json
{ "type": "condition", "left": "${vars.mangel.0.status}", "operator": "!=", "right": "behoben", "then": [ { "type": "reject", "message": "Acceptance is only possible once the company has reported the defect as fixed." } ], "else": [ { "type": "upsert_record", "collection": "maengel", "recordKey": "${params.recordKey}", "data": { "status": "abgenommen" } } ] }
```

### Example 2: Required entry depending on a value

```json
{ "type": "condition", "left": "${params.massnahme}", "operator": "empty", "then": [ { "type": "reject", "message": "Over the limit: please enter a corrective action.", "field": "massnahme" } ] }
```

## Related elements

- condition – the rule before it
- validate – check rows without aborting
- try – catch the rejection of a sub-action
