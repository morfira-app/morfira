# Import file (`import_file`)

> Parses file text from `${vars.sourceKey}` and uses it to replace a table in the record store.

## Overview

Bulk import via the file parser registry. `format` is a registry key (e.g. `csv`, `json`). With `keyField`, a data field is used as the natural `record_key` (instead of a UUID). Written on the transaction client.

## Options & parameters

| Option | Key | Type | Required | Default | Description |
|--------|-----|------|----------|---------|-------------|
| `collection` | `collection` | string | yes | – | Target table (is replaced). |
| `format` | `format` | string | yes | – | Parser key (e.g. `csv`, `json`). |
| `sourceKey` | `sourceKey` | string | yes | – | Variable holding the file text. |
| `keyField` | `keyField` | string | – | – | Field whose value serves as record_key. |
| `options` | `options` | object | – | – | Format settings (e.g. `{ "sheet": "Bestand" }`). |
| `resultKey` | `resultKey` | string | – | – | Number of imported records. |

_Additionally available on every step: `name` (display name in the flow), `onError` (`abort` = abort the run · `skip` = skip the step · `retry` = try again), and `retryMax` (number of retries on `retry`)._

## Examples

### Example 1: Import a CSV

```json
{ "type": "import_file", "collection": "kontakte", "format": "csv", "sourceKey": "datei", "keyField": "email" }
```

## Tips & pitfalls

- `import_file` **replaces** the table — for additive writes use `upsert_record` (in `for_each` if needed).

## Related elements

- parse_file – read only, without writing
- upsert_record – write one at a time
- load_resource – load file bytes
