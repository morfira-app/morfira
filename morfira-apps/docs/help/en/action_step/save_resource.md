# Save as resource (`save_resource`)

> Persists a generated export artifact (Excel/PDF/report) in `application_resource`.

## Overview

Makes a previously generated download artifact permanent (e.g. a PDF for later retrieval). Without `artifactIndex`, the most recently generated artifact is saved; `${vars.resultKey}` receives `{ id, url, filename }`. Same limit as for uploads: at most 10 MB. A saved file can be sent with `send_email` (`source: "resource"`).

With `sourceKey`, a file envelope `{ base64, mimeType, filename }` from the variables is stored instead of an artifact — for example the validation report of an e-invoice (`erechnung.reportFile`) that should not become a download.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | – | – | File envelope from `${vars.*}` (dot paths allowed) instead of an artifact; takes precedence over `artifactIndex`. |
| `artifactIndex` | `artifactIndex` | number | – | – | Index into the artifact list; empty ⇒ last artifact. |
| `filename` | `filename` | string | – | – | Display file name (overrides the artifact's). |
| `retainYears` | `retainYears` | number | – | – | Retain (1–30 years): the file is kept until the end of the calendar year of “today + years” — until then the database allows neither deleting nor replacing it, and it is not served without login (not even via its address). Invoices: 8. `resultKey` then additionally receives `retainUntil`. |
| `resultKey` | `resultKey` | string | – | – | Receives `{ id, url, filename }`. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Store a PDF

After a `render_report` step:

```json
{ "type": "save_resource", "filename": "rechnung.pdf", "resultKey": "ablage" }
```

### Example 2: Retain the validation report of an e-invoice

After `e_invoice` with `resultKey: "erechnung"`:

```json
{ "type": "save_resource", "sourceKey": "erechnung.reportFile", "resultKey": "bericht" }
```

### Example 3: Retain an invoice for eight years

After `e_invoice` with `resultKey: "erechnung"`:

```json
{ "type": "save_resource", "sourceKey": "erechnung.file", "retainYears": 8, "resultKey": "beleg" }
```

## Related elements

- render_report – generate a PDF
- excel_export / pdf_export – artifacts
- send_email – send a stored file
