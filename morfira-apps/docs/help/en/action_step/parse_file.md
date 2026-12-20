# Read file (`parse_file`)

> Reads a file into **rows** under `${vars.resultKey}` via the parser registry — without writing.

## Overview

The entry point of every “file → transform → hand over” chain. The source is `sourceKey` (text, base64 or the `{ base64 }` object from `load_resource`) **or** `resourceId`; `format` is a registry key (`csv`, `json`, `xlsx`), `options` passes through the settings the parser declares — delimiter, quote character, header row, sheet, header row number. Unlike `import_file`, nothing lands in the record store: the rows travel through the run.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `format` | `format` | string | yes | – | Parser key (`csv`, `json`, `xlsx`). |
| `sourceKey` | `sourceKey` | string | – | – | Variable holding the content (alternative to `resourceId`). |
| `resourceId` | `resourceId` | string | – | – | Stored resource (token-resolved). |
| `options` | `options` | object | – | – | Format settings (e.g. `{ "header": false }`). |
| `resultKey` | `resultKey` | string | yes | – | Variable for the row array. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Read a file without a header row

```json
{ "type": "parse_file", "format": "csv", "sourceKey": "datei", "options": { "header": false }, "resultKey": "zeilen" }
```

### Example 2: Read an attached workbook

```json
{ "type": "parse_file", "format": "xlsx", "resourceId": "${vars.resourceId}", "resultKey": "zeilen" }
```

## Tips & pitfalls

- Without `options`, the format's defaults apply: first row = column names, first sheet. A headerless file thus silently loses its first row, and a workbook with a cover sheet yields header-row debris. The CSV parser guesses the delimiter itself (`delimiter: auto`).
- An `xlsx` travels base64-encoded; `load_resource` before it delivers exactly the right shape.

## Related elements

- import_file – write into a table
- transform – reshape rows
