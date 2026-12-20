# Approval (`approval`)

> Pauses the run for a human decision; branches approved/rejected.

## Overview

Halts the workflow until an authorized person approves or rejects (Approval Inbox element). With `assignTo`, responsibility (user/group) is restricted. The resume follows the approved or rejected edge.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `message` | `message` | string | – | – | Note text for the decider. |
| `assignTo` | `assignTo` | Object | – | – | `{ kind: "user"\|"group", value }` — responsibility. A group also matches the app role of the same name; the assignees receive a notification. |
| `pageSlug` | `pageSlug` | string | – | – | Page of the app on which the task is handled — “My tasks”, the notification and the status matrix jump there with `?runId=`. |
| `requireComment` | `requireComment` | string | – | `never` | `never` · `reject` (required when rejecting/returning) · `always` — enforced by the server. |
| `commentKey` | `commentKey` | string | – | – | Variable into which the justification is written (otherwise it appears only in the log). |
| `dueHours` | `dueHours` | Number | – | – | Deadline in hours. After that, the run follows the `overdue` edge (escalation); without it, the assignees are reminded once. |
| `notStarter` | `notStarter` | boolean | – | `false` | Four-eyes rule: whoever started the run does not decide here — not even an admin. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Approval from €1,000

```json
{ "type": "approval", "message": "Please approve the invoice", "assignTo": { "kind": "group", "value": "buchhaltung" } }
```

## Tips & pitfalls

- In the frontend, the `approval-inbox` element shows open approvals — with `assignTo`, only to the assignees.
- An approval carries no data: if someone is to capture something while deciding, use a `user_interaction` step.

## Related elements

- user_interaction – capture data
- condition – decide automatically
