# PDF export (`pdf_export`)

> Serializes a row array from `${vars.sourceKey}` as a .pdf table.

## Overview

A quick, simple PDF table (no layout editor). For designed documents, use `render_report`. The font (Liberation Sans) is embedded: €, typographic quotation marks and names like “Łukasz” or “Şükrü” appear as they are. A line ends after 120 characters.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the row array. |
| `filename` | `filename` | string | – | `export.pdf` | File name. |
| `title` | `title` | string | – | – | Optional title above the table. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: List as PDF

```json
{ "type": "pdf_export", "sourceKey": "offene", "title": "Open items" }
```

## Related elements

- excel_export – Excel
- render_report – designed PDF
