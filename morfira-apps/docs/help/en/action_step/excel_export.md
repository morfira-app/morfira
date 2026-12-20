# Excel export (`excel_export`)

> Serializes a row array from `${vars.sourceKey}` as an .xlsx download.

## Overview

Creates a download artifact in the run. The source is a row array (e.g. from `query`). With `save_resource`, the artifact can additionally be stored permanently.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the row array. |
| `filename` | `filename` | string | – | `export.xlsx` | File name. |
| `sheetName` | `sheetName` | string | – | – | Optional sheet name. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Export open items

```json
{ "type": "excel_export", "sourceKey": "offene", "filename": "offene-posten.xlsx" }
```

## Related elements

- pdf_export – PDF table
- render_report – formatted PDF
- save_resource – store permanently
