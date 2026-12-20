# Assign record (`set_subject`)

> Binds the run to a record — “Quote A-17”.

## Overview

Afterward, “My tasks”, the log, and a status matrix with a record filter show which record the run belongs to. For runs started by an event or a schedule; a button (`workflow-trigger` with `subjectCollection`/`subjectKey`) sets the reference at start itself.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | Number | yes | – | App that owns the table. |
| `collection` | `collection` | string | yes | – | Table of the record. |
| `recordKey` | `recordKey` | string | yes | – | Key of the record (token-resolved). Empty after resolution ⇒ the step fails. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Assign an incoming quote

```json
{ "type": "set_subject", "targetAppId": 3, "collection": "angebote", "recordKey": "${vars.record_key}" }
```

## Related elements

- user_interaction – task
- approval – approval
