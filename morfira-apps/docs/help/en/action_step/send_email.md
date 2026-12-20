# Send email (`send_email`)

> Sends an email via the (env-gated) SMTP transport — with attachments on request.

## Overview

All fields are token-resolved. `html: true` interprets the body as HTML, otherwise as plain text; in HTML mode, inserted token values are escaped — they appear as text, never as markup. Requires a configured SMTP connection; the server signs in with a password or via OAuth2 (`XOAUTH2`, e.g. for Microsoft 365) — the operator sets that up, not the step. With OAuth2, the token only leaves over TLS, and without sign-in nothing is sent. If even the token request fails, the message begins with `send_email: SMTP OAuth2 —`; if the mail server rejects the sign-in, with `SMTP login rejected`; if it cannot be done at all (no TLS, no `AUTH XOAUTH2` on the server), with `SMTP sign-in not possible`; if even the connection cannot be established (certificate not trusted, server not reachable — with any sign-in type), with `SMTP connection to … failed`.

**Attachments** (`attachments`, at most 10, up to 20 MB in total) come from three sources: `artifact` is an export **of this run** (`render_report`, `pdf_export`, `excel_export`; without `artifactIndex` the most recently created one), `resource` a stored file of the app (`resourceId`, token-resolved — e.g. from `save_resource` or the inbox), `var` a file envelope `{ base64, mimeType, filename }` from the variables (`load_resource`, `http_request` with `responseAs: base64`). `filename` per attachment overrides the name of the source. If a source is missing, the step fails with a message — no email goes out without the attachment. The test run reads the attachments but does not send.

**Proof of dispatch:** `resultKey` receives `{ messageId, to, sentAt, attachments }` — for storing on the record (e.g. for an invoice: when it went to whom). The test run delivers it too, with the message ID `<probelauf@morfira.invalid>` — so storing it on the record can be checked as well.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `to` | `to` | string | yes | – | Recipient (token-resolved). |
| `subject` | `subject` | string | yes | – | Subject. |
| `body` | `body` | string | yes | – | Content (text or HTML). |
| `html` | `html` | boolean | – | `false` | Interpret the body as HTML. |
| `attachments` | `attachments` | object | – | – | List of `{ source: "artifact" \| "resource" \| "var", artifactIndex?, resourceId?, sourceKey?, filename? }`. |
| `resultKey` | `resultKey` | string | – | – | Receives the proof of dispatch `{ messageId, to, sentAt, attachments }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Confirmation

```json
{ "type": "send_email", "to": "${vars.email}", "subject": "Receipt confirmed", "body": "Thank you, ${vars.name}!" }
```

### Example 2: Send an invoice as PDF

After a `render_report` step; the proof lands in `${vars.versand}`:

```json
{ "type": "send_email", "to": "${vars.kunde.email}", "subject": "Invoice ${vars.nr}", "body": "Hello, please find your invoice attached.", "attachments": [{ "source": "artifact", "filename": "Rechnung-${vars.nr}.pdf" }], "resultKey": "versand" }
```

## Related elements

- notify – in-app notification
- render_report – generate a PDF as an attachment
- save_resource – store a file permanently
