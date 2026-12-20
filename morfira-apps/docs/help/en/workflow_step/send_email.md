# Send email (`send_email`)

> Sends an email (env-gated SMTP transport; all fields token-resolved) — with attachments if desired.

## Overview

Like the action step. `html: true` for an HTML body; inserted token values are then masked. The sign-in to the mail server (password or OAuth2/`XOAUTH2`) is set up by the operator; a failed token retrieval reports as `send_email: SMTP OAuth2 —`, a rejected sign-in as `SMTP login rejected`, a sign-in that could not be established (no TLS, no `AUTH XOAUTH2`) as `SMTP sign-in not possible`, a failed connection (certificate, reachability) as `SMTP connection to … failed`.

**Attachments** (`attachments`, at most 10, up to 20 MB combined): `var` takes a file envelope `{ base64, mimeType, filename }` from the variables — the PDF from `render_report`, a file from `load_resource`, or an `http_request` with `responseAs: base64`; `resource` loads a stored file (`resourceId`, token-resolved) from the step's app `targetAppId`. Without `targetAppId`, a `resource` attachment is an error. An export “of this run” as in the action does not exist in the workflow.

**Proof of delivery:** `resultKey` receives `{ messageId, to, sentAt, attachments }`.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `to` | `to` | string | yes | – | Recipient. |
| `subject` | `subject` | string | yes | – | Subject. |
| `body` | `body` | string | yes | – | Content. |
| `html` | `html` | boolean | – | `false` | Body as HTML. |
| `attachments` | `attachments` | object | – | – | List of `{ source: "var" \| "resource", sourceKey?, resourceId?, filename? }`. |
| `targetAppId` | `targetAppId` | number | – | – | App that `resource` attachments come from. |
| `resultKey` | `resultKey` | string | – | – | Receives the proof of dispatch `{ messageId, to, sentAt, attachments }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Escalation

```json
{ "type": "send_email", "to": "lead@firma.de", "subject": "Escalation", "body": "Please review." }
```

### Example 2: Send a rendered report

After `render_report` with `resultKey: "pdf"`:

```json
{ "type": "send_email", "to": "${vars.email}", "subject": "Monthly report", "body": "Attached.", "attachments": [{ "source": "var", "sourceKey": "pdf" }], "resultKey": "versand" }
```

## Related elements

- notify – in-app
- render_report – generate a PDF
- save_resource – store a file
