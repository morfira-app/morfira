# Save as resource (`save_resource`)

> Stores a file from `${vars.sourceKey}` permanently as a resource of a (target) app.

## Overview

The source is a file envelope `{ base64, mimeType, filename }` — the PDF from `render_report`, a file from `load_resource`, or an `http_request` with `responseAs: base64`. Only what an upload or export may deliver is stored (images, PDF, Office, CSV, text, JSON, XML), at most 10 MB in size; a foreign HTML response is rejected. `${vars.resultKey}` receives `{ id, url, filename }` — `send_email` sends the `id` (`source: "resource"`), and the `url` can be stored in a record.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `targetAppId` | `targetAppId` | number | yes | – | App in which the file is stored. |
| `sourceKey` | `sourceKey` | string | yes | – | Variable with the file envelope (dot paths allowed). |
| `filename` | `filename` | string | – | – | Display file name (token-resolved); empty ⇒ the name of the source. |
| `retainYears` | `retainYears` | number | – | – | Retain (1–30 years): the file is kept until the end of the calendar year of “today + years” — until then the database allows neither deleting nor replacing it, and it is not served without login (not even via its address). Invoices: 8. `resultKey` then additionally receives `retainUntil`. |
| `resultKey` | `resultKey` | string | – | – | Receives `{ id, url, filename }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Store a report

After `render_report` with `resultKey: "pdf"`:

```json
{ "type": "save_resource", "targetAppId": 3, "sourceKey": "pdf", "filename": "bericht-${vars.monat}.pdf", "resultKey": "ablage" }
```

### Example 2: Retain an incoming invoice

After `e_invoice_read` with `resultKey: "eingang"` — the view as a receipt:

```json
{ "type": "save_resource", "targetAppId": 3, "sourceKey": "eingang.view", "retainYears": 8, "resultKey": "beleg" }
```

## Related elements

- render_report – generate a PDF
- load_resource – load a file
- send_email – send a file
