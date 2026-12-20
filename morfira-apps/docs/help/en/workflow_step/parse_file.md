# Read file (`parse_file`)

> Reads a file into **rows** under `${vars.resultKey}` via the parser registry — without writing.

## Overview

The step that starts a time- or event-driven import without a detour through an action: an inbound channel stores the file as a resource and triggers `resource:uploaded`; this step turns it into rows. The source is `sourceKey` (text, base64, or the `{ base64 }` object from `load_resource`) **or** `resourceId` — in which case `targetAppId` is needed, because the resource belongs to an app. `options` passes the format's settings through.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `format` | `format` | string | yes | – | Parser key (`csv`, `json`, `xlsx`). |
| `sourceKey` | `sourceKey` | string | – | – | Variable holding the content (alternative to `resourceId`). |
| `targetAppId` | `targetAppId` | number | – | – | App of the resource — only with `resourceId`. |
| `resourceId` | `resourceId` | string | – | – | Stored resource (token-resolved). |
| `options` | `options` | object | – | – | Format settings (e.g. `{ "sheet": "Bestand" }`). |
| `resultKey` | `resultKey` | string | yes | – | Variable for the row array. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again) and `retryMax` (number of retries with `retry`). In a workflow also `logText`: a log line for users (token template, resolved after the step) — it appears in the run's log in “My tasks” and in the status matrix; users never see raw output._

## Examples

### Example 1: Read an attached spreadsheet from the mailbox

```json
{ "type": "parse_file", "format": "xlsx", "targetAppId": 3, "resourceId": "${vars.resourceId}", "resultKey": "zeilen" }
```

## Tips & pitfalls

- The trigger `resource:uploaded` supplies `resourceId` and `mimeType` — a filter on them separates spreadsheets from receipts.

## Related elements

- load_resource – bytes
- transform – reshape rows
- http_request – hand over
